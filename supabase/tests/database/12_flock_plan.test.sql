-- Pruebas de FLOCK (fase 15): horario, plan del día congelado, recalcular,
-- quién ve y cambia qué, y borrado al quitar FLOCK o por antigüedad.
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

insert into auth.users (id, email, aud, role) values
  ('f4444444-4444-4444-4444-444444444444', 'pl.admin@calendariogem.local', 'authenticated', 'authenticated'),
  ('f5555555-5555-5555-5555-555555555555', 'pl.piloto@calendariogem.local', 'authenticated', 'authenticated'),
  ('f6666666-6666-6666-6666-666666666666', 'pl.otro@calendariogem.local', 'authenticated', 'authenticated'),
  ('f7777777-7777-7777-7777-777777777777', 'pl.sinflock@calendariogem.local', 'authenticated', 'authenticated');
update public.profiles set active = true, must_change_password = false
  where id in ('f4444444-4444-4444-4444-444444444444', 'f5555555-5555-5555-5555-555555555555',
               'f6666666-6666-6666-6666-666666666666', 'f7777777-7777-7777-7777-777777777777');
update public.profiles set role = 'admin' where id = 'f4444444-4444-4444-4444-444444444444';
update public.profiles set flock_access = true
  where id in ('f5555555-5555-5555-5555-555555555555', 'f6666666-6666-6666-6666-666666666666');

-- Hora de hoy en Costa Rica como instante (p. ej. pg_temp.at('08:00')).
create function pg_temp.at(p_time text) returns timestamptz language sql stable as $$
  select (((now() at time zone 'America/Costa_Rica')::date + p_time::time) at time zone 'America/Costa_Rica');
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'America/Costa_Rica')::date;
$$;
create function pg_temp.blocks_of(p_user uuid) returns int language sql security definer as $$
  select count(*)::int from public.flock_plan_blocks where user_id = p_user;
$$;
create function pg_temp.settings_of(p_user uuid) returns int language sql security definer as $$
  select count(*)::int from public.flock_settings where user_id = p_user;
$$;
grant execute on function pg_temp.at(text), pg_temp.today(), pg_temp.blocks_of(uuid), pg_temp.settings_of(uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Sin FLOCK no hay nada
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f7777777-7777-7777-7777-777777777777","role":"authenticated"}', true);
select throws_ok(
  $$insert into public.flock_settings (user_id) values ('f7777777-7777-7777-7777-777777777777')$$,
  '42501', null, 'Sin FLOCK no se guarda un horario'
);
select throws_ok(
  format($$select public.flock_save_plan(%L, '[]')$$, pg_temp.today()),
  '42501', 'No tiene acceso a FLOCK.', 'Sin FLOCK no se guarda un plan'
);

-- ---------------------------------------------------------------------------
-- Horario
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"f5555555-5555-5555-5555-555555555555","role":"authenticated"}', true);
select lives_ok($$insert into public.flock_settings default values$$, 'El piloto guarda su horario (valores por defecto)');
select results_eq(
  $$select workdays, work_start::int, work_end::int, lunch_start::int, lunch_end::int, reserve_pct::int, block_minutes::int
      from public.flock_settings$$,
  $$values ('{0,1,2,3,4}'::smallint[], 480, 1020, 720, 780, 50, 60)$$,
  'Por defecto: lunes a viernes, 8:00 a 17:00, almuerzo 12:00 a 13:00, reserva 50 %, bloques de 60 min'
);
select lives_ok(
  $$update public.flock_settings set work_start = 450, lunch_start = null, lunch_end = null, reserve_pct = 40$$,
  'Puede cambiar su horario y quitar el almuerzo'
);
select throws_ok($$update public.flock_settings set work_end = 470$$, '23514', null, 'El día debe durar al menos una hora');
select throws_ok(
  $$update public.flock_settings set lunch_start = 300, lunch_end = 360$$, '23514', null, 'El almuerzo va dentro del horario'
);
select throws_ok($$update public.flock_settings set reserve_pct = 95$$, '23514', null, 'La reserva es como máximo 90 %');
select throws_ok($$update public.flock_settings set block_minutes = 20$$, '23514', null, 'Los bloques duran de 30 a 90 min');
select throws_ok($$update public.flock_settings set workdays = '{7}'$$, '23514', null, 'Los días van de 0 (lunes) a 6 (domingo)');
select throws_ok(
  $$insert into public.flock_settings (user_id) values ('f6666666-6666-6666-6666-666666666666')$$,
  '42501', null, 'No puede crear el horario de otra persona'
);

