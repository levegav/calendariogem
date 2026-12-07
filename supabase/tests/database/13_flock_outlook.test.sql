-- Pruebas de FLOCK (fase 16): bloques que pasan a otro día al recalcular, el
-- día siguiente "incompleto", y lo que el agente escribe en Outlook.
begin;
create extension if not exists pgtap with schema extensions;
select plan(36);

insert into auth.users (id, email, aud, role) values
  ('f8888888-8888-8888-8888-888888888888', 'po.piloto@calendariogem.local', 'authenticated', 'authenticated'),
  ('f9999999-9999-9999-9999-999999999999', 'po.otro@calendariogem.local', 'authenticated', 'authenticated'),
  ('fa000000-0000-0000-0000-00000000000a', 'po.admin@calendariogem.local', 'authenticated', 'authenticated');
update public.profiles set active = true, must_change_password = false
  where id in ('f8888888-8888-8888-8888-888888888888', 'f9999999-9999-9999-9999-999999999999',
               'fa000000-0000-0000-0000-00000000000a');
update public.profiles set flock_access = true
  where id in ('f8888888-8888-8888-8888-888888888888', 'f9999999-9999-9999-9999-999999999999');
update public.profiles set role = 'admin' where id = 'fa000000-0000-0000-0000-00000000000a';
insert into public.outlook_links (user_id, email) values
  ('f8888888-8888-8888-8888-888888888888', 'piloto.flock@empresa.com'),
  ('f9999999-9999-9999-9999-999999999999', 'otro.flock@empresa.com');
insert into private.flock_jira (user_id, site, email, secret_id) values
  ('f8888888-8888-8888-8888-888888888888', 'https://gem.atlassian.net', 'piloto@gem.com', gen_random_uuid());

-- Hora de un día (0 = hoy) en Costa Rica como instante.
create function pg_temp.at(p_days int, p_time text) returns timestamptz language sql stable as $$
  select ((((now() at time zone 'America/Costa_Rica')::date + p_days) + p_time::time) at time zone 'America/Costa_Rica');
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'America/Costa_Rica')::date;
$$;
create function pg_temp.block(p_key text, p_title text, p_start timestamptz, p_minutes int default 60) returns jsonb
language sql immutable as $$
  select jsonb_build_object('task_key', p_key, 'task_title', p_title, 'start_at', p_start, 'minutes', p_minutes, 'score', 50);
$$;
-- Lo que el agente recibe de un usuario (null si no está en la lista).
create function pg_temp.target(p_user uuid) returns jsonb language sql as $$
  select t.blocks from public.flock_outlook_targets() t where t.user_id = p_user;
$$;
grant execute on function pg_temp.at(int, text), pg_temp.today(), pg_temp.block(text, text, timestamptz, int)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Plan de hoy con título; Recalcular pasa una tarea a mañana
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f8888888-8888-8888-8888-888888888888","role":"authenticated"}', true);
insert into public.flock_settings default values;
select is(
  (select write_outlook from public.flock_settings), false,
  'Escribir en Outlook viene apagado'
);
select is(
  public.flock_save_plan(pg_temp.today(), jsonb_build_array(
    pg_temp.block('LIT-88', '  Revisar contrato  ', pg_temp.at(0, '08:00')),
    pg_temp.block('LEG-2', null, pg_temp.at(0, '16:00')))),
  true, 'Guarda el plan de hoy'
);
select is(
  (select task_title from public.flock_plan_blocks where task_key = 'LIT-88'), 'Revisar contrato',
  'Guarda el título de la tarea (sin espacios de más)'
);
select throws_ok(
  format($$select public.flock_save_plan(%L, %L)$$, pg_temp.today(),
    jsonb_build_array(pg_temp.block('LIT-1', null, pg_temp.at(1, '08:00')))),
  'P0001', null, 'El primer cálculo solo guarda bloques de hoy'
);
select throws_ok(
  format($$select public.flock_save_plan(%L, %L, %L)$$, pg_temp.today(),
    jsonb_build_array(pg_temp.block('LIT-1', null, pg_temp.at(15, '08:00'))), pg_temp.at(0, '15:00')),
  'P0001', null, 'Al recalcular no se pasa más allá de 14 días'
);
select throws_ok(
  format($$select public.flock_save_plan(%L, %L, %L)$$, pg_temp.today(),
    jsonb_build_array(pg_temp.block('LIT-1', null, pg_temp.at(-1, '08:00'))), pg_temp.at(0, '15:00')),
  'P0001', null, 'Ni hacia días pasados'
);
select is(
  public.flock_save_plan(pg_temp.today(),
    jsonb_build_array(pg_temp.block('LEG-2', 'Pagar patentes', pg_temp.at(1, '08:00'))),
    pg_temp.at(0, '15:00')),
  true, 'Recalcular a las 15:00 pasa LEG-2 a mañana'
);
select results_eq(
  $$select task_key, plan_date - pg_temp.today() from public.flock_plan_blocks order by start_at$$,
  $$values ('LIT-88', 0), ('LEG-2', 1)$$,
  'Hoy queda LIT-88 y LEG-2 queda mañana'
);
select is(
  (select complete from public.flock_plan_days where plan_date = pg_temp.today() + 1), false,
  'Mañana queda incompleto (el resto del plan se arma ese día)'
);
select is(
  public.flock_save_plan(pg_temp.today(),
    jsonb_build_array(pg_temp.block('LEG-2', 'Pagar patentes', pg_temp.at(2, '09:00'))),
    pg_temp.at(0, '15:00')),
  true, 'Recalcular otra vez reemplaza lo que había pasado a otros días'
);
select results_eq(
  $$select plan_date - pg_temp.today() from public.flock_plan_days order by plan_date$$,
  $$values (0), (2)$$,
  'Mañana, sin bloques, ya no figura; pasado mañana sí'
);
select is(
  (select count(*)::int from public.flock_plan_blocks where task_key = 'LEG-2'), 1,
  'LEG-2 queda una sola vez'
);
reset role;

