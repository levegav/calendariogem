-- Pruebas de FLOCK (fase 14): quién usa FLOCK, cómo se guarda el token de Jira
-- (cifrado y de solo escritura) y qué puede hacer la Edge Function (service_role).
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

insert into auth.users (id, email, aud, role) values
  ('f1111111-1111-1111-1111-111111111111', 'fl.admin@calendariogem.local', 'authenticated', 'authenticated'),
  ('f2222222-2222-2222-2222-222222222222', 'fl.piloto@calendariogem.local', 'authenticated', 'authenticated'),
  ('f3333333-3333-3333-3333-333333333333', 'fl.otro@calendariogem.local', 'authenticated', 'authenticated');
update public.profiles set active = true, must_change_password = false
  where id in ('f1111111-1111-1111-1111-111111111111', 'f2222222-2222-2222-2222-222222222222',
               'f3333333-3333-3333-3333-333333333333');
update public.profiles set role = 'admin' where id = 'f1111111-1111-1111-1111-111111111111';

-- Ayudas (corren como postgres) para mirar lo que la app no puede ver.
create function pg_temp.secret_of(p_user uuid) returns text language sql security definer as $$
  select s.decrypted_secret from private.flock_jira j join vault.decrypted_secrets s on s.id = j.secret_id
   where j.user_id = p_user;
$$;
create function pg_temp.flock_secrets() returns int language sql security definer as $$
  select count(*)::int from vault.secrets where name like 'flock_jira_%';
$$;
create function pg_temp.connections() returns int language sql security definer as $$
  select count(*)::int from private.flock_jira;
$$;
grant execute on function pg_temp.secret_of(uuid), pg_temp.flock_secrets(), pg_temp.connections()
  to authenticated, service_role;

delete from private.flock_jira;

-- ---------------------------------------------------------------------------
-- Quién usa FLOCK: lo asigna solo el admin
-- ---------------------------------------------------------------------------
select is((select flock_access from public.profiles where id = 'f2222222-2222-2222-2222-222222222222'),
  false, 'Por defecto nadie usa FLOCK');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f2222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select throws_ok(
  $$select public.flock_save_jira('gem', 'piloto@gem.com', 'ATATT3xFfGF0aaaaaaaaaaaaaaaaaaaa')$$,
  '42501', 'No tiene acceso a FLOCK.', 'Sin FLOCK no se puede guardar una conexión'
);
select throws_ok(
  $$update public.profiles set flock_access = true where id = 'f2222222-2222-2222-2222-222222222222'$$,
  '42501', null, 'Un usuario no se da FLOCK a sí mismo'
);
select throws_ok(
  $$select public.admin_update_user('f2222222-2222-2222-2222-222222222222', 'Piloto', 'user', true, '#123456', null, true)$$,
  '42501', null, 'Un usuario estándar no asigna FLOCK'
);
select is((select count(*)::int from public.flock_jira_status()), 0, 'Sin FLOCK el estado viene vacío');

select set_config('request.jwt.claims', '{"sub":"f1111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select lives_ok(
  $$select public.admin_update_user('f2222222-2222-2222-2222-222222222222', 'Piloto', 'user', true, '#123456', null, true)$$,
  'El admin asigna FLOCK'
);
select lives_ok(
  $$select public.admin_update_user('f3333333-3333-3333-3333-333333333333', 'Otro', 'user', true, '#654321', null, true)$$,
  'El admin asigna FLOCK a otra persona'
);
select is((select general_access from public.profiles where id = 'f2222222-2222-2222-2222-222222222222'),
  false, 'p_general_access null no cambia el calendario general');
reset role;

