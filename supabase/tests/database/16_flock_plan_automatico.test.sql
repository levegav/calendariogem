-- Pruebas de FLOCK (fase 19): el servidor arma el plan del día antes de la hora de entrada.
begin;
create extension if not exists pgtap with schema extensions;
select plan(33);

insert into auth.users (id, email, aud, role) values
  ('fb100000-0000-0000-0000-00000000000a', 'pa.piloto@calendariogem.local', 'authenticated', 'authenticated'),
  ('fb200000-0000-0000-0000-00000000000b', 'pa.sinjira@calendariogem.local', 'authenticated', 'authenticated'),
  ('fb300000-0000-0000-0000-00000000000c', 'pa.sinflock@calendariogem.local', 'authenticated', 'authenticated'),
  ('fb400000-0000-0000-0000-00000000000d', 'pa.inactivo@calendariogem.local', 'authenticated', 'authenticated');
update public.profiles set active = true, must_change_password = false
  where id in ('fb100000-0000-0000-0000-00000000000a', 'fb200000-0000-0000-0000-00000000000b',
               'fb300000-0000-0000-0000-00000000000c');
update public.profiles set flock_access = true
  where id in ('fb100000-0000-0000-0000-00000000000a', 'fb200000-0000-0000-0000-00000000000b',
               'fb400000-0000-0000-0000-00000000000d');
-- Solo estos usuarios (la base local puede tener otros con Jira; se deshace al final).
delete from private.flock_jira;
-- Con Jira conectado: el piloto, el que no tiene FLOCK y el inactivo (el segundo no conectó Jira).
insert into private.flock_jira (user_id, site, email, secret_id) values
  ('fb100000-0000-0000-0000-00000000000a', 'https://gem.atlassian.net', 'piloto@gem.com', gen_random_uuid()),
  ('fb300000-0000-0000-0000-00000000000c', 'https://gem.atlassian.net', 'sinflock@gem.com', gen_random_uuid()),
  ('fb400000-0000-0000-0000-00000000000d', 'https://gem.atlassian.net', 'inactivo@gem.com', gen_random_uuid());

-- Hora de Costa Rica. El lunes 7/12/2026 es día de trabajo; el sábado 12 no.
create function pg_temp.cr(p text) returns timestamptz language sql immutable as $$
  select (p::timestamp at time zone 'America/Costa_Rica');
$$;
create function pg_temp.pending(p text) returns uuid[] language sql as $$
  select coalesce(array_agg(user_id order by user_id), '{}') from private.flock_auto_plan_pending(pg_temp.cr(p));
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'America/Costa_Rica')::date;
$$;
create function pg_temp.at(p_time text) returns timestamptz language sql stable as $$
  select ((pg_temp.today() + p_time::time) at time zone 'America/Costa_Rica');
$$;

-- ---------------------------------------------------------------------------
-- Quién necesita su plan y cuándo (horario por defecto: entrada a las 8:00)
-- ---------------------------------------------------------------------------
select is(pg_temp.pending('2026-12-07 07:44'), '{}'::uuid[], 'A las 7:44 todavía no (faltan más de 15 minutos)');
select is(
  pg_temp.pending('2026-12-07 07:45'), '{fb100000-0000-0000-0000-00000000000a}'::uuid[],
  'A las 7:45 sí: solo quien tiene FLOCK, está activo y conectó Jira'
);
select is(
  pg_temp.pending('2026-12-07 14:00'), '{fb100000-0000-0000-0000-00000000000a}'::uuid[],
  'Durante la jornada, si aún no tiene plan, también'
);
select is(pg_temp.pending('2026-12-07 17:00'), '{}'::uuid[], 'A la hora de salida ya no');
select is(pg_temp.pending('2026-12-12 07:50'), '{}'::uuid[], 'El sábado no es día de trabajo');

-- Horario propio: entra a las 7:00, también los sábados.
insert into public.flock_settings (user_id, work_start, workdays, lunch_start, lunch_end)
  values ('fb100000-0000-0000-0000-00000000000a', 420, '{0,1,2,3,4,5}', 720, 780);
select is(
  pg_temp.pending('2026-12-07 06:45'), '{fb100000-0000-0000-0000-00000000000a}'::uuid[],
  'Con entrada a las 7:00, a las 6:45'
);
select is(
  pg_temp.pending('2026-12-12 06:50'), '{fb100000-0000-0000-0000-00000000000a}'::uuid[],
  'Y el sábado, si lo marcó como día de trabajo'
);

-- Ya tiene plan (lo armó la app): no.
insert into public.flock_plan_days (user_id, plan_date) values ('fb100000-0000-0000-0000-00000000000a', '2026-12-07');
select is(pg_temp.pending('2026-12-07 07:00'), '{}'::uuid[], 'Si ya tiene plan, no se arma de nuevo');
-- Solo con bloques que Recalcular pasó a ese día: sí (falta el resto del plan).
update public.flock_plan_days set complete = false
 where user_id = 'fb100000-0000-0000-0000-00000000000a' and plan_date = '2026-12-07';
