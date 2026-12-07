-- =============================================================================
-- Fase 16: FLOCK escribe el plan del día en Outlook.
--
-- * Interruptor por persona (flock_settings.write_outlook, apagado por defecto).
--   Encendido, el agente de la VM de Exchange (el mismo de la sincronización de
--   Outlook, con permiso de Editor sobre ese calendario) crea, mueve y borra en
--   Outlook las citas de los bloques: "FLOCK · LIT-88 · Revisar contrato",
--   como Tentativo, sin alarma y sin invitar a nadie. Solo toca citas con su
--   marca interna (el id del bloque); nunca las reuniones normales.
-- * En Outlook están los bloques planeados y cumplidos; los "no cumplido" se
--   borran. Si la persona borra una cita de FLOCK en Outlook, no se vuelve a crear.
-- * Al apagar el interruptor (o quitar FLOCK) el agente borra las citas futuras.
-- * Recalcular puede pasar al próximo día laboral (hasta 14 días) las tareas de
--   hoy que ya no caben. Ese día queda "incompleto": el bloque que pasó se
--   respeta y el resto del plan se arma cuando se abre la app ese día.
-- * Ahora que la empresa lo permite, cada bloque guarda también el título de la
--   tarea (para el asunto de la cita en Outlook).
-- =============================================================================

alter table public.flock_settings
  add column write_outlook boolean not null default false;

comment on column public.flock_settings.write_outlook is
  'true = el agente de la VM escribe los bloques del plan en el calendario de Outlook de la persona.';

alter table public.flock_plan_days
  add column complete boolean not null default true;

comment on column public.flock_plan_days.complete is
  'false = día futuro que solo tiene bloques pasados por Recalcular; el resto del plan se arma ese día.';

alter table public.flock_plan_blocks
  add column task_title text check (char_length(task_title) <= 255),
  add column outlook_id text check (char_length(outlook_id) <= 1000),
  add column outlook_removed boolean not null default false;

comment on column public.flock_plan_blocks.task_title is 'Título de la tarea de Jira al planearla (asunto de la cita en Outlook).';
comment on column public.flock_plan_blocks.outlook_id is 'Identificador de la cita en Outlook (lo escribe el agente).';
comment on column public.flock_plan_blocks.outlook_removed is 'La persona borró la cita en Outlook: no se vuelve a crear.';

comment on table public.flock_plan_blocks is
  'Bloques del plan de FLOCK: clave y título de la tarea de Jira, hora, minutos, puntaje, estado y su cita en Outlook.';

-- -----------------------------------------------------------------------------
-- Guardar el plan. Reemplaza la versión de la fase 15.
--   p_replace_from null: primer cálculo de hoy. Si hoy ya tiene plan completo
--     (otra pestaña se adelantó), no hace nada y devuelve false. Si hoy solo
--     tenía bloques pasados por Recalcular, se respetan y se agregan los nuevos;
--     los de p_drop_keys (tareas que ya no están abiertas en Jira) se quitan.
--   p_replace_from con valor: "Recalcular". Borra los bloques sin marcar de hoy
--     desde esa hora y los de días siguientes, y guarda los nuevos: los de hoy
--     desde esa hora y los que pasan a otro día (hasta 14 días adelante).
-- p_blocks: [{ "task_key": "LIT-88", "task_title": "...", "start_at": "...", "minutes": 60, "score": 72 }]
-- -----------------------------------------------------------------------------
drop function public.flock_save_plan(date, jsonb, timestamptz);