-- ---------------------------------------------------------------------------
-- Guardar la conexión
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f2222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select throws_ok(
  $$select public.flock_save_jira('https://evil.example.com', 'piloto@gem.com', 'ATATT3xFfGF0aaaaaaaaaaaaaaaaaaaa')$$,
  'P0001', null, 'Solo se aceptan sitios *.atlassian.net'
);
select throws_ok(
  $$select public.flock_save_jira('gem', 'no-es-correo', 'ATATT3xFfGF0aaaaaaaaaaaaaaaaaaaa')$$,
  'P0001', 'El correo de Atlassian no es válido.', 'Se valida el correo'
);
select throws_ok(
  $$select public.flock_save_jira('gem', 'piloto@gem.com', 'corto')$$,
  'P0001', null, 'Se valida el token'
);
select lives_ok(
  $$select public.flock_save_jira('  HTTPS://Gem.atlassian.net/jira/your-work ', ' Piloto@GEM.com ', ' ATATT3xFfGF0primero000000000000 ')$$,
  'El piloto guarda su conexión'
);
select results_eq(
  $$select site, email, status, account_name from public.flock_jira_status()$$,
  $$values ('https://gem.atlassian.net', 'piloto@gem.com', 'pendiente', null::text)$$,
  'Sitio y correo normalizados, pendiente de probar'
);
select is(
  (select count(*)::int from information_schema.routines r
     join information_schema.parameters p on p.specific_name = r.specific_name
    where r.routine_schema = 'public' and r.routine_name = 'flock_jira_status' and p.parameter_name = 'token'),
  0, 'El estado nunca devuelve el token'
);
select is(pg_temp.secret_of('f2222222-2222-2222-2222-222222222222'), 'ATATT3xFfGF0primero000000000000',
  'El token queda cifrado en Vault');

select lives_ok(
  $$select public.flock_save_jira('gem', 'piloto@gem.com', 'ATATT3xFfGF0segundo000000000000')$$,
  'Se puede reemplazar el token'
);
select is(pg_temp.secret_of('f2222222-2222-2222-2222-222222222222'), 'ATATT3xFfGF0segundo000000000000',
  'Queda el token nuevo');
select is(pg_temp.flock_secrets(), 1, 'Reemplazar no deja tokens viejos en Vault');

-- La app no puede leer el token ni la tabla privada.
select throws_ok($$select * from private.flock_jira$$, '42501', null, 'La tabla privada no se lee desde la app');
select throws_ok($$select * from vault.decrypted_secrets$$, '42501', null, 'Vault no se lee desde la app');
select throws_ok(
  $$select * from public.flock_jira_credentials('f2222222-2222-2222-2222-222222222222')$$,
  '42501', null, 'La app no puede pedir el token'
);

-- Otra persona con FLOCK no ve la conexión del piloto.
select set_config('request.jwt.claims', '{"sub":"f3333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
select is((select count(*)::int from public.flock_jira_status()), 0, 'Cada quien ve solo su conexión');
reset role;

-- ---------------------------------------------------------------------------
-- Edge Function (service_role)
-- ---------------------------------------------------------------------------
set local role service_role;
select results_eq(
  $$select site, email, token from public.flock_jira_credentials('f2222222-2222-2222-2222-222222222222')$$,
  $$values ('https://gem.atlassian.net', 'piloto@gem.com', 'ATATT3xFfGF0segundo000000000000')$$,
  'La función obtiene el token para consultar Jira'
);
select is(public.flock_user_has_access('f2222222-2222-2222-2222-222222222222'), true, 'La función sabe quién tiene FLOCK');
select is(public.flock_user_has_access('f1111111-1111-1111-1111-111111111111'), false, 'y quién no');
select public.flock_jira_report('f2222222-2222-2222-2222-222222222222', 'ok', null, 'Piloto GEM');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f2222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select results_eq(
  $$select status, account_name from public.flock_jira_status()$$,
  $$values ('ok', 'Piloto GEM')$$,
  'El usuario ve el resultado de la última consulta'
);
reset role;

-- Usuario desactivado: la función ya no obtiene su token.
update public.profiles set active = false where id = 'f2222222-2222-2222-2222-222222222222';
set local role service_role;
select is((select count(*)::int from public.flock_jira_credentials('f2222222-2222-2222-2222-222222222222')), 0,
  'Un usuario desactivado no consulta Jira');
reset role;
update public.profiles set active = true where id = 'f2222222-2222-2222-2222-222222222222';

-- ---------------------------------------------------------------------------
-- Quitar la conexión
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f3333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
select public.flock_save_jira('gem', 'otro@gem.com', 'ATATT3xFfGF0delotro0000000000000');
select public.flock_delete_jira();
reset role;
select is(pg_temp.connections(), 1, 'El usuario quita su propia conexión');

-- Al quitarle FLOCK, se borra su conexión y su token.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select public.admin_update_user('f2222222-2222-2222-2222-222222222222', 'Piloto', 'user', true, '#123456', null, false);
reset role;
select is(pg_temp.connections(), 0, 'Quitar FLOCK borra la conexión');
select is(pg_temp.flock_secrets(), 0, 'Y su token en Vault');

select * from finish();
rollback;
