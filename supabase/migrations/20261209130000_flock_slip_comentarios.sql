-- =============================================================================
-- Ajuste de la fase 17: la nota del Slip también va como comentario de la tarea.
--
-- Jira muestra el comentario del registro de tiempo solo en "All" y "Work log".
-- Si el Slip tiene nota, la Edge Function publica además un comentario normal
-- (pestaña "Comments"); se edita al ajustar la nota y se borra al quitarla o
-- al borrar el Slip. Aquí se guarda su id.
-- =============================================================================

alter table public.flock_slips
  add column jira_comment_id text check (char_length(jira_comment_id) <= 50);

comment on column public.flock_slips.jira_comment_id is
  'Comentario de la tarea en Jira con la nota del Slip (null = sin nota o todavía no se publicó).';

-- Resultado de copiarlo a Jira: el registro de tiempo, el comentario y el error.
-- (Se vuelve a crear con un parámetro más; sin él, el comentario queda en null.)
drop function public.flock_slip_jira(uuid, bigint, text, text);

create function public.flock_slip_jira(
  p_user_id uuid,
  p_slip_id bigint,
  p_worklog_id text,
  p_error text,
  p_comment_id text default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.flock_slips
     set jira_worklog_id = left(p_worklog_id, 50),
         jira_comment_id = left(p_comment_id, 50),
         jira_error = left(p_error, 500)
   where id = p_slip_id and user_id = p_user_id;
$$;

revoke all on function public.flock_slip_jira(uuid, bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.flock_slip_jira(uuid, bigint, text, text, text) to service_role;