select is(
  pg_temp.pending('2026-12-07 07:00'), '{fb100000-0000-0000-0000-00000000000a}'::uuid[],
  'Si solo tiene lo que Recalcular pasó, sí se arma el resto'
);
delete from public.flock_plan_days where user_id = 'fb100000-0000-0000-0000-00000000000a';

-- ---------------------------------------------------------------------------
-- Tomar el turno y reintentos
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from public.flock_auto_plan_claim(pg_temp.cr('2026-12-07 06:45'))), 1,
  'La función toma a la persona'
);
select is(
  (select attempts::int from private.flock_auto_plan where user_id = 'fb100000-0000-0000-0000-00000000000a'), 1,
  'Cuenta el intento'
);
select is(
  (select count(*)::int from public.flock_auto_plan_claim(pg_temp.cr('2026-12-07 06:47'))), 0,
  'No la vuelve a tomar enseguida (otra ejecución no la repite)'
);
select is(
  (select count(*)::int from public.flock_auto_plan_claim(pg_temp.cr('2026-12-07 06:50'))), 1,
  'A los 5 minutos la toma de nuevo'
);
select is(
  (select count(*)::int from public.flock_auto_plan_claim(pg_temp.cr('2026-12-07 06:55'))) +
  (select count(*)::int from public.flock_auto_plan_claim(pg_temp.cr('2026-12-07 07:00'))) +
  (select count(*)::int from public.flock_auto_plan_claim(pg_temp.cr('2026-12-07 07:05'))), 2,
  'Hasta 4 intentos en el día'
);

-- Tras el último intento fallido avisa una vez en la campana, sin datos de Jira.
delete from public.notifications where user_id = 'fb100000-0000-0000-0000-00000000000a';
select public.flock_auto_plan_result('fb100000-0000-0000-0000-00000000000a', '2026-12-07', 'token');
select public.flock_auto_plan_result('fb100000-0000-0000-0000-00000000000a', '2026-12-07', 'token');
select is(
  (select array_agg(data - 'fecha') from public.notifications
    where user_id = 'fb100000-0000-0000-0000-00000000000a' and kind = 'flock'),
  array['{"momento":"sin_plan","motivo":"token"}'::jsonb],
  'Avisa una sola vez que no se pudo, con el motivo'
);

-- Antes del último intento no avisa; con éxito ya no se intenta más.
update private.flock_auto_plan set attempts = 1, notified = false, last_try_at = pg_temp.cr('2026-12-07 06:45');
delete from public.notifications where user_id = 'fb100000-0000-0000-0000-00000000000a';
select public.flock_auto_plan_result('fb100000-0000-0000-0000-00000000000a', '2026-12-07', 'jira');
select is(
  (select count(*)::int from public.notifications where user_id = 'fb100000-0000-0000-0000-00000000000a'), 0,
  'Antes del último intento no avisa'
);
select public.flock_auto_plan_result('fb100000-0000-0000-0000-00000000000a', '2026-12-07', null);
select is(pg_temp.pending('2026-12-07 08:00'), '{}'::uuid[], 'Si terminó bien, no se vuelve a intentar ese día');

-- ---------------------------------------------------------------------------
-- Lo que se usa para calcular: horario, bloques del día y lo que ocupa tiempo
-- ---------------------------------------------------------------------------
insert into public.outlook_events (user_id, item_id, event_key, subject, start_at, end_at, all_day, show_as, my_response) values
  ('fb100000-0000-0000-0000-00000000000a', 'A1', 'A1', 'Comité', pg_temp.at('09:00'), pg_temp.at('10:00'), false, 'Busy', 'Accept'),
  ('fb100000-0000-0000-0000-00000000000a', 'A2', 'A2', 'Vacaciones', pg_temp.at('00:00'),
   ((pg_temp.today() + 1)::timestamp at time zone 'America/Costa_Rica'), true, 'OOF', null),
  ('fb100000-0000-0000-0000-00000000000a', 'A3', 'A3', 'Mañana', pg_temp.at('09:00') + interval '1 day',
   pg_temp.at('10:00') + interval '1 day', false, 'Busy', 'Accept'),
  ('fb200000-0000-0000-0000-00000000000b', 'B1', 'B1', 'De otra persona', pg_temp.at('11:00'), pg_temp.at('12:00'), false, 'Busy', null);
