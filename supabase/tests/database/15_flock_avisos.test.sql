-- Pruebas de FLOCK (fase 18): avisos diarios de inicio y cierre en la campana.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

insert into auth.users (id, email, aud, role) values
  ('fa100000-0000-0000-0000-00000000000a', 'av.piloto@calendariogem.local', 'authenticated', 'authenticated'),
  ('fa200000-0000-0000-0000-00000000000b', 'av.otro@calendariogem.local', 'authenticated', 'authenticated'),
  ('fa300000-0000-0000-0000-00000000000c', 'av.inactivo@calendariogem.local', 'authenticated', 'authenticated');
update public.profiles set active = true, must_change_password = false
  where id in ('fa100000-0000-0000-0000-00000000000a', 'fa200000-0000-0000-0000-00000000000b');
update public.profiles set flock_access = true
  where id in ('fa100000-0000-0000-0000-00000000000a', 'fa300000-0000-0000-0000-00000000000c');

-- Hora de Costa Rica. El lunes 7/12/2026 es día de trabajo; el sábado 12 no.
create function pg_temp.cr(p text) returns timestamptz language sql immutable as $$
  select (p::timestamp at time zone 'America/Costa_Rica');
$$;
create function pg_temp.notices(p_user uuid) returns bigint language sql as $$
  select count(*) from public.notifications where user_id = p_user and kind = 'flock';
$$;
create function pg_temp.last(p_user uuid) returns jsonb language sql as $$
  select data from public.notifications where user_id = p_user and kind = 'flock' order by id desc limit 1;
$$;

-- Solo quien tiene FLOCK y está activo (el inactivo tiene FLOCK, el otro no).
delete from public.notifications where user_id in (
  'fa100000-0000-0000-0000-00000000000a', 'fa200000-0000-0000-0000-00000000000b', 'fa300000-0000-0000-0000-00000000000c');

-- ---------------------------------------------------------------------------
-- Aviso de inicio (horario por defecto: 9:00, lunes a viernes)
-- ---------------------------------------------------------------------------
select private.fire_flock_daily_notices(pg_temp.cr('2026-12-07 08:59'));
select is(pg_temp.notices('fa100000-0000-0000-0000-00000000000a'), 0::bigint, 'Antes de la hora no avisa');

select private.fire_flock_daily_notices(pg_temp.cr('2026-12-07 09:00'));
select is(pg_temp.notices('fa100000-0000-0000-0000-00000000000a'), 1::bigint, 'A las 9:00 avisa el inicio');
select is(
  pg_temp.last('fa100000-0000-0000-0000-00000000000a') - 'fecha',
  '{"momento":"inicio","con_plan":false,"bloques":0,"minutos":0,"cumplidos":0,"no_cumplidos":0,"sin_marcar":0}'::jsonb,
  'Sin plan todavía: con_plan false'
);
select is(pg_temp.last('fa100000-0000-0000-0000-00000000000a') ->> 'fecha', '2026-12-07', 'Lleva la fecha del día');
select is(pg_temp.notices('fa200000-0000-0000-0000-00000000000b'), 0::bigint, 'Sin FLOCK no recibe avisos');
select is(pg_temp.notices('fa300000-0000-0000-0000-00000000000c'), 0::bigint, 'Un usuario inactivo no recibe avisos');

select private.fire_flock_daily_notices(pg_temp.cr('2026-12-07 09:03'));
select is(pg_temp.notices('fa100000-0000-0000-0000-00000000000a'), 1::bigint, 'No repite el aviso del mismo día');

-- ---------------------------------------------------------------------------
-- Aviso de cierre (18:00) con un plan
-- ---------------------------------------------------------------------------
insert into public.flock_plan_days (user_id, plan_date) values ('fa100000-0000-0000-0000-00000000000a', '2026-12-07');
insert into public.flock_plan_blocks (user_id, plan_date, task_key, start_at, minutes, score, status) values
  ('fa100000-0000-0000-0000-00000000000a', '2026-12-07', 'LIT-1', pg_temp.cr('2026-12-07 08:00'), 60, 90, 'cumplido'),
  ('fa100000-0000-0000-0000-00000000000a', '2026-12-07', 'LIT-2', pg_temp.cr('2026-12-07 10:00'), 90, 80, 'no_cumplido'),
  ('fa100000-0000-0000-0000-00000000000a', '2026-12-07', 'LIT-3', pg_temp.cr('2026-12-07 14:00'), 30, 70, 'planeado');

select private.fire_flock_daily_notices(pg_temp.cr('2026-12-07 18:00'));
select is(pg_temp.notices('fa100000-0000-0000-0000-00000000000a'), 2::bigint, 'A las 18:00 avisa el cierre');
select is(
  pg_temp.last('fa100000-0000-0000-0000-00000000000a') - 'fecha',
  '{"momento":"cierre","con_plan":true,"bloques":3,"minutos":180,"cumplidos":1,"no_cumplidos":1,"sin_marcar":1}'::jsonb,
  'El cierre cuenta cumplidos, no cumplidos y sin marcar'
);
select ok(
  not (pg_temp.last('fa100000-0000-0000-0000-00000000000a')::text ~ 'LIT-'),
  'El aviso no lleva claves ni nada de Jira'
);

-- ---------------------------------------------------------------------------
-- Días y horas
-- ---------------------------------------------------------------------------
select private.fire_flock_daily_notices(pg_temp.cr('2026-12-08 09:12'));
select is(pg_temp.notices('fa100000-0000-0000-0000-00000000000a'), 2::bigint, 'Pasados 10 minutos no avisa tarde');

select private.fire_flock_daily_notices(pg_temp.cr('2026-12-12 09:00'));
select is(pg_temp.notices('fa100000-0000-0000-0000-00000000000a'), 2::bigint, 'El sábado no es día de trabajo: no avisa');

-- Horario propio: sin aviso de inicio, cierre a las 17:00, también los sábados.
insert into public.flock_settings (user_id, workdays, notify_start, notify_end)
values ('fa100000-0000-0000-0000-00000000000a', '{0,1,2,3,4,5}', null, 1020);

select private.fire_flock_daily_notices(pg_temp.cr('2026-12-09 09:00'));
select is(pg_temp.notices('fa100000-0000-0000-0000-00000000000a'), 2::bigint, '"Sin aviso" no avisa');

select private.fire_flock_daily_notices(pg_temp.cr('2026-12-12 17:05'));
select is(pg_temp.notices('fa100000-0000-0000-0000-00000000000a'), 3::bigint, 'Respeta la hora y los días que eligió');
select is(
  pg_temp.last('fa100000-0000-0000-0000-00000000000a') ->> 'con_plan', 'false', 'Un día sin plan avisa igual'
);

select throws_ok(
  $$update public.flock_settings set notify_end = 1440 where user_id = 'fa100000-0000-0000-0000-00000000000a'$$,
  '23514', null, 'La hora del aviso debe ser del mismo día'
);

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fa200000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select is(
  (select count(*) from public.notifications where user_id = 'fa100000-0000-0000-0000-00000000000a'),
  0::bigint, 'Nadie ve los avisos de otro'
);
select throws_ok(
  $$select private.fire_flock_daily_notices()$$, '42501', null, 'Un usuario no puede disparar los avisos'
);
reset role;

select * from finish();
rollback;
