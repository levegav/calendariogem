-- =============================================================================
-- Fase 17: FLOCK, Slips (registro de lo trabajado) y Cerrar en Jira.
--
-- * Un Slip es un rato de trabajo real: tarea, inicio, minutos y una nota
--   opcional. Se crea solo al marcar un bloque "Cumplido" (o a mano con
--   "Registrar trabajo") y se edita y borra SOLO en la app.
-- * Se copia a Jira como registro de tiempo (worklog), con la nota como
--   comentario. Lo hace la Edge Function flock-jira con el token de la persona;
--   aquí solo se guarda el id del worklog o el error.
-- * Se copia a Outlook como cita en el pasado ("Slip · LIT-88 · título", Libre),
--   con el mismo interruptor "Escribir el plan en Outlook" y el agente de la VM.
-- * Todas las escrituras pasan por la Edge Function (service_role): así la app
--   y Jira no quedan distintos. La persona solo lee los suyos.
-- * Al quitar FLOCK se borran sus Slips (en Jira quedan los worklogs: son el
--   registro de la empresa). Los de más de un año se borran solos.
-- =============================================================================

create table public.flock_slips (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Bloque del plan que lo originó (uno por bloque); null si se registró a mano.
  block_id bigint unique references public.flock_plan_blocks (id) on delete set null,
  task_key text not null check (task_key ~ '^[A-Z][A-Z0-9_]*-[0-9]+$' and char_length(task_key) <= 50),
  task_title text check (char_length(task_title) <= 255),
  start_at timestamptz not null,
  minutes smallint not null check (minutes between 5 and 720),
  note text check (char_length(note) <= 1000),
  -- Jira: id del worklog creado; o el último error al copiarlo.
  jira_worklog_id text check (char_length(jira_worklog_id) <= 50),
  jira_error text check (char_length(jira_error) <= 500),
  -- Outlook (lo escribe el agente).
  outlook_id text check (char_length(outlook_id) <= 1000),
  outlook_removed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index flock_slips_user_start_idx on public.flock_slips (user_id, start_at);

comment on table public.flock_slips is
  'Slips de FLOCK: trabajo real registrado (tarea, inicio, minutos, nota). Se copian a Jira (worklog) y a Outlook.';

alter table public.flock_slips enable row level security;

create policy "Sus propios Slips" on public.flock_slips
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.has_flock_access()));

revoke all on public.flock_slips from anon, authenticated;
grant select on public.flock_slips to authenticated;
-- La Edge Function lee cómo estaba el Slip antes de cambiarlo (escribe solo con las funciones).
grant select on public.flock_slips to service_role;

-- -----------------------------------------------------------------------------
-- Escrituras (solo la Edge Function, con service_role).
-- -----------------------------------------------------------------------------

-- Crea o cambia un Slip. Con p_block_id, el bloque debe ser de la persona y
-- estar "cumplido"; si ese bloque ya tiene Slip, se cambia ese.
create function public.flock_slip_put(
  p_user_id uuid,
  p_slip_id bigint,
  p_block_id bigint,
  p_task_key text,
  p_task_title text,
  p_start_at timestamptz,
  p_minutes integer,
  p_note text
)
returns public.flock_slips
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Costa_Rica')::date;
  v_slip public.flock_slips;
  v_id bigint := p_slip_id;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user_id and p.active and p.flock_access) then
    raise exception 'No tiene acceso a FLOCK.' using errcode = '42501';
  end if;
  if p_start_at is null
     or (p_start_at at time zone 'America/Costa_Rica')::date > v_today
     or (p_start_at at time zone 'America/Costa_Rica')::date < v_today - 60 then
    raise exception 'El trabajo debe ser de hoy o de los últimos 60 días.' using errcode = 'P0001';
  end if;

  if p_block_id is not null then
    if not exists (
      select 1 from public.flock_plan_blocks b
       where b.id = p_block_id and b.user_id = p_user_id and b.status = 'cumplido' and b.task_key = p_task_key
    ) then
      raise exception 'El bloque no es suyo o no está cumplido.' using errcode = 'P0001';
    end if;
    if v_id is null then
      select s.id into v_id from public.flock_slips s where s.block_id = p_block_id;
    end if;
  end if;

  if v_id is null then
    insert into public.flock_slips (user_id, block_id, task_key, task_title, start_at, minutes, note)
    values (p_user_id, p_block_id, p_task_key, nullif(left(btrim(p_task_title), 255), ''), p_start_at, p_minutes,
            nullif(left(btrim(p_note), 1000), ''))
    returning * into v_slip;
  else
    update public.flock_slips s
       set task_key = p_task_key,
           task_title = coalesce(nullif(left(btrim(p_task_title), 255), ''), s.task_title),
           start_at = p_start_at,
           minutes = p_minutes,
           note = nullif(left(btrim(p_note), 1000), ''),
           updated_at = now()
     where s.id = v_id and s.user_id = p_user_id
    returning * into v_slip;
    if v_slip.id is null then
      raise exception 'Ese registro no existe.' using errcode = 'P0002';
    end if;
  end if;
  return v_slip;
end;
$$;

