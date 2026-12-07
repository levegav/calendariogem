/**
 * FLOCK, fase 15: guardar y leer el plan del día. De cada bloque solo se guarda
 * la clave de la tarea, la hora, los minutos, el puntaje y si se cumplió.
 * Nada se escribe en Outlook ni en Jira.
 */
import { addDays, fromCostaRica, toCostaRica, todayKey, weekday, type DateKey } from '../../lib/dates'
import { supabase } from '../../lib/supabase'
import { listOutlookEvents } from '../calendar/outlook'
import type { CalendarEvent } from '../calendar/types'
import { DEFAULT_SETTINGS, planDay, planStart, type DayPlan, type FlockSettings, type PlannedBlock } from './planner'
import type { JiraTask } from './tasks'

export type BlockStatus = 'planeado' | 'cumplido' | 'no_cumplido'

export interface PlanBlock {
  id: number
  plan_date: string
  task_key: string
  start_at: string
  minutes: number
  score: number
  status: BlockStatus
}

const BLOCK_COLUMNS = 'id, plan_date, task_key, start_at, minutes, score, status'

/** Horario guardado, o el de por defecto si todavía no lo cambió. */
export async function getSettings(): Promise<FlockSettings> {
  const { data, error } = await supabase
    .from('flock_settings')
    .select('workdays, work_start, work_end, lunch_start, lunch_end, reserve_pct, block_minutes')
    .maybeSingle()
  if (error) throw error
  return data ?? DEFAULT_SETTINGS
}

export async function saveSettings(settings: FlockSettings, userId: string): Promise<void> {
  const { error } = await supabase
    .from('flock_settings')
    .upsert({ user_id: userId, ...settings, updated_at: new Date().toISOString() })
  if (error) throw error
}

/** ¿Hoy ya tiene plan? (null = todavía no). */
export async function getPlanDay(date: DateKey): Promise<{ created_at: string; recalculated_at: string | null } | null> {
  const { data, error } = await supabase
    .from('flock_plan_days')
    .select('created_at, recalculated_at')
    .eq('plan_date', date)
    .maybeSingle()
  if (error) throw error
  return data
}

/** Bloques propios entre dos días (el segundo no se incluye). */
export async function listPlanBlocks(from: DateKey, to: DateKey): Promise<PlanBlock[]> {
  const { data, error } = await supabase
    .from('flock_plan_blocks')
    .select(BLOCK_COLUMNS)
    .gte('plan_date', from)
    .lt('plan_date', to)
    .order('start_at')
  if (error) throw error
  return data as PlanBlock[]
}

/** Bloques propios marcados "no cumplido" (el último año), para contar las veces por tarea. */
export async function listMissedBlocks(): Promise<Pick<PlanBlock, 'id' | 'task_key' | 'start_at'>[]> {
  const { data, error } = await supabase
    .from('flock_plan_blocks')
    .select('id, task_key, start_at')
    .eq('status', 'no_cumplido')
    .order('start_at')
  if (error) throw error
  return data
}

export async function setBlockStatus(id: number, status: BlockStatus): Promise<void> {
  const { error } = await supabase.from('flock_plan_blocks').update({ status }).eq('id', id)
  if (error) throw error
}

/** Reuniones de Outlook propias de un día (las que restan tiempo al plan). */
export function listDayMeetings(userId: string, date: DateKey): Promise<CalendarEvent[]> {
  return listOutlookEvents([userId], fromCostaRica(date), fromCostaRica(addDays(date, 1)))
}

async function savePlan(date: DateKey, blocks: PlannedBlock[], replaceFrom: number | null): Promise<boolean> {
  const { data, error } = await supabase.rpc('flock_save_plan', {
    p_date: date,
    p_blocks: blocks.map((b) => ({
      task_key: b.taskKey,
      start_at: fromCostaRica(date, b.start),
      minutes: b.minutes,
      score: b.score,
    })),
    ...(replaceFrom === null ? {} : { p_replace_from: fromCostaRica(date, replaceFrom) }),
  })
  if (error) throw error
  return data === true
}

/**
 * Si hoy es día laboral y todavía no tiene plan, lo calcula y lo guarda
 * (congelado). Devuelve true si lo creó. Si otra pestaña se adelantó, no hace nada.
 */
export async function ensureTodayPlan(tasks: JiraTask[], userId: string, now = new Date()): Promise<boolean> {
  const today = todayKey(now)
  if (await getPlanDay(today)) return false
  const settings = await getSettings()
  if (!settings.workdays.includes(weekday(today))) return false
  const meetings = await listDayMeetings(userId, today)
  const plan = planDay({
    date: today,
    tasks,
    meetings,
    settings,
    from: planStart(toCostaRica(now).minutes, settings),
  })
  return savePlan(today, plan.blocks, null)
}

/**
 * "Recalcular": vuelve a armar el resto del día. Se quedan el bloque en curso,
 * lo que empieza en la próxima hora y lo ya marcado; lo demás se reemplaza.
 */
export async function recalculateToday(tasks: JiraTask[], userId: string, now = new Date()): Promise<DayPlan> {
  const today = todayKey(now)
  const [settings, meetings, existing] = await Promise.all([
    getSettings(),
    listDayMeetings(userId, today),
    listPlanBlocks(today, addDays(today, 1)),
  ])
  const from = planStart(toCostaRica(now).minutes, settings, true)
  const cutoff = Date.parse(fromCostaRica(today, from))
  const kept = existing
    .filter((b) => Date.parse(b.start_at) < cutoff || b.status !== 'planeado')
    .map((b) => ({
      taskKey: b.task_key,
      start: toCostaRica(b.start_at).minutes,
      minutes: b.minutes,
      counts: b.status !== 'no_cumplido',
    }))
  const plan = planDay({ date: today, tasks, meetings, settings, from, kept })
  await savePlan(today, plan.blocks, from)
  return plan
}
