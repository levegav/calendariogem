-- =============================================================================
-- Fase 15: FLOCK, plan del día (simulación).
--
-- * Cada usuario con FLOCK tiene su horario (flock_settings): días y horas de
--   trabajo, almuerzo, reserva para imprevistos y duración de los bloques.
-- * El plan de cada día se calcula en la app (con las tareas de Jira en vivo y
--   las reuniones de Outlook) y se guarda congelado: flock_plan_days marca que
--   el día ya tiene plan y flock_plan_blocks guarda sus bloques.
-- * De cada bloque solo se guarda lo mínimo: la clave de la tarea ("LIT-88"),
--   la hora, los minutos, el puntaje y si se cumplió. NUNCA el título, la
--   descripción ni otro contenido de Jira.
-- * Nada se escribe en Outlook ni en Jira (eso será la fase 16 en adelante).
-- * Al quitarle FLOCK a alguien se borran su horario y sus planes. Los planes
--   de más de un año se borran solos cada noche.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Horario de FLOCK (minutos desde la medianoche, hora de Costa Rica).
-- -----------------------------------------------------------------------------
create table public.flock_settings (
  user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  -- 0 = lunes … 6 = domingo (como la app).
  workdays smallint[] not null default '{0,1,2,3,4}'
    check (cardinality(workdays) between 1 and 7 and workdays <@ '{0,1,2,3,4,5,6}'::smallint[]),
  work_start smallint not null default 480 check (work_start between 0 and 1380),
  work_end smallint not null default 1020 check (work_end between 60 and 1440),
  lunch_start smallint default 720,
  lunch_end smallint default 780,
  reserve_pct smallint not null default 50 check (reserve_pct between 0 and 90),
  block_minutes smallint not null default 60 check (block_minutes between 30 and 90),
  updated_at timestamptz not null default now(),
  check (work_end - work_start >= 60),
  check (
    (lunch_start is null and lunch_end is null)
    or (lunch_start >= work_start and lunch_end <= work_end and lunch_end > lunch_start)
  )
);

comment on table public.flock_settings is
  'Horario de FLOCK de cada usuario: días y horas de trabajo, almuerzo, reserva (%) y duración de los bloques.';

-- -----------------------------------------------------------------------------
-- Días con plan (el plan se calcula una vez y queda congelado).
-- -----------------------------------------------------------------------------
create table public.flock_plan_days (
  user_id uuid not null references public.profiles (id) on delete cascade,
  plan_date date not null,
  created_at timestamptz not null default now(),
  recalculated_at timestamptz,
  primary key (user_id, plan_date)
);

comment on table public.flock_plan_days is
  'Días que ya tienen plan de FLOCK (congelado). Recalcular solo cambia los bloques que aún no empiezan.';

-- -----------------------------------------------------------------------------
-- Bloques del plan: solo la clave de la tarea y tiempos (sin contenido de Jira).
-- -----------------------------------------------------------------------------
create table public.flock_plan_blocks (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  plan_date date not null,
  task_key text not null check (task_key ~ '^[A-Z][A-Z0-9_]*-[0-9]+$' and char_length(task_key) <= 50),
  start_at timestamptz not null,
  minutes smallint not null check (minutes between 30 and 90),
  score smallint not null check (score between 0 and 100),
  status text not null default 'planeado' check (status in ('planeado', 'cumplido', 'no_cumplido')),
  created_at timestamptz not null default now(),
  foreign key (user_id, plan_date) references public.flock_plan_days (user_id, plan_date) on delete cascade
);

create index flock_plan_blocks_user_start_idx on public.flock_plan_blocks (user_id, start_at);
create index flock_plan_blocks_day_idx on public.flock_plan_blocks (user_id, plan_date);

comment on table public.flock_plan_blocks is
  'Bloques del plan del día de FLOCK. Solo la clave de la tarea de Jira, la hora, los minutos, el puntaje y el estado.';

-- -----------------------------------------------------------------------------
-- Permisos: cada quien lo suyo, y solo si tiene FLOCK.
-- -----------------------------------------------------------------------------
alter table public.flock_settings enable row level security;
alter table public.flock_plan_days enable row level security;
alter table public.flock_plan_blocks enable row level security;

create policy "Su propio horario de FLOCK" on public.flock_settings
  for all to authenticated
  using (user_id = (select auth.uid()) and (select private.has_flock_access()))
  with check (user_id = (select auth.uid()) and (select private.has_flock_access()));

create policy "Sus propios días con plan" on public.flock_plan_days
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.has_flock_access()));

