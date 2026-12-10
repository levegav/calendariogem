-- =============================================================================
-- Fase 19: FLOCK arma el plan del día solo, antes de la hora de entrada.
--
-- * Cada minuto, pg_cron revisa si alguien con FLOCK (activo y con Jira
--   conectado) necesita su plan: es día de trabajo, faltan 15 minutos o menos
--   para su hora de entrada (o ya entró y aún no sale) y todavía no tiene plan.
-- * Si hay alguien, llama por pg_net a la Edge Function `flock-plan`. Su
--   dirección y su token están en Vault (flock_plan_url, flock_plan_token): si
--   faltan, no se llama y el plan se arma como antes, al abrir la app.
-- * La función consulta Jira con el token guardado de la persona y calcula el
--   plan con las mismas reglas de la app (código compartido). El plan cubre el
--   día completo desde la hora de entrada. Si tiene Outlook activado, el agente
--   de la VM lo escribe en su calendario en el minuto siguiente.
-- * Si Jira falla, se reintenta cada 5 minutos, hasta 4 veces. Si no se logra,
--   la campana avisa una vez y el plan se arma al abrir la app (como antes).
-- * Si la app ya armó el plan (se abrió antes), el servidor no hace nada.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Intentos del día por persona (sin acceso desde la API).
-- -----------------------------------------------------------------------------
create table private.flock_auto_plan (
  user_id uuid not null references public.profiles (id) on delete cascade,
  plan_date date not null,
  attempts smallint not null default 0,
  last_try_at timestamptz,
  -- true = ya se armó (o la app se adelantó); no se vuelve a intentar.
  done boolean not null default false,
  -- Último motivo de falla: jira (no respondió o dio error) o token (rechazó la conexión).
  last_error text check (last_error in ('jira', 'token')),
  -- Ya se avisó en la campana que no se pudo.
  notified boolean not null default false,
  primary key (user_id, plan_date)
);

alter table private.flock_auto_plan enable row level security;

comment on table private.flock_auto_plan is
  'FLOCK: intentos del servidor de armar el plan del día de cada persona antes de su hora de entrada.';

-- Reintentos: cada 5 minutos, hasta 4 intentos por día.
create function private.flock_auto_plan_max_attempts() returns smallint language sql immutable as $$ select 4::smallint $$;

-- -----------------------------------------------------------------------------
-- Quiénes necesitan su plan ahora. p_now solo para las pruebas.
-- -----------------------------------------------------------------------------
create function private.flock_auto_plan_pending(p_now timestamptz default now())
returns table (user_id uuid, plan_date date)
language sql
stable
security definer
set search_path = ''
as $$
  with clock as (
    select (p_now at time zone 'America/Costa_Rica')::date as today,
           (extract(hour from p_now at time zone 'America/Costa_Rica')::int * 60
             + extract(minute from p_now at time zone 'America/Costa_Rica')::int) as minute,
           (extract(isodow from p_now at time zone 'America/Costa_Rica')::int - 1)::smallint as weekday
  )
  select p.id, c.today
    from clock c
   cross join public.profiles p
    join private.flock_jira j on j.user_id = p.id
    left join public.flock_settings s on s.user_id = p.id
    left join public.flock_plan_days d on d.user_id = p.id and d.plan_date = c.today
    left join private.flock_auto_plan r on r.user_id = p.id and r.plan_date = c.today
   where p.active
     and p.flock_access
     and c.weekday = any (coalesce(s.workdays, '{0,1,2,3,4}'::smallint[]))
     and c.minute >= greatest(0, coalesce(s.work_start, 480) - 15)
     and c.minute < coalesce(s.work_end, 1020)
     and not coalesce(d.complete, false)
     and (
       r.user_id is null
       or (not r.done
           and r.attempts < private.flock_auto_plan_max_attempts()
           and r.last_try_at <= p_now - interval '5 minutes')
     );
$$;

revoke all on function private.flock_auto_plan_pending(timestamptz) from public, anon, authenticated;
revoke all on function private.flock_auto_plan_max_attempts() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Para la Edge Function (solo service_role)
-- -----------------------------------------------------------------------------