create function public.flock_save_plan(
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
  v_user uuid := (select auth.uid());
  v_today date := (now() at time zone 'America/Costa_Rica')::date;
  v_done boolean;
begin
  if not private.has_flock_access() then
    raise exception 'No tiene acceso a FLOCK.' using errcode = '42501';
  end if;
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

revoke all on function public.flock_save_plan(date, jsonb, timestamptz, text[]) from public, anon;
grant execute on function public.flock_save_plan(date, jsonb, timestamptz, text[]) to authenticated;

-- -----------------------------------------------------------------------------
-- Citas por borrar en Outlook: al apagar "Escribir en Outlook" o quitar FLOCK.
-- (Sin llave foránea: si se borra el usuario, la fila se ignora y se limpia.)
-- -----------------------------------------------------------------------------
create table private.flock_outlook_cleanup (
  user_id uuid primary key,
  requested_at timestamptz not null default now()
);
alter table private.flock_outlook_cleanup enable row level security;

create function private.flock_outlook_switched()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.write_outlook then
      insert into private.flock_outlook_cleanup (user_id) values (old.user_id) on conflict do nothing;
    end if;
    return old;
  end if;
  if new.write_outlook then
    delete from private.flock_outlook_cleanup where user_id = new.user_id;
  elsif tg_op = 'UPDATE' and old.write_outlook then
    insert into private.flock_outlook_cleanup (user_id) values (new.user_id) on conflict do nothing;
  end if;
  return new;
end;
$$;

revoke all on function private.flock_outlook_switched() from public, anon, authenticated;

create trigger flock_outlook_switched after insert or update of write_outlook or delete on public.flock_settings
  for each row execute function private.flock_outlook_switched();

-- -----------------------------------------------------------------------------
-- Para el agente (solo service_role): a quién escribirle en Outlook y qué citas
-- de FLOCK debe tener su calendario desde hoy (vacío = borrar todas).
-- -----------------------------------------------------------------------------
create function public.flock_outlook_targets()
returns table (user_id uuid, email text, since timestamptz, blocks jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with today as (select (now() at time zone 'America/Costa_Rica')::date as d)
  select l.user_id,
         l.email,
         ((select d from today)::timestamp at time zone 'America/Costa_Rica'),
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'id', b.id,
                    'start_at', b.start_at,
                    'end_at', b.start_at + make_interval(mins => b.minutes),
                    'subject', 'FLOCK · ' || b.task_key || coalesce(' · ' || b.task_title, ''),
                    'body', 'Bloque de trabajo planificado por FLOCK (Calendario GEM).'
                            || coalesce(E'\nTarea de Jira: ' || j.site || '/browse/' || b.task_key, ''),
                    'outlook_id', b.outlook_id
                  ) order by b.start_at, b.id)
             from public.flock_plan_blocks b
             left join private.flock_jira j on j.user_id = b.user_id
            where s.write_outlook and p.flock_access
              and b.user_id = l.user_id
              and b.plan_date between (select d from today) and (select d from today) + 14
              and b.status <> 'no_cumplido'
              and not b.outlook_removed
         ), '[]'::jsonb)
    from public.outlook_links l
    join public.profiles p on p.id = l.user_id and p.active
    left join public.flock_settings s on s.user_id = l.user_id
   where (coalesce(s.write_outlook, false) and p.flock_access)
      or exists (select 1 from private.flock_outlook_cleanup c where c.user_id = l.user_id)
   order by l.user_id;
$$;

-- El agente informa qué hizo: el id de cada cita creada (o null si la borró),
-- las que la persona borró en Outlook, y si ya no queda nada por limpiar.
-- p_results: [{ "block_id": 12, "outlook_id": "AAMk…" | null, "removed": false }]
create function public.flock_outlook_save(p_user_id uuid, p_results jsonb, p_cleaned boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_results is not null and jsonb_typeof(p_results) = 'array' then
    update public.flock_plan_blocks b
       set outlook_id = case when coalesce(r.removed, false) then null else left(r.outlook_id, 1000) end,
           outlook_removed = b.outlook_removed or coalesce(r.removed, false)
      from jsonb_to_recordset(p_results) as r(block_id bigint, outlook_id text, removed boolean)
     where b.id = r.block_id and b.user_id = p_user_id;
  end if;

  if p_cleaned and not exists (
    select 1 from public.flock_settings s where s.user_id = p_user_id and s.write_outlook
  ) then
    delete from private.flock_outlook_cleanup where user_id = p_user_id;
    update public.flock_plan_blocks set outlook_id = null where user_id = p_user_id and outlook_id is not null;
  end if;

  -- Usuarios que ya no existen.
  delete from private.flock_outlook_cleanup c
   where not exists (select 1 from public.profiles p where p.id = c.user_id);
end;
$$;

revoke all on function public.flock_outlook_targets() from public, anon, authenticated;
revoke all on function public.flock_outlook_save(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.flock_outlook_targets() to service_role;
grant execute on function public.flock_outlook_save(uuid, jsonb, boolean) to service_role;
