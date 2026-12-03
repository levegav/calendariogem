-- =============================================================================
-- Fase 14: FLOCK, tareas de Jira (solo lectura).
--
-- * El admin marca qué usuarios usan FLOCK (profiles.flock_access). Solo ellos
--   ven el menú "Tareas".
-- * Cada usuario con FLOCK guarda SU sitio de Jira Cloud, su correo de
--   Atlassian y su API token. El token se guarda cifrado en Supabase Vault y es
--   de solo escritura: nadie lo vuelve a leer desde la app (ni el admin). Solo
--   la Edge Function `flock-jira` (service_role) lo usa para consultar Jira.
-- * El contenido de las tareas NO se guarda: se consulta en vivo cada vez.
--   Aquí solo queda el estado de la conexión (ok, token inválido, etc.).
-- * Si el admin le quita FLOCK a alguien, se borra su conexión y su token.
-- =============================================================================

alter table public.profiles
  add column flock_access boolean not null default false;

comment on column public.profiles.flock_access is
  'Usa FLOCK (tareas de Jira): ve el menú "Tareas" y guarda su conexión con Jira. Lo asigna el admin.';

create function private.has_flock_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.flock_access from public.profiles p where p.id = (select auth.uid()) and p.active),
    false
  );
$$;

revoke all on function private.has_flock_access() from public, anon;
grant execute on function private.has_flock_access() to authenticated;