-- ---------------------------------------------------------------------------
-- El día que llega: se arma alrededor de lo que pasó (hoy simulado)
-- ---------------------------------------------------------------------------
-- Se simula que hoy ya tenía solo bloques pasados por Recalcular.
insert into public.flock_plan_days (user_id, plan_date, complete) values
  ('f9999999-9999-9999-9999-999999999999', pg_temp.today(), false);
insert into public.flock_plan_blocks (user_id, plan_date, task_key, start_at, minutes, score) values
  ('f9999999-9999-9999-9999-999999999999', pg_temp.today(), 'OPS-1', pg_temp.at(0, '08:00'), 60, 40),
  ('f9999999-9999-9999-9999-999999999999', pg_temp.today(), 'OPS-9', pg_temp.at(0, '09:00'), 60, 40);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f9999999-9999-9999-9999-999999999999","role":"authenticated"}', true);
select is(
  public.flock_save_plan(pg_temp.today(),
    jsonb_build_array(pg_temp.block('OPS-5', 'Nueva', pg_temp.at(0, '10:00'))), null, array['OPS-9']),
  true, 'El primer cálculo del día completa un día que tenía bloques pasados'
);
select results_eq(
  $$select task_key from public.flock_plan_blocks order by start_at$$,
  $$values ('OPS-1'), ('OPS-5')$$,
  'Respeta lo que pasó y quita las tareas que ya no están abiertas'
);
select is(
  public.flock_save_plan(pg_temp.today(), jsonb_build_array(pg_temp.block('OPS-6', null, pg_temp.at(0, '11:00')))),
  false, 'Ya completo, queda congelado'
);
reset role;

-- ---------------------------------------------------------------------------
-- Lo que recibe el agente
-- ---------------------------------------------------------------------------
select is(pg_temp.target('f8888888-8888-8888-8888-888888888888'), null, 'Con el interruptor apagado no se escribe nada');
update public.flock_settings set write_outlook = true where user_id = 'f8888888-8888-8888-8888-888888888888';
select is(
  jsonb_array_length(pg_temp.target('f8888888-8888-8888-8888-888888888888')), 2,
  'Encendido, el agente recibe los bloques de hoy en adelante'
);
select is(
  pg_temp.target('f8888888-8888-8888-8888-888888888888') -> 0 ->> 'subject', 'FLOCK · LIT-88 · Revisar contrato',
  'El asunto lleva la clave y el título'
);
select ok(
  (pg_temp.target('f8888888-8888-8888-8888-888888888888') -> 0 ->> 'body') like '%https://gem.atlassian.net/browse/LIT-88',
  'El texto lleva el enlace a Jira'
);
select is(
  (pg_temp.target('f8888888-8888-8888-8888-888888888888') -> 0 ->> 'end_at')::timestamptz, pg_temp.at(0, '09:00'),
  'Con la hora de fin'
);
update public.flock_plan_blocks set status = 'no_cumplido' where user_id = 'f8888888-8888-8888-8888-888888888888' and task_key = 'LIT-88';
select is(
  jsonb_array_length(pg_temp.target('f8888888-8888-8888-8888-888888888888')), 1,
  'Un bloque no cumplido se quita de Outlook'
);
update public.flock_plan_blocks set status = 'cumplido' where user_id = 'f8888888-8888-8888-8888-888888888888' and task_key = 'LIT-88';