-- Resultado de copiarlo a Jira: el id del worklog (o null si se borró) o el error.
create function public.flock_slip_jira(p_user_id uuid, p_slip_id bigint, p_worklog_id text, p_error text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.flock_slips
     set jira_worklog_id = left(p_worklog_id, 50), jira_error = left(p_error, 500)
   where id = p_slip_id and user_id = p_user_id;
$$;

-- Borra un Slip (la función ya borró el worklog en Jira). Devuelve el que borró.
create function public.flock_slip_remove(p_user_id uuid, p_slip_id bigint)
returns setof public.flock_slips
language sql
security definer
set search_path = ''
as $$
  delete from public.flock_slips where id = p_slip_id and user_id = p_user_id returning *;
$$;

revoke all on function public.flock_slip_put(uuid, bigint, bigint, text, text, timestamptz, integer, text) from public, anon, authenticated;
revoke all on function public.flock_slip_jira(uuid, bigint, text, text) from public, anon, authenticated;
revoke all on function public.flock_slip_remove(uuid, bigint) from public, anon, authenticated;
grant execute on function public.flock_slip_put(uuid, bigint, bigint, text, text, timestamptz, integer, text) to service_role;
grant execute on function public.flock_slip_jira(uuid, bigint, text, text) to service_role;
grant execute on function public.flock_slip_remove(uuid, bigint) to service_role;

-- -----------------------------------------------------------------------------
-- Quitar FLOCK y limpieza anual también borran los Slips.
-- -----------------------------------------------------------------------------
create or replace function private.flock_access_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.flock_settings where user_id = new.id;
  delete from public.flock_slips where user_id = new.id;
  delete from public.flock_plan_days where user_id = new.id;
  return new;
end;
$$;

create or replace function private.purge_old_flock_plans()
returns integer
language sql
security definer
set search_path = ''
as $$
  with slips as (
    delete from public.flock_slips
     where start_at < now() - interval '366 days'
  ),
  gone as (
    delete from public.flock_plan_days
     where plan_date < (now() at time zone 'America/Costa_Rica')::date - 366
    returning 1
  )
  select count(*)::int from gone;
$$;

-- -----------------------------------------------------------------------------
-- Agente: además de los bloques, los Slips de los últimos 30 días (como citas
-- en Libre). Cambian las columnas que devuelve, por eso se vuelve a crear.
-- -----------------------------------------------------------------------------
drop function public.flock_outlook_targets();

create function public.flock_outlook_targets()
returns table (user_id uuid, email text, since timestamptz, blocks jsonb, slips_since timestamptz, slips jsonb)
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
         ), '[]'::jsonb),
         (((select d from today) - 30)::timestamp at time zone 'America/Costa_Rica'),
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'id', sl.id,
                    'start_at', sl.start_at,
                    'end_at', sl.start_at + make_interval(mins => sl.minutes),
                    'subject', 'Slip · ' || sl.task_key || coalesce(' · ' || sl.task_title, ''),
                    'body', 'Trabajo registrado en FLOCK (Calendario GEM).'
                            || coalesce(E'\n' || sl.note, '')
                            || coalesce(E'\nTarea de Jira: ' || j.site || '/browse/' || sl.task_key, ''),
                    -- Cambia con cada ajuste: el agente actualiza la cita (y la nota del texto).
                    'version', (extract(epoch from sl.updated_at) * 1000)::bigint::text,
                    'outlook_id', sl.outlook_id
                  ) order by sl.start_at, sl.id)
             from public.flock_slips sl
             left join private.flock_jira j on j.user_id = sl.user_id
            where s.write_outlook and p.flock_access
              and sl.user_id = l.user_id
              and sl.start_at >= (((select d from today) - 30)::timestamp at time zone 'America/Costa_Rica')
              and not sl.outlook_removed
         ), '[]'::jsonb)
    from public.outlook_links l
    join public.profiles p on p.id = l.user_id and p.active
    left join public.flock_settings s on s.user_id = l.user_id
   where (coalesce(s.write_outlook, false) and p.flock_access)
      or exists (select 1 from private.flock_outlook_cleanup c where c.user_id = l.user_id)
   order by l.user_id;
$$;

-- p_results: [{ "block_id": 12 | "slip_id": 7, "outlook_id": "AAMk…" | null, "removed": false }]
create or replace function public.flock_outlook_save(p_user_id uuid, p_results jsonb, p_cleaned boolean default false)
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
     where r.block_id is not null and b.id = r.block_id and b.user_id = p_user_id;
    update public.flock_slips sl
       set outlook_id = case when coalesce(r.removed, false) then null else left(r.outlook_id, 1000) end,
           outlook_removed = sl.outlook_removed or coalesce(r.removed, false)
      from jsonb_to_recordset(p_results) as r(slip_id bigint, outlook_id text, removed boolean)
     where r.slip_id is not null and sl.id = r.slip_id and sl.user_id = p_user_id;
  end if;

  if p_cleaned and not exists (
    select 1 from public.flock_settings s where s.user_id = p_user_id and s.write_outlook
  ) then
    delete from private.flock_outlook_cleanup where user_id = p_user_id;
    update public.flock_plan_blocks set outlook_id = null where user_id = p_user_id and outlook_id is not null;
    update public.flock_slips set outlook_id = null where user_id = p_user_id and outlook_id is not null;
  end if;

  delete from private.flock_outlook_cleanup c
   where not exists (select 1 from public.profiles p where p.id = c.user_id);
end;
$$;

revoke all on function public.flock_outlook_targets() from public, anon, authenticated;
grant execute on function public.flock_outlook_targets() to service_role;
