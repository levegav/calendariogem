-- =============================================================================
-- Ajuste de la fase 16: el título de los bloques sigue al de Jira.
--
-- Antes solo se completaban los títulos que faltaban. Ahora, cada vez que la
-- app trae las tareas de Jira, también se actualizan los que cambiaron (de hoy
-- en adelante). El agente ve el asunto nuevo y renombra la cita en Outlook.
-- Devuelve cuántos bloques cambiaron (0 si todo estaba al día).
-- =============================================================================

create or replace function public.flock_fill_titles(p_titles jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if not private.has_flock_access() then
    raise exception 'No tiene acceso a FLOCK.' using errcode = '42501';
  end if;
  if p_titles is null or jsonb_typeof(p_titles) <> 'array' or jsonb_array_length(p_titles) > 300 then
    raise exception 'La lista de títulos no es válida.' using errcode = 'P0001';
  end if;

  update public.flock_plan_blocks b
     set task_title = left(btrim(t.task_title), 255)
    from jsonb_to_recordset(p_titles) as t(task_key text, task_title text)
   where b.user_id = (select auth.uid())
     and b.task_key = t.task_key
     and b.plan_date >= (now() at time zone 'America/Costa_Rica')::date
     and nullif(btrim(t.task_title), '') is not null
     and b.task_title is distinct from left(btrim(t.task_title), 255);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function public.flock_fill_titles(jsonb) is
  'Pone en los bloques propios de hoy en adelante el título actual de la tarea en Jira (los que faltan o cambiaron).';
