-- =============================================================================
-- Fase 18: FLOCK, avisos diarios en la campana.
--
-- * Cada persona con FLOCK elige en su Horario la hora del aviso de inicio
--   (9:00 por defecto) y la del aviso de cierre (18:00 por defecto), o los
--   apaga (null).
-- * Solo en sus días de trabajo. Llegan aunque no haya nada pendiente.
-- * El aviso solo lleva números (bloques, minutos, cumplidos); nada de Jira.
-- * pg_cron revisa cada minuto. Un aviso se manda una sola vez por día y, si no
--   salió dentro de los 10 minutos siguientes a su hora, ya no se manda tarde.
-- =============================================================================

alter table public.flock_settings
  add column notify_start smallint default 540 check (notify_start between 0 and 1439),
  add column notify_end smallint default 1080 check (notify_end between 0 and 1439);

comment on column public.flock_settings.notify_start is
  'Hora del aviso de inicio del día (minutos desde la medianoche, Costa Rica); null = sin aviso.';
comment on column public.flock_settings.notify_end is
  'Hora del aviso de cierre del día (minutos desde la medianoche, Costa Rica); null = sin aviso.';

-- -----------------------------------------------------------------------------
-- Nuevo tipo de notificación: "flock".
-- -----------------------------------------------------------------------------
alter table public.notifications drop constraint notifications_kind;
alter table public.notifications add constraint notifications_kind
  check (kind in ('etiquetado', 'quitado', 'salida', 'modificado', 'aviso', 'general', 'outlook', 'flock'));

comment on column public.notifications.data is
  'start_at y all_day del recordatorio; "modificado": changes y before; "aviso": minutes_before (y outlook = true '
  'si es de una reunión de Outlook); "general": accion (publicado, modificado, retirado, eliminado) y, si se '
  'modificó, changes y before; "outlook": accion (nueva, modificada), organizer y, si se modificó, changes y before; '
  '"flock": momento (inicio, cierre), fecha, con_plan, bloques, minutos, cumplidos, no_cumplidos, sin_marcar.';

-- Para no repetir el aviso del día.
create index notifications_flock_idx on public.notifications (user_id, created_at) where kind = 'flock';

-- -----------------------------------------------------------------------------
-- Mandar los avisos que tocan. p_now solo para las pruebas.
-- -----------------------------------------------------------------------------
create function private.fire_flock_daily_notices(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_local timestamp := p_now at time zone 'America/Costa_Rica';
  v_today date := v_local::date;
  v_minute int := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int;
  v_weekday smallint := (extract(isodow from v_local)::int - 1)::smallint; -- 0 = lunes
  v_day_start timestamptz := v_today::timestamp at time zone 'America/Costa_Rica';
  v_count int;
begin
  -- Una sola ejecución a la vez (por si una se atrasa).
  if not pg_try_advisory_xact_lock(hashtext('flock-avisos-diarios')) then
    return 0;
  end if;

  with people as (
    select p.id as user_id,
           coalesce(s.workdays, '{0,1,2,3,4}'::smallint[]) as workdays,
           case when s.user_id is null then 540 else s.notify_start end as notify_start,
           case when s.user_id is null then 1080 else s.notify_end end as notify_end
      from public.profiles p
      left join public.flock_settings s on s.user_id = p.id
     where p.active and p.flock_access
  ),
  due as (
    select pe.user_id, m.momento
      from people pe
     cross join lateral (
       values ('inicio', pe.notify_start), ('cierre', pe.notify_end)
     ) as m(momento, at_minute)
     where v_weekday = any (pe.workdays)
       and m.at_minute is not null
       and v_minute >= m.at_minute
       and v_minute < m.at_minute + 10
       and not exists (
         select 1 from public.notifications n
          where n.user_id = pe.user_id and n.kind = 'flock'
            and n.created_at >= v_day_start - interval '1 hour'
            and n.data ->> 'fecha' = v_today::text
            and n.data ->> 'momento' = m.momento
       )
  ),
  summary as (
    select d.user_id, d.momento,
           coalesce(pd.complete, false) as con_plan,
           count(b.id)::int as bloques,
           coalesce(sum(b.minutes), 0)::int as minutos,
           count(b.id) filter (where b.status = 'cumplido')::int as cumplidos,
           count(b.id) filter (where b.status = 'no_cumplido')::int as no_cumplidos,
           count(b.id) filter (where b.status = 'planeado')::int as sin_marcar
      from due d
      left join public.flock_plan_days pd on pd.user_id = d.user_id and pd.plan_date = v_today
      left join public.flock_plan_blocks b on b.user_id = d.user_id and b.plan_date = v_today
     group by d.user_id, d.momento, pd.complete
  )
  insert into public.notifications (user_id, kind, reminder_id, actor_id, reminder_title, data, created_at)
  select su.user_id, 'flock', null, null, 'FLOCK',
         jsonb_build_object('momento', su.momento, 'fecha', v_today, 'con_plan', su.con_plan,
                            'bloques', su.bloques, 'minutos', su.minutos, 'cumplidos', su.cumplidos,
                            'no_cumplidos', su.no_cumplidos, 'sin_marcar', su.sin_marcar),
         p_now
    from summary su;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.fire_flock_daily_notices(timestamptz) from public, anon, authenticated;

select cron.schedule('flock-avisos-diarios', '* * * * *', $$select private.fire_flock_daily_notices()$$);