-- El agente informa: creó una cita, y la otra la borró la persona.
select public.flock_outlook_save('f8888888-8888-8888-8888-888888888888', jsonb_build_array(
  jsonb_build_object('block_id', (select id from public.flock_plan_blocks where user_id = 'f8888888-8888-8888-8888-888888888888' and task_key = 'LIT-88'), 'outlook_id', 'AAMk-1'),
  jsonb_build_object('block_id', (select id from public.flock_plan_blocks where user_id = 'f8888888-8888-8888-8888-888888888888' and task_key = 'LEG-2'), 'outlook_id', null, 'removed', true),
  -- un bloque de otra persona no se toca
  jsonb_build_object('block_id', (select id from public.flock_plan_blocks where user_id = 'f9999999-9999-9999-9999-999999999999' and task_key = 'OPS-1'), 'outlook_id', 'X')));
select results_eq(
  $$select task_key, outlook_id, outlook_removed from public.flock_plan_blocks
     where user_id = 'f8888888-8888-8888-8888-888888888888' order by start_at$$,
  $$values ('LIT-88', 'AAMk-1', false), ('LEG-2', null, true)$$,
  'Guarda la cita creada y marca la que la persona borró'
);
select is(
  (select outlook_id from public.flock_plan_blocks where user_id = 'f9999999-9999-9999-9999-999999999999' and task_key = 'OPS-1'), null,
  'No toca bloques de otra persona'
);
select results_eq(
  $$select b ->> 'subject', b ->> 'outlook_id' from jsonb_array_elements(pg_temp.target('f8888888-8888-8888-8888-888888888888')) b$$,
  $$values ('FLOCK · LIT-88 · Revisar contrato', 'AAMk-1')$$,
  'La que borró la persona no se vuelve a crear'
);

-- Apagar el interruptor: hay que limpiar Outlook.
update public.flock_settings set write_outlook = false where user_id = 'f8888888-8888-8888-8888-888888888888';
select is(
  pg_temp.target('f8888888-8888-8888-8888-888888888888'), '[]'::jsonb,
  'Al apagarlo, el agente recibe una lista vacía (borra las citas de FLOCK)'
);
select public.flock_outlook_save('f8888888-8888-8888-8888-888888888888', '[]', true);
select is(pg_temp.target('f8888888-8888-8888-8888-888888888888'), null, 'Ya limpio, deja de recibirlo');
select is(
  (select count(*)::int from public.flock_plan_blocks where outlook_id is not null
      and user_id = 'f8888888-8888-8888-8888-888888888888'), 0,
  'y olvida los identificadores de las citas borradas'
);

-- Quitar FLOCK con el interruptor encendido también limpia.
update public.flock_settings set write_outlook = true where user_id = 'f8888888-8888-8888-8888-888888888888';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fa000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select public.admin_update_user('f8888888-8888-8888-8888-888888888888', 'Piloto', 'user', true, '#5a5a5a', null, false);
reset role;
select is(
  pg_temp.target('f8888888-8888-8888-8888-888888888888'), '[]'::jsonb,
  'Al quitarle FLOCK, el agente borra sus citas de Outlook'
);

-- Permisos
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f9999999-9999-9999-9999-999999999999","role":"authenticated"}', true);
select throws_ok($$select * from public.flock_outlook_targets()$$, '42501', null, 'Un usuario no pide la lista del agente');
select throws_ok(
  $$select public.flock_outlook_save('f9999999-9999-9999-9999-999999999999', '[]', true)$$,
  '42501', null, 'Ni guarda lo que hizo el agente'
);
select throws_ok(
  $$update public.flock_plan_blocks set outlook_id = 'X'$$,
  '42501', null, 'Ni cambia la cita de un bloque'
);

-- Títulos al día con Jira (los que faltan y los que cambiaron)
select is(
  public.flock_fill_titles(jsonb_build_array(
    jsonb_build_object('task_key', 'OPS-1', 'task_title', '  Integración con año  '),
    jsonb_build_object('task_key', 'OPS-5', 'task_title', 'Título nuevo en Jira'))),
  2, 'Completa el que faltaba y actualiza el que cambió'
);
select results_eq(
  $$select task_key, task_title from public.flock_plan_blocks order by start_at$$,
  $$values ('OPS-1', 'Integración con año'), ('OPS-5', 'Título nuevo en Jira')$$,
  'Los bloques quedan con el título actual'
);
select is(
  public.flock_fill_titles(jsonb_build_array(
    jsonb_build_object('task_key', 'OPS-1', 'task_title', 'Integración con año'),
    jsonb_build_object('task_key', 'OPS-5', 'task_title', ''))),
  0, 'Si nada cambió (o Jira no trae título) no toca nada'
);
select throws_ok(
  $$select public.flock_fill_titles('{}')$$,
  'P0001', null, 'La lista debe ser un arreglo'
);
select set_config('request.jwt.claims', '{"sub":"f8888888-8888-8888-8888-888888888888","role":"authenticated"}', true);
select throws_ok(
  $$select public.flock_fill_titles('[]')$$,
  '42501', null, 'Sin FLOCK no completa títulos'
);
reset role;

select * from finish();
rollback;