insert into public.reminders (owner_id, title, start_at, end_at, category_id) values
  ('fb100000-0000-0000-0000-00000000000a', 'Propio', pg_temp.at('14:00'), pg_temp.at('15:00'),
   (select id from public.categories where name = 'Tarea')),
  ('fb200000-0000-0000-0000-00000000000b', 'Ajeno', pg_temp.at('15:00'), pg_temp.at('16:00'),
   (select id from public.categories where name = 'Tarea')),
  ('fb200000-0000-0000-0000-00000000000b', 'Etiquetada', pg_temp.at('16:00'), pg_temp.at('16:30'),
   (select id from public.categories where name = 'Tarea'));
insert into public.reminder_participants (reminder_id, user_id)
  select id, 'fb100000-0000-0000-0000-00000000000a' from public.reminders where title = 'Etiquetada';

create temp table ctx as
  select public.flock_auto_plan_context('fb100000-0000-0000-0000-00000000000a', pg_temp.today()) as c;
select is((select c -> 'settings' ->> 'work_start' from ctx), '420', 'Trae su horario');
select is(
  (select c -> 'settings' from public.flock_auto_plan_context('fb200000-0000-0000-0000-00000000000b', pg_temp.today()) as c),
  'null'::jsonb, 'Sin horario guardado: null (se usa el de por defecto)'
);
select is((select c -> 'complete' from ctx), 'null'::jsonb, 'Sin plan todavía');
select is(
  (select jsonb_array_length(c -> 'busy') from ctx), 4,
  'Ocupa tiempo: sus reuniones de hoy y sus recordatorios (propios o etiquetada), no los de otros ni los de mañana'
);
select is(
  (select e -> 'outlook' from ctx, jsonb_array_elements(c -> 'busy') e where e ->> 'start_at' = to_jsonb(pg_temp.at('09:00')) #>> '{}'),
  '{"show_as":"Busy","my_response":"Accept","is_cancelled":false}'::jsonb,
  'De las reuniones trae solo lo que el plan necesita'
);
select is(
  (select (e ->> 'end_at')::timestamptz from ctx, jsonb_array_elements(c -> 'busy') e where (e ->> 'all_day')::boolean),
  pg_temp.at('00:00'), 'La de todo el día termina el mismo día (como en la app)'
);
select ok(
  not exists (select 1 from ctx, jsonb_array_elements(c -> 'busy') e where e::text ~ 'Comité|Propio|Etiquetada'),
  'No trae asuntos ni títulos'
);

-- ---------------------------------------------------------------------------
-- Guardar el plan desde el servidor
-- ---------------------------------------------------------------------------
insert into private.flock_auto_plan (user_id, plan_date, attempts, last_try_at)
  values ('fb100000-0000-0000-0000-00000000000a', pg_temp.today(), 1, now());
select is(
  public.flock_auto_save_plan('fb100000-0000-0000-0000-00000000000a', pg_temp.today(), jsonb_build_array(
    jsonb_build_object('task_key', 'IP-4', 'task_title', 'Integración', 'start_at', pg_temp.at('07:00'), 'minutes', 60, 'score', 75))),
  true, 'Guarda el plan de hoy'
);
select is(
  (select array_agg(task_key || ' ' || task_title || ' ' || status) from public.flock_plan_blocks
    where user_id = 'fb100000-0000-0000-0000-00000000000a'),
  array['IP-4 Integración planeado'], 'Con la clave, el título y sin marcar'
);
select is(
  (select done from private.flock_auto_plan where user_id = 'fb100000-0000-0000-0000-00000000000a' and plan_date = pg_temp.today()),
  true, 'Queda como hecho'
);
select is(
  public.flock_auto_save_plan('fb100000-0000-0000-0000-00000000000a', pg_temp.today(), '[]'::jsonb),
  false, 'Si ya tenía plan (la app se adelantó), no lo cambia'
);
select throws_ok(
  $$select public.flock_auto_save_plan('fb300000-0000-0000-0000-00000000000c', pg_temp.today(), '[]'::jsonb)$$,
  '42501', null, 'Sin FLOCK no se guarda'
);
select throws_ok(
  $$select public.flock_auto_save_plan('fb100000-0000-0000-0000-00000000000a', pg_temp.today() + 1, '[]'::jsonb)$$,
  'P0001', null, 'Solo el plan de hoy'
);

-- La app sigue guardando como antes.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fb200000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select is(public.flock_save_plan(pg_temp.today(), '[]'::jsonb), true, 'La app guarda su plan como antes');

-- ---------------------------------------------------------------------------
-- Permisos: solo el servidor
-- ---------------------------------------------------------------------------
select throws_ok(
  $$select public.flock_auto_plan_claim()$$, '42501', null, 'Un usuario no puede tomar turnos'
);
select throws_ok(
  $$select public.flock_auto_plan_context('fb100000-0000-0000-0000-00000000000a', current_date)$$, '42501', null,
  'Un usuario no puede leer lo de otra persona'
);
reset role;

select * from finish();
rollback;