select set_config('request.jwt.claims', '{"sub":"f6666666-6666-6666-6666-666666666666","role":"authenticated"}', true);
select is((select count(*)::int from public.flock_settings), 0, 'Otra persona no ve el horario del piloto');

-- ---------------------------------------------------------------------------
-- Guardar el plan de hoy
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"f5555555-5555-5555-5555-555555555555","role":"authenticated"}', true);
select throws_ok(
  format($$select public.flock_save_plan(%L, '[]')$$, pg_temp.today() + 1),
  'P0001', 'Solo se puede calcular el plan de hoy.', 'Solo el plan de hoy'
);
select throws_ok(
  format($$select public.flock_save_plan(%L, '{}')$$, pg_temp.today()),
  'P0001', 'El plan no es válido.', 'Los bloques deben venir en una lista'
);
select throws_ok(
  format($$select public.flock_save_plan(%L, %L)$$, pg_temp.today(),
    jsonb_build_array(jsonb_build_object('task_key', 'LIT-88', 'start_at', pg_temp.at('08:00') + interval '1 day',
      'minutes', 60, 'score', 70))),
  'P0001', null, 'Un bloque no puede ser de otro día'
);
select throws_ok(
  format($$select public.flock_save_plan(%L, %L)$$, pg_temp.today(),
    jsonb_build_array(jsonb_build_object('task_key', 'Presentar escrito', 'start_at', pg_temp.at('08:00'),
      'minutes', 60, 'score', 70))),
  '23514', null, 'Solo se guarda la clave de la tarea, no texto'
);
select is(
  public.flock_save_plan(pg_temp.today(), jsonb_build_array(
    jsonb_build_object('task_key', 'LIT-88', 'start_at', pg_temp.at('08:00'), 'minutes', 60, 'score', 95),
    jsonb_build_object('task_key', 'LEG-214', 'start_at', pg_temp.at('14:00'), 'minutes', 60, 'score', 72),
    jsonb_build_object('task_key', 'LEG-220', 'start_at', pg_temp.at('15:00'), 'minutes', 45, 'score', 50))),
  true, 'Guarda el plan del día'
);
select is(
  public.flock_save_plan(pg_temp.today(), jsonb_build_array(
    jsonb_build_object('task_key', 'LIT-91', 'start_at', pg_temp.at('09:00'), 'minutes', 60, 'score', 30))),
  false, 'El plan queda congelado: un segundo cálculo no hace nada'
);
select is((select count(*)::int from public.flock_plan_blocks), 3, 'Siguen los 3 bloques del primer cálculo');
select is((select count(*)::int from public.flock_plan_days), 1, 'Y un día con plan');

-- Marcar bloques
select lives_ok(
  $$update public.flock_plan_blocks set status = 'no_cumplido' where task_key = 'LEG-220'$$,
  'Marca un bloque como no cumplido'
);
select throws_ok(
  $$update public.flock_plan_blocks set minutes = 90 where task_key = 'LIT-88'$$,
  '42501', null, 'De un bloque solo se cambia el estado'
);
select throws_ok(
  $$update public.flock_plan_blocks set status = 'hecho' where task_key = 'LIT-88'$$,
  '23514', null, 'El estado es planeado, cumplido o no cumplido'
);
select throws_ok(
  format($$insert into public.flock_plan_blocks (user_id, plan_date, task_key, start_at, minutes, score)
           values ('f5555555-5555-5555-5555-555555555555', %L, 'LIT-1', now(), 60, 10)$$, pg_temp.today()),
  '42501', null, 'Los bloques no se insertan directo (solo con flock_save_plan)'
);
select throws_ok($$delete from public.flock_plan_blocks$$, '42501', null, 'Los bloques no se borran directo');

