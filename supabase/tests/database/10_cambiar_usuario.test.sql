-- Pruebas: el admin cambia el nombre de usuario.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (id, email, aud, role) values
  ('a1111111-1111-1111-1111-111111111111', 'cu.admin@calendariogem.local', 'authenticated', 'authenticated'),
  ('a2222222-2222-2222-2222-222222222222', 'cu.user@calendariogem.local', 'authenticated', 'authenticated'),
  ('a3333333-3333-3333-3333-333333333333', 'cu.otro@calendariogem.local', 'authenticated', 'authenticated');
update public.profiles set active = true, role = 'admin' where id = 'a1111111-1111-1111-1111-111111111111';
update public.profiles set active = true where id in ('a2222222-2222-2222-2222-222222222222', 'a3333333-3333-3333-3333-333333333333');

-- Un usuario estándar no puede.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a2222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select throws_ok(
  $$select public.admin_set_username('a3333333-3333-3333-3333-333333333333', 'cu.nuevo')$$,
  '42501', null, 'Un usuario estándar no cambia nombres de usuario'
);
reset role;

-- El admin sí.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a1111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select lives_ok(
  $$select public.admin_set_username('a2222222-2222-2222-2222-222222222222', '  CU.Renombrado ')$$,
  'El admin cambia el nombre de usuario'
);
select is(
  (select username from public.profiles where id = 'a2222222-2222-2222-2222-222222222222'),
  'cu.renombrado', 'Se guarda en minúsculas y sin espacios'
);
select throws_ok(
  $$select public.admin_set_username('a3333333-3333-3333-3333-333333333333', 'cu.renombrado')$$,
  'P0001', 'Ese nombre de usuario ya existe.', 'No se repite un nombre de usuario'
);
select throws_ok(
  $$select public.admin_set_username('a3333333-3333-3333-3333-333333333333', 'no vale!')$$,
  'P0001', null, 'Se valida el formato'
);
select throws_ok(
  $$select public.admin_set_username('a9999999-9999-9999-9999-999999999999', 'cu.fantasma')$$,
  'P0001', 'El usuario no existe.', 'Usuario inexistente'
);
reset role;

select is(
  (select count(*)::int from public.audit_log
    where entity = 'profiles' and entity_id = 'a2222222-2222-2222-2222-222222222222'
      and actor_id = 'a1111111-1111-1111-1111-111111111111' and details ? 'username'),
  1, 'El cambio queda en la auditoría con el admin como autor'
);

select * from finish();
rollback;