-- -----------------------------------------------------------------------------
-- Conexión con Jira de cada usuario (esquema privado: la API no la expone).
-- -----------------------------------------------------------------------------
create table private.flock_jira (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  site text not null check (site ~ '^https://[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net$'),
  email text not null check (email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' and char_length(email) <= 254),
  secret_id uuid not null,
  status text not null default 'pendiente'
    check (status in ('pendiente', 'ok', 'token_invalido', 'sin_permiso', 'no_encontrado', 'error')),
  status_detail text,
  account_name text,
  checked_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table private.flock_jira enable row level security;

comment on table private.flock_jira is
  'Conexión con Jira Cloud de cada usuario de FLOCK. El token vive cifrado en vault.secrets (secret_id).';

-- Al borrar la conexión (o el perfil) se borra también el token cifrado.
create function private.flock_jira_drop_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end;
$$;

revoke all on function private.flock_jira_drop_secret() from public, anon, authenticated;

create trigger drop_secret after delete on private.flock_jira
  for each row execute function private.flock_jira_drop_secret();

-- -----------------------------------------------------------------------------
-- Usuario con FLOCK: guardar, consultar el estado y quitar su conexión.
-- -----------------------------------------------------------------------------

-- Acepta "empresa", "empresa.atlassian.net" o "https://empresa.atlassian.net/...".
create function private.normalize_jira_site(p_site text)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'https://' || regexp_replace(
    regexp_replace(
      regexp_replace(lower(btrim(coalesce(p_site, ''))), '^https?://', ''),
      '/.*$', ''),
    '^([a-z0-9-]+)$', '\1.atlassian.net');
$$;

create function public.flock_save_jira(p_site text, p_email text, p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_site text := private.normalize_jira_site(p_site);
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_token text := btrim(coalesce(p_token, ''));
  v_secret uuid;
begin
  if not private.has_flock_access() then
    raise exception 'No tiene acceso a FLOCK.' using errcode = '42501';
  end if;
  if v_site !~ '^https://[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net$' then
    raise exception 'El sitio de Jira no es válido. Debe ser como https://empresa.atlassian.net.' using errcode = 'P0001';
  end if;
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or char_length(v_email) > 254 then
    raise exception 'El correo de Atlassian no es válido.' using errcode = 'P0001';
  end if;
  if char_length(v_token) not between 20 and 2000 or v_token ~ '\s' then
    raise exception 'El token de Jira no es válido. Cópielo completo, sin espacios.' using errcode = 'P0001';
  end if;

  select secret_id into v_secret from private.flock_jira where user_id = v_user for update;

  if found then
    perform vault.update_secret(v_secret, v_token);
    update private.flock_jira
       set site = v_site, email = v_email, status = 'pendiente', status_detail = null,
           account_name = null, checked_at = null, updated_at = now()
     where user_id = v_user;
  else
    -- Si quedó un secreto huérfano con el mismo nombre, se reemplaza.
    delete from vault.secrets where name = 'flock_jira_' || v_user;
    v_secret := vault.create_secret(v_token, 'flock_jira_' || v_user, 'Token de Jira de FLOCK');
    insert into private.flock_jira (user_id, site, email, secret_id)
    values (v_user, v_site, v_email, v_secret);
  end if;
end;
$$;

revoke all on function public.flock_save_jira(text, text, text) from public, anon, authenticated;
grant execute on function public.flock_save_jira(text, text, text) to authenticated;

create function public.flock_delete_jira()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_flock_access() then
    raise exception 'No tiene acceso a FLOCK.' using errcode = '42501';
  end if;
  delete from private.flock_jira where user_id = (select auth.uid());
end;
$$;

revoke all on function public.flock_delete_jira() from public, anon, authenticated;
grant execute on function public.flock_delete_jira() to authenticated;

-- Estado de la propia conexión (nunca el token). Sin acceso o sin conexión: vacío.
create function public.flock_jira_status()
returns table (
  site text,
  email text,
  status text,
  status_detail text,
  account_name text,
  checked_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select j.site, j.email, j.status, j.status_detail, j.account_name, j.checked_at, j.updated_at
    from private.flock_jira j
   where j.user_id = (select auth.uid())
     and private.has_flock_access();
$$;

revoke all on function public.flock_jira_status() from public, anon, authenticated;
grant execute on function public.flock_jira_status() to authenticated;

-- -----------------------------------------------------------------------------
-- Edge Function flock-jira (service_role): leer el token y guardar el resultado.
-- -----------------------------------------------------------------------------
create function public.flock_jira_credentials(p_user_id uuid)
returns table (site text, email text, token text)
language sql
stable
security definer
set search_path = ''
as $$
  select j.site, j.email, s.decrypted_secret
    from private.flock_jira j
    join public.profiles p on p.id = j.user_id
    join vault.decrypted_secrets s on s.id = j.secret_id
   where j.user_id = p_user_id
     and p.active
     and p.flock_access;
$$;

revoke all on function public.flock_jira_credentials(uuid) from public, anon, authenticated;
grant execute on function public.flock_jira_credentials(uuid) to service_role;

-- ¿El usuario está activo y tiene FLOCK? (para distinguir "sin acceso" de "sin conexión").
create function public.flock_user_has_access(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles p where p.id = p_user_id and p.active and p.flock_access);
$$;

revoke all on function public.flock_user_has_access(uuid) from public, anon, authenticated;
grant execute on function public.flock_user_has_access(uuid) to service_role;

create function public.flock_jira_report(p_user_id uuid, p_status text, p_detail text, p_account_name text)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.flock_jira
     set status = p_status,
         status_detail = left(p_detail, 500),
         account_name = coalesce(left(p_account_name, 200), account_name),
         checked_at = now()
   where user_id = p_user_id;
$$;

revoke all on function public.flock_jira_report(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.flock_jira_report(uuid, text, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- admin_update_user: nuevo parámetro p_flock_access (null = no cambiarlo).
-- Al quitar el acceso se borra la conexión con Jira (y su token).
-- -----------------------------------------------------------------------------
drop function public.admin_update_user(uuid, text, public.user_role, boolean, text, boolean);

create function public.admin_update_user(
  p_user_id uuid,
  p_full_name text,
  p_role public.user_role,
  p_active boolean,
  p_color text,
  p_general_access boolean default null,
  p_flock_access boolean default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_full_name text := btrim(coalesce(p_full_name, ''));
  v_color text := lower(btrim(coalesce(p_color, '')));
  v_current public.profiles;
begin
  if not private.is_admin() then
    raise exception 'Solo el administrador puede modificar usuarios.' using errcode = '42501';
  end if;

  select * into v_current from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'El usuario no existe.' using errcode = 'P0001';
  end if;

  if char_length(v_full_name) not between 1 and 100 then
    raise exception 'El nombre completo debe tener entre 1 y 100 caracteres.' using errcode = 'P0001';
  end if;

  if p_role is null or p_active is null then
    raise exception 'Debe indicar el rol y el estado.' using errcode = 'P0001';
  end if;

  if v_color !~ '^#[0-9a-f]{6}$' then
    raise exception 'El color no es válido. Use el formato #RRGGBB.' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.profiles where color = v_color and id <> p_user_id) then
    raise exception 'Ese color ya lo usa otro usuario. Elija uno distinto.' using errcode = 'P0001';
  end if;

  if p_user_id = v_actor and (p_role <> v_current.role or p_active <> v_current.active) then
    raise exception 'No puede cambiar su propio rol ni desactivar su propia cuenta.' using errcode = 'P0001';
  end if;

  update public.profiles
     set full_name = v_full_name,
         role = p_role,
         active = p_active,
         color = v_color,
         general_access = coalesce(p_general_access, general_access),
         flock_access = coalesce(p_flock_access, flock_access)
   where id = p_user_id;

  if p_flock_access is false then
    delete from private.flock_jira where user_id = p_user_id;
  end if;
end;
$$;

revoke all on function public.admin_update_user(uuid, text, public.user_role, boolean, text, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.admin_update_user(uuid, text, public.user_role, boolean, text, boolean, boolean)
  to authenticated;