create policy "Sus propios bloques" on public.flock_plan_blocks
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.has_flock_access()));

create policy "Marca sus propios bloques" on public.flock_plan_blocks
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.has_flock_access()))
  with check (user_id = (select auth.uid()) and (select private.has_flock_access()));

revoke all on public.flock_settings, public.flock_plan_days, public.flock_plan_blocks from anon, authenticated;
grant select, insert, update on public.flock_settings to authenticated;
grant select on public.flock_plan_days, public.flock_plan_blocks to authenticated;
-- De un bloque solo se puede marcar si se cumplió; el resto lo hace flock_save_plan.
grant update (status) on public.flock_plan_blocks to authenticated;

-- -----------------------------------------------------------------------------
-- Guardar el plan de HOY.
--   p_replace_from null: primer cálculo del día. Si el día ya tiene plan (otra
--     pestaña se adelantó), no hace nada y devuelve false.
--   p_replace_from con valor: "Recalcular". Borra los bloques sin marcar que
--     empiezan desde esa hora y guarda los nuevos (que deben empezar después).
-- p_blocks: [{ "task_key": "LIT-88", "start_at": "...", "minutes": 60, "score": 72 }]
-- -----------------------------------------------------------------------------
create function public.flock_save_plan(p_date date, p_blocks jsonb, p_replace_from timestamptz default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_today date := (now() at time zone 'America/Costa_Rica')::date;
begin
  if not private.has_flock_access() then
    raise exception 'No tiene acceso a FLOCK.' using errcode = '42501';
  end if;
  if p_date is distinct from v_today then
    raise exception 'Solo se puede calcular el plan de hoy.' using errcode = 'P0001';
  end if;
  if p_blocks is null or jsonb_typeof(p_blocks) <> 'array' or jsonb_array_length(p_blocks) > 40 then
    raise exception 'El plan no es válido.' using errcode = 'P0001';
  end if;

  if p_replace_from is null then
    insert into public.flock_plan_days (user_id, plan_date) values (v_user, p_date)
      on conflict do nothing;
    if not found then
      return false;
    end if;
  else
    insert into public.flock_plan_days (user_id, plan_date, recalculated_at) values (v_user, p_date, now())
      on conflict (user_id, plan_date) do update set recalculated_at = now();
    delete from public.flock_plan_blocks
     where user_id = v_user and plan_date = p_date and status = 'planeado' and start_at >= p_replace_from;
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_blocks) as b(task_key text, start_at timestamptz, minutes int, score int)
     where b.start_at is null
        or (b.start_at at time zone 'America/Costa_Rica')::date <> p_date
        or (p_replace_from is not null and b.start_at < p_replace_from)
  ) then
    raise exception 'Los bloques deben ser de hoy (y, al recalcular, de la hora indicada en adelante).' using errcode = 'P0001';
  end if;

  insert into public.flock_plan_blocks (user_id, plan_date, task_key, start_at, minutes, score)
  select v_user, p_date, b.task_key, b.start_at, b.minutes, b.score
    from jsonb_to_recordset(p_blocks) as b(task_key text, start_at timestamptz, minutes int, score int);

  return true;
end;
$$;

revoke all on function public.flock_save_plan(date, jsonb, timestamptz) from public, anon;
grant execute on function public.flock_save_plan(date, jsonb, timestamptz) to authenticated;

-- -----------------------------------------------------------------------------
-- Al quitarle FLOCK a alguien se borran su horario y sus planes.
-- -----------------------------------------------------------------------------
create function private.flock_access_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.flock_settings where user_id = new.id;
  delete from public.flock_plan_days where user_id = new.id;
  return new;
end;
$$;

revoke all on function private.flock_access_removed() from public, anon, authenticated;

create trigger flock_access_removed after update of flock_access on public.profiles
  for each row when (old.flock_access and not new.flock_access)
  execute function private.flock_access_removed();

-- -----------------------------------------------------------------------------
-- Limpieza: los planes de más de un año se borran cada noche (3:15 a. m. en CR).
-- -----------------------------------------------------------------------------
create function private.purge_old_flock_plans()
returns integer
language sql
security definer
set search_path = ''
as $$
  with gone as (
    delete from public.flock_plan_days
     where plan_date < (now() at time zone 'America/Costa_Rica')::date - 366
    returning 1
  )
  select count(*)::int from gone;
$$;

revoke all on function private.purge_old_flock_plans() from public, anon, authenticated;

select cron.schedule('flock-planes-viejos', '15 9 * * *', $$select private.purge_old_flock_plans()$$);