-- Otra persona
select set_config('request.jwt.claims', '{"sub":"f6666666-6666-6666-6666-666666666666","role":"authenticated"}', true);
select is((select count(*)::int from public.flock_plan_blocks), 0, 'Otra persona no ve los bloques del piloto');
update public.flock_plan_blocks set status = 'cumplido';
select is(pg_temp.blocks_of('f5555555-5555-5555-5555-555555555555'), 3, 'Ni los puede marcar');
reset role;
select is(
  (select count(*)::int from public.flock_plan_blocks
    where user_id = 'f5555555-5555-5555-5555-555555555555' and status = 'cumplido'), 0,
  'Ningún bloque del piloto quedó marcado por otra persona'
);

-- ---------------------------------------------------------------------------
-- Recalcular desde las 12:00: se va el bloque sin marcar de las 14:00; se
-- quedan el de las 8:00 (antes) y el de las 15:00 (ya marcado).
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f5555555-5555-5555-5555-555555555555","role":"authenticated"}', true);
select throws_ok(
  format($$select public.flock_save_plan(%L, %L, %L)$$, pg_temp.today(),
    jsonb_build_array(jsonb_build_object('task_key', 'LIT-91', 'start_at', pg_temp.at('11:00'), 'minutes', 60, 'score', 30)),
    pg_temp.at('12:00')),
  'P0001', null, 'Al recalcular, los bloques nuevos empiezan desde la hora indicada'
);
select is(
  public.flock_save_plan(pg_temp.today(),
    jsonb_build_array(jsonb_build_object('task_key', 'LIT-91', 'start_at', pg_temp.at('13:00'), 'minutes', 60, 'score', 30)),
    pg_temp.at('12:00')),
  true, 'Recalcula desde las 12:00'
);
select results_eq(
  $$select task_key, status from public.flock_plan_blocks order by start_at$$,
  $$values ('LIT-88', 'planeado'), ('LIT-91', 'planeado'), ('LEG-220', 'no_cumplido')$$,
  'Respeta lo anterior a la hora y lo ya marcado; reemplaza el resto'
);
reset role;

-- ---------------------------------------------------------------------------
-- Al quitar FLOCK se borra todo; los planes viejos se borran solos
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f4444444-4444-4444-4444-444444444444","role":"authenticated"}', true);
select public.admin_update_user('f5555555-5555-5555-5555-555555555555', 'Piloto', 'user', true, '#5a5a5a', null, false);
reset role;
select is(
  pg_temp.blocks_of('f5555555-5555-5555-5555-555555555555') + pg_temp.settings_of('f5555555-5555-5555-5555-555555555555'),
  0, 'Al quitarle FLOCK se borran su horario y sus bloques'
);

insert into public.flock_plan_days (user_id, plan_date) values
  ('f6666666-6666-6666-6666-666666666666', pg_temp.today() - 400),
  ('f6666666-6666-6666-6666-666666666666', pg_temp.today() - 30);
insert into public.flock_plan_blocks (user_id, plan_date, task_key, start_at, minutes, score) values
  ('f6666666-6666-6666-6666-666666666666', pg_temp.today() - 400, 'LIT-1', now() - interval '400 days', 60, 10);
select is(private.purge_old_flock_plans(), 1, 'La limpieza borra los días de hace más de un año');
select is(
  (select count(*)::int from public.flock_plan_days where user_id = 'f6666666-6666-6666-6666-666666666666'), 1,
  'y conserva los recientes'
);
select is((select count(*)::int from cron.job where jobname = 'flock-planes-viejos'), 1, 'La limpieza corre cada noche');

select * from finish();
rollback;
