-- Pruebas de FLOCK (fase 17): Slips (trabajo registrado), quién los escribe y
-- lee, y lo que recibe el agente para Outlook.
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

insert into auth.users (id, email, aud, role) values
  ('fb000000-0000-0000-0000-00000000000b', 'ps.piloto@calendariogem.local', 'authenticated', 'authenticated'),
  ('fc000000-0000-0000-0000-00000000000c', 'ps.otro@calendariogem.local', 'authenticated', 'authenticated'),
  ('fd000000-0000-0000-0000-00000000000d', 'ps.admin@calendariogem.local', 'authenticated', 'authenticated');
update public.profiles set active = true, must_change_password = false
  where id in ('fb000000-0000-0000-0000-00000000000b', 'fc000000-0000-0000-0000-00000000000c',
               'fd000000-0000-0000-0000-00000000000d');
update public.profiles set flock_access = true where id = 'fb000000-0000-0000-0000-00000000000b';
update public.profiles set role = 'admin' where id = 'fd000000-0000-0000-0000-00000000000d';
insert into public.outlook_links (user_id, email) values ('fb000000-0000-0000-0000-00000000000b', 'slips.flock@empresa.com');

create function pg_temp.at(p_days int, p_time text) returns timestamptz language sql stable as $$
  select ((((now() at time zone 'America/Costa_Rica')::date + p_days) + p_time::time) at time zone 'America/Costa_Rica');
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'America/Costa_Rica')::date;
$$;
grant execute on function pg_temp.at(int, text), pg_temp.today() to authenticated;

-- Un plan de hoy con un bloque cumplido y otro planeado.
insert into public.flock_plan_days (user_id, plan_date) values ('fb000000-0000-0000-0000-00000000000b', pg_temp.today());
insert into public.flock_plan_blocks (user_id, plan_date, task_key, task_title, start_at, minutes, score, status) values
  ('fb000000-0000-0000-0000-00000000000b', pg_temp.today(), 'LIT-88', 'Contestar demanda', pg_temp.at(0, '08:00'), 60, 90, 'cumplido'),
  ('fb000000-0000-0000-0000-00000000000b', pg_temp.today(), 'LEG-2', 'Pagar patentes', pg_temp.at(0, '09:00'), 60, 50, 'planeado');
create function pg_temp.block(p_key text) returns bigint language sql as $$
  select id from public.flock_plan_blocks where user_id = 'fb000000-0000-0000-0000-00000000000b' and task_key = p_key;
$$;

-- ---------------------------------------------------------------------------
-- Escribir (como la Edge Function)
-- ---------------------------------------------------------------------------
select is(
  (public.flock_slip_put('fb000000-0000-0000-0000-00000000000b', null, pg_temp.block('LIT-88'), 'LIT-88',
     ' Contestar demanda ', pg_temp.at(0, '08:00'), 60, '  ')).task_title,
  'Contestar demanda', 'Crea el Slip de un bloque cumplido'
);
select is(
  (select note from public.flock_slips where task_key = 'LIT-88' and user_id = 'fb000000-0000-0000-0000-00000000000b'),
  null, 'Sin nota, queda vacía (es opcional)'
);
select is(
  (public.flock_slip_put('fb000000-0000-0000-0000-00000000000b', null, pg_temp.block('LIT-88'), 'LIT-88',
     null, pg_temp.at(0, '08:15'), 45, 'Borrador listo')).minutes::int,
  45, 'El mismo bloque no crea otro: ajusta el que tenía'
);
select is(
  (select count(*)::int from public.flock_slips where user_id = 'fb000000-0000-0000-0000-00000000000b'), 1,
  'Sigue habiendo un solo Slip para ese bloque'
);
select results_eq(
  $$select task_title, note, (start_at = pg_temp.at(0, '08:15')) from public.flock_slips
     where user_id = 'fb000000-0000-0000-0000-00000000000b'$$,
  $$values ('Contestar demanda', 'Borrador listo', true)$$,
  'Guarda la hora y la nota nuevas y conserva el título'
);
select throws_ok(
  format($$select public.flock_slip_put('fb000000-0000-0000-0000-00000000000b', null, %s, 'LEG-2', null, %L, 60, null)$$,
    pg_temp.block('LEG-2'), pg_temp.at(0, '09:00')),
  'P0001', null, 'Un bloque que no está cumplido no lleva Slip'
);
select lives_ok(
  format($$select public.flock_slip_put('fb000000-0000-0000-0000-00000000000b', null, null, 'OPS-7', 'Urgencia', %L, 30, 'Llamada')$$,
    pg_temp.at(-2, '15:00')),
  'Registra trabajo a mano (sin bloque), de otro día'
);
select throws_ok(
  format($$select public.flock_slip_put('fb000000-0000-0000-0000-00000000000b', null, null, 'OPS-7', null, %L, 30, null)$$,
    pg_temp.at(1, '08:00')),
  'P0001', null, 'No se registra trabajo de mañana'
);
select throws_ok(
  format($$select public.flock_slip_put('fb000000-0000-0000-0000-00000000000b', null, null, 'OPS-7', null, %L, 30, null)$$,
    pg_temp.at(-61, '08:00')),
  'P0001', null, 'Ni de hace más de 60 días'
);
select throws_ok(
  format($$select public.flock_slip_put('fb000000-0000-0000-0000-00000000000b', null, null, 'OPS-7', null, %L, 2, null)$$,
    pg_temp.at(0, '08:00')),
  '23514', null, 'Al menos 5 minutos'
);
select throws_ok(
  format($$select public.flock_slip_put('fc000000-0000-0000-0000-00000000000c', null, null, 'OPS-7', null, %L, 30, null)$$,
    pg_temp.at(0, '08:00')),
  '42501', null, 'Sin FLOCK no se registra trabajo'
);
select throws_ok(
  format($$select public.flock_slip_put('fc000000-0000-0000-0000-00000000000c', null, %s, 'LIT-88', null, %L, 30, null)$$,
    pg_temp.block('LIT-88'), pg_temp.at(0, '08:00')),
  '42501', null, 'Ni con un bloque de otra persona'
);

