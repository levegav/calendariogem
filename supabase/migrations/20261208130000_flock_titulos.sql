-- =============================================================================
-- Ajuste de la fase 16: completar los títulos que faltan.
--
-- Los bloques armados antes de la fase 16 no tienen título (solo la clave), y
-- su cita en Outlook decía solo "FLOCK · IP-4". Al abrir la app con las tareas
-- de Jira a mano, se completa el título de los bloques propios de hoy en
-- adelante que no lo tienen. El agente ve el asunto nuevo y renombra la cita.
-- =============================================================================

-- p_titles: [{ "task_key": "IP-4", "task_title": "Integración …" }] (hasta 300)
create function public.flock_fill_titles(p_titles jsonb)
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
     and b.task_title is null
     and b.task_key = t.task_key
     and b.plan_date >= (now() at time zone 'America/Costa_Rica')::date
     and nullif(btrim(t.task_title), '') is not null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.flock_fill_titles(jsonb) from public, anon;
grant execute on function public.flock_fill_titles(jsonb) to authenticated;
