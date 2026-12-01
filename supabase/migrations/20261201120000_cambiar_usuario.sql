-- El admin cambia el nombre de usuario (el que se usa para entrar).
-- La Edge Function admin-users llama a esta función con la sesión del admin
-- (queda en la auditoría) y después cambia el correo interno en Auth.

create function public.admin_set_username(p_user_id uuid, p_username text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text := lower(trim(coalesce(p_username, '')));
begin
  if not private.is_admin() then
    raise exception 'Solo el administrador puede cambiar nombres de usuario.' using errcode = '42501';
  end if;
  if v_username !~ '^[a-z0-9._-]{3,30}$' then
    raise exception 'El usuario debe tener de 3 a 30 caracteres: letras, números, punto, guion o guion bajo.'
      using errcode = 'P0001';
  end if;
  if exists (select 1 from public.profiles where username = v_username and id <> p_user_id) then
    raise exception 'Ese nombre de usuario ya existe.' using errcode = 'P0001';
  end if;

  update public.profiles set username = v_username where id = p_user_id;
  if not found then
    raise exception 'El usuario no existe.' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.admin_set_username(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_set_username(uuid, text) to authenticated;