select public.flock_slip_jira('fb000000-0000-0000-0000-00000000000b',
  (select id from public.flock_slips where task_key = 'LIT-88' and user_id = 'fb000000-0000-0000-0000-00000000000b'), '10042', null);
select is(
  (select jira_worklog_id from public.flock_slips where task_key = 'LIT-88' and user_id = 'fb000000-0000-0000-0000-00000000000b'),
  '10042', 'Guarda el id del registro de tiempo en Jira'
);
select public.flock_slip_jira('fb000000-0000-0000-0000-00000000000b',
  (select id from public.flock_slips where task_key = 'LIT-88' and user_id = 'fb000000-0000-0000-0000-00000000000b'), '10042', null, '20077');
select results_eq(
  $$select jira_worklog_id, jira_comment_id from public.flock_slips
     where task_key = 'LIT-88' and user_id = 'fb000000-0000-0000-0000-00000000000b'$$,
  $$values ('10042'::text, '20077'::text)$$,
  'Y el del comentario con la nota'
);

-- ---------------------------------------------------------------------------
-- Leer: cada quien los suyos; nadie escribe directo
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fb000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select is((select count(*)::int from public.flock_slips), 2, 'La persona ve sus Slips');
select throws_ok(
  $$update public.flock_slips set minutes = 600$$, '42501', null, 'No los cambia directo (solo por la función)'
);
select ok(
  has_table_privilege('service_role', 'public.flock_slips', 'select')
    and not has_table_privilege('service_role', 'public.flock_slips', 'update'),
  'La Edge Function los lee (para saber cómo estaban) pero escribe solo con las funciones'
);
select throws_ok(
  format($$insert into public.flock_slips (user_id, task_key, start_at, minutes) values ('fb000000-0000-0000-0000-00000000000b', 'A-1', %L, 30)$$, now()),
  '42501', null, 'Ni los crea directo'
);
select throws_ok(
  $$select public.flock_slip_put('fb000000-0000-0000-0000-00000000000b', null, null, 'A-1', null, now(), 30, null)$$,
  '42501', null, 'Ni llama a la función de escritura'
);
select set_config('request.jwt.claims', '{"sub":"fc000000-0000-0000-0000-00000000000c","role":"authenticated"}', true);
select is((select count(*)::int from public.flock_slips), 0, 'Otra persona no los ve');
reset role;

-- ---------------------------------------------------------------------------
-- Outlook: los Slips van como citas en Libre, con el mismo interruptor
-- ---------------------------------------------------------------------------
create function pg_temp.slips_target() returns jsonb language sql as $$
  select t.slips from public.flock_outlook_targets() t where t.user_id = 'fb000000-0000-0000-0000-00000000000b';
$$;
select is(pg_temp.slips_target(), null, 'Con el interruptor apagado no van a Outlook');
insert into public.flock_settings (user_id, write_outlook) values ('fb000000-0000-0000-0000-00000000000b', true);
select results_eq(
  $$select s ->> 'subject', s ->> 'body' like '%Borrador listo%', s ->> 'version' ~ '^[0-9]+$' from jsonb_array_elements(pg_temp.slips_target()) s order by s ->> 'start_at'$$,
  $$values ('Slip · OPS-7 · Urgencia', false, true), ('Slip · LIT-88 · Contestar demanda', true, true)$$,
  'Encendido, el agente recibe los Slips con la nota en el texto y su versión'
);
select public.flock_outlook_save('fb000000-0000-0000-0000-00000000000b', jsonb_build_array(
  jsonb_build_object('slip_id', (select id from public.flock_slips where task_key = 'OPS-7'), 'outlook_id', 'SLIP-1')));
select is(
  (select outlook_id from public.flock_slips where task_key = 'OPS-7'), 'SLIP-1',
  'Guarda la cita del Slip en Outlook'
);

-- Borrar y quitar FLOCK
select is(
  (select task_key from public.flock_slip_remove('fb000000-0000-0000-0000-00000000000b',
     (select id from public.flock_slips where task_key = 'OPS-7'))),
  'OPS-7', 'Borra un Slip'
);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fd000000-0000-0000-0000-00000000000d","role":"authenticated"}', true);
select public.admin_update_user('fb000000-0000-0000-0000-00000000000b', 'Piloto', 'user', true, '#5a5a5a', null, false);
reset role;
select is(
  (select count(*)::int from public.flock_slips where user_id = 'fb000000-0000-0000-0000-00000000000b'), 0,
  'Al quitarle FLOCK se borran sus Slips'
);

select * from finish();
rollback;