-- Toma a quienes necesitan su plan y cuenta el intento (dos ejecuciones a la vez
-- no toman a la misma persona). Borra los intentos de hace más de 30 días.
create function public.flock_auto_plan_claim(p_now timestamptz default now(), p_limit integer default 10)
returns table (user_id uuid, plan_date date)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not pg_try_advisory_xact_lock(hashtext('flock-plan-automatico')) then
    return;
  end if;

  delete from private.flock_auto_plan a
   where a.plan_date < (p_now at time zone 'America/Costa_Rica')::date - 30;

  return query
  insert into private.flock_auto_plan as a (user_id, plan_date, attempts, last_try_at)
  select pe.user_id, pe.plan_date, 1, p_now
    from private.flock_auto_plan_pending(p_now) pe
   limit greatest(1, least(p_limit, 50))
  on conflict on constraint flock_auto_plan_pkey do update
     set attempts = a.attempts + 1, last_try_at = p_now
  returning a.user_id, a.plan_date;
end;
$$;

-- Lo que hace falta para calcular el plan de un día: el horario (null = el de
-- por defecto), si ya tiene plan, sus bloques de ese día (los que Recalcular
-- pasó desde otro día) y lo que le ocupa tiempo: sus reuniones de Outlook y los
-- recordatorios del Calendario GEM que creó o en los que está etiquetada (como
-- en la app). Nada de esto sale del servidor.
create function public.flock_auto_plan_context(p_user_id uuid, p_date date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with bounds as (
    select (p_date::timestamp at time zone 'America/Costa_Rica') as day_from,
           ((p_date + 1)::timestamp at time zone 'America/Costa_Rica') as day_to
  )
  select jsonb_build_object(
    'settings', (
      select jsonb_build_object(
               'workdays', s.workdays, 'work_start', s.work_start, 'work_end', s.work_end,
               'lunch_start', s.lunch_start, 'lunch_end', s.lunch_end, 'reserve_pct', s.reserve_pct,
               'block_minutes', s.block_minutes, 'write_outlook', s.write_outlook,
               'notify_start', s.notify_start, 'notify_end', s.notify_end)
        from public.flock_settings s where s.user_id = p_user_id
    ),
    'complete', (select d.complete from public.flock_plan_days d where d.user_id = p_user_id and d.plan_date = p_date),
    'blocks', coalesce((
      select jsonb_agg(jsonb_build_object('task_key', b.task_key, 'start_at', b.start_at, 'minutes', b.minutes,
                                          'status', b.status) order by b.start_at, b.id)
        from public.flock_plan_blocks b
       where b.user_id = p_user_id and b.plan_date = p_date
    ), '[]'::jsonb),
    'busy', (
      select coalesce(jsonb_agg(x.event), '[]'::jsonb)
        from (
          -- Reuniones de Outlook (las de todo el día terminan un día antes, como en la app).
          select jsonb_build_object(
                   'start_at', e.start_at,
                   'end_at', case
                               when e.all_day then greatest(e.end_at - interval '1 day', e.start_at)
                               when e.end_at = e.start_at then null
                               else e.end_at
                             end,
                   'all_day', e.all_day,
                   'outlook', jsonb_build_object('is_cancelled', e.is_cancelled, 'my_response', e.my_response,
                                                 'show_as', e.show_as)) as event
            from public.outlook_events e, bounds bd
           where e.user_id = p_user_id
             and e.start_at < bd.day_to
             and (e.end_at > bd.day_from or (e.end_at = e.start_at and e.start_at >= bd.day_from))
          union all
          -- Recordatorios propios o en los que está etiquetada.
          select jsonb_build_object('start_at', r.start_at, 'end_at', r.end_at, 'all_day', r.all_day, 'outlook', null)
            from public.reminders r, bounds bd
           where r.start_at < bd.day_to
             and (r.end_at >= bd.day_from or (r.end_at is null and r.start_at >= bd.day_from))
             and (r.owner_id = p_user_id
                  or exists (select 1 from public.reminder_participants rp
                              where rp.reminder_id = r.id and rp.user_id = p_user_id))
        ) x
    )
  );
$$;

-- -----------------------------------------------------------------------------
-- Guardar el plan: el cuerpo de flock_save_plan pasa a una función privada que
-- recibe a la persona, para que la use también el servidor. La de la app no cambia.
-- -----------------------------------------------------------------------------
create function private.flock_save_plan_core(
  p_user uuid,
  p_date date,
  p_blocks jsonb,
  p_replace_from timestamptz default null,
  p_drop_keys text[] default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := p_user;
  v_today date := (now() at time zone 'America/Costa_Rica')::date;
  v_done boolean;
begin
  if p_date is distinct from v_today then
    raise exception 'Solo se puede calcular el plan de hoy.' using errcode = 'P0001';
  end if;
  if p_blocks is null or jsonb_typeof(p_blocks) <> 'array' or jsonb_array_length(p_blocks) > 60 then
    raise exception 'El plan no es válido.' using errcode = 'P0001';
  end if;

  if exists (
    select 1
      from jsonb_to_recordset(p_blocks) as b(start_at timestamptz)
      cross join lateral (select (b.start_at at time zone 'America/Costa_Rica')::date as day) d
     where b.start_at is null
        or (p_replace_from is null and d.day <> p_date)
        or (p_replace_from is not null and (
              d.day < p_date or d.day > p_date + 14 or (d.day = p_date and b.start_at < p_replace_from)))
  ) then
    raise exception 'Los bloques deben ser de hoy (y, al recalcular, de la hora indicada en adelante o de los próximos días).'
      using errcode = 'P0001';
  end if;

  if p_replace_from is null then
    insert into public.flock_plan_days (user_id, plan_date) values (v_user, p_date)
      on conflict (user_id, plan_date) do update set complete = true
      where public.flock_plan_days.complete = false
      returning true into v_done;
    if v_done is null then
      return false;
    end if;
    delete from public.flock_plan_blocks
     where user_id = v_user and plan_date = p_date and status = 'planeado'
       and task_key = any (coalesce(p_drop_keys, '{}'));
  else
    insert into public.flock_plan_days (user_id, plan_date, recalculated_at) values (v_user, p_date, now())
      on conflict (user_id, plan_date) do update set recalculated_at = now(), complete = true;
    delete from public.flock_plan_blocks
     where user_id = v_user and status = 'planeado'
       and ((plan_date = p_date and start_at >= p_replace_from) or plan_date > p_date);
    insert into public.flock_plan_days (user_id, plan_date, complete)
    select distinct v_user, (b.start_at at time zone 'America/Costa_Rica')::date, false
      from jsonb_to_recordset(p_blocks) as b(start_at timestamptz)
     where (b.start_at at time zone 'America/Costa_Rica')::date > p_date
    on conflict do nothing;
  end if;

  insert into public.flock_plan_blocks (user_id, plan_date, task_key, task_title, start_at, minutes, score)
  select v_user, (b.start_at at time zone 'America/Costa_Rica')::date, b.task_key,
         nullif(left(btrim(b.task_title), 255), ''), b.start_at, b.minutes, b.score
    from jsonb_to_recordset(p_blocks) as b(task_key text, task_title text, start_at timestamptz, minutes int, score int);

  -- Días siguientes que se quedaron sin bloques (Recalcular ya no pasó nada ahí).
  delete from public.flock_plan_days d
   where d.user_id = v_user and d.plan_date > p_date and not d.complete
     and not exists (
       select 1 from public.flock_plan_blocks b where b.user_id = d.user_id and b.plan_date = d.plan_date
     );

  return true;
end;
$$;

revoke all on function private.flock_save_plan_core(uuid, date, jsonb, timestamptz, text[]) from public, anon, authenticated;

create or replace function public.flock_save_plan(
  p_date date,
  p_blocks jsonb,
  p_replace_from timestamptz default null,
  p_drop_keys text[] default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_flock_access() then
    raise exception 'No tiene acceso a FLOCK.' using errcode = '42501';
  end if;
  return private.flock_save_plan_core((select auth.uid()), p_date, p_blocks, p_replace_from, p_drop_keys);
end;
$$;

-- El primer plan del día, desde el servidor. false = ya tenía plan (la app se adelantó).
create function public.flock_auto_save_plan(p_user_id uuid, p_date date, p_blocks jsonb, p_drop_keys text[] default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_saved boolean;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user_id and p.active and p.flock_access) then
    raise exception 'No tiene acceso a FLOCK.' using errcode = '42501';
  end if;
  v_saved := private.flock_save_plan_core(p_user_id, p_date, p_blocks, null, p_drop_keys);
  update private.flock_auto_plan set done = true, last_error = null
   where user_id = p_user_id and plan_date = p_date;
  return v_saved;
end;
$$;

-- Cómo terminó un intento. Sin error: ya no se intenta más ese día. Con error:
-- se reintenta; tras el último intento la campana avisa una vez (sin datos de Jira).
create function public.flock_auto_plan_result(p_user_id uuid, p_date date, p_error text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run private.flock_auto_plan;
begin
  if p_error is null then
    update private.flock_auto_plan set done = true, last_error = null
     where user_id = p_user_id and plan_date = p_date;
    return;
  end if;

  update private.flock_auto_plan
     set last_error = case when p_error = 'token' then 'token' else 'jira' end
   where user_id = p_user_id and plan_date = p_date
  returning * into v_run;

  if v_run.user_id is null or v_run.done or v_run.notified
     or v_run.attempts < private.flock_auto_plan_max_attempts() then
    return;
  end if;
  -- Si la app ya armó el plan mientras tanto, no hace falta avisar.
  if exists (select 1 from public.flock_plan_days d
              where d.user_id = p_user_id and d.plan_date = p_date and d.complete) then
    return;
  end if;

  update private.flock_auto_plan set notified = true where user_id = p_user_id and plan_date = p_date;
  insert into public.notifications (user_id, kind, reminder_id, actor_id, reminder_title, data)
  values (p_user_id, 'flock', null, null, 'FLOCK',
          jsonb_build_object('momento', 'sin_plan', 'fecha', p_date, 'motivo', v_run.last_error));
end;
$$;

revoke all on function public.flock_auto_plan_claim(timestamptz, integer) from public, anon, authenticated;
revoke all on function public.flock_auto_plan_context(uuid, date) from public, anon, authenticated;
revoke all on function public.flock_auto_save_plan(uuid, date, jsonb, text[]) from public, anon, authenticated;
revoke all on function public.flock_auto_plan_result(uuid, date, text) from public, anon, authenticated;
grant execute on function public.flock_auto_plan_claim(timestamptz, integer) to service_role;
grant execute on function public.flock_auto_plan_context(uuid, date) to service_role;
grant execute on function public.flock_auto_save_plan(uuid, date, jsonb, text[]) to service_role;
grant execute on function public.flock_auto_plan_result(uuid, date, text) to service_role;

comment on column public.notifications.data is
  'start_at y all_day del recordatorio; "modificado": changes y before; "aviso": minutes_before (y outlook = true '
  'si es de una reunión de Outlook); "general": accion (publicado, modificado, retirado, eliminado) y, si se '
  'modificó, changes y before; "outlook": accion (nueva, modificada), organizer y, si se modificó, changes y before; '
  '"flock": momento (inicio, cierre), fecha, con_plan, bloques, minutos, cumplidos, no_cumplidos, sin_marcar; '
  'o momento sin_plan (el servidor no pudo armar el plan), fecha y motivo (jira, token).';

-- -----------------------------------------------------------------------------
-- pg_cron: cada minuto, si alguien necesita su plan, llama a la Edge Function.
-- -----------------------------------------------------------------------------
create function private.request_flock_auto_plan()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_token text;
begin
  if not exists (select 1 from private.flock_auto_plan_pending(now())) then
    return; -- nadie necesita su plan ahora
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'flock_plan_url';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'flock_plan_token';
  if v_url is null or v_token is null then
    return; -- aún no está configurado: el plan se arma al abrir la app
  end if;

  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-plan-token', v_token),
    timeout_milliseconds := 55000
  );
end;
$$;

revoke all on function private.request_flock_auto_plan() from public, anon, authenticated;

select cron.schedule('flock-plan-automatico', '* * * * *', $$select private.request_flock_auto_plan()$$);
