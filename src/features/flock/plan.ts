/**
 * FLOCK, fases 15 y 16: guardar y leer el plan del día. De cada bloque se guarda
 * la clave y el título de la tarea, la hora, los minutos, el puntaje y si se
 * cumplió. Nada se escribe en Jira. En Outlook, si la persona lo activa, el
 * agente de la VM escribe los bloques (lo decide la base de datos, no la app).
 */
import { addDays, formatTime, fromCostaRica, toCostaRica, todayKey, weekday, type DateKey } from '../../lib/dates'
import { supabase } from '../../lib/supabase'
import { listCalendarReminders } from '../calendar/api'
import { listOutlookEvents } from '../calendar/outlook'
import type { CalendarEvent } from '../calendar/types'
import {
  CARRY_WORKDAYS,
  DEFAULT_SETTINGS,
  planDay,
  planLater,
  planStart,
  type DayPlan,
  type FlockSettings,
  type KeptBlock,
  type LaterBlock,
  type PlannedBlock,
} from './planner'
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
  /** Título de la tarea al planearla (para cuando Jira no responde y para Outlook). */
  task_title?: string | null
  /** La cita en Outlook (si "Escribir en Outlook" está encendido y el agente ya la creó). */
  outlook_id?: string | null
}

const BLOCK_COLUMNS = 'id, plan_date, task_key, task_title, start_at, minutes, score, status, outlook_id'

/** Horario guardado, o el de por defecto si todavía no lo cambió. */
export async function getSettings(): Promise<FlockSettings> {
  const { data, error } = await supabase
    .from('flock_settings')
    .select('workdays, work_start, work_end, lunch_start, lunch_end, reserve_pct, block_minutes, write_outlook, notify_start, notify_end')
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

export interface PlanDayInfo {
  created_at: string
  recalculated_at: string | null
  /** false = solo tiene bloques que Recalcular pasó desde otro día; el resto falta. */
  complete: boolean
}

/** ¿Ese día ya tiene plan? (null = todavía no). */
export async function getPlanDay(date: DateKey): Promise<PlanDayInfo | null> {
  const { data, error } = await supabase
    .from('flock_plan_days')
    .select('created_at, recalculated_at, complete')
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

/**
 * Lo que resta tiempo al plan entre dos días (el segundo no se incluye): sus
 * reuniones de Outlook y los recordatorios del Calendario GEM que creó o en los
 * que está etiquetada (no los del calendario general en los que no participa).
 */
export async function listBusyEvents(userId: string, from: DateKey, to: DateKey): Promise<CalendarEvent[]> {
  const [meetings, reminders] = await Promise.all([
    listOutlookEvents([userId], fromCostaRica(from), fromCostaRica(to)),
    listCalendarReminders([userId], fromCostaRica(from), fromCostaRica(to)),
  ])
  const own = reminders.filter((r) => r.owner.id === userId || r.participants.some((p) => p.id === userId))
  return [...meetings, ...own]
}

/** Reuniones y recordatorios de un día (los que restan tiempo al plan). */
export function listDayMeetings(userId: string, date: DateKey): Promise<CalendarEvent[]> {
  return listBusyEvents(userId, date, addDays(date, 1))
}

async function savePlan(
  date: DateKey,
  blocks: (PlannedBlock | LaterBlock)[],
  tasks: JiraTask[],
  replaceFrom: number | null,
  dropKeys: string[] = [],
): Promise<boolean> {
  const titles = new Map(tasks.map((t) => [t.key, t.summary]))
  const { data, error } = await supabase.rpc('flock_save_plan', {
    p_date: date,
    p_blocks: blocks.map((b) => ({
      task_key: b.taskKey,
      task_title: titles.get(b.taskKey) ?? null,
      start_at: fromCostaRica('date' in b ? b.date : date, b.start),
      minutes: b.minutes,
      score: b.score,
    })),
    ...(replaceFrom === null ? {} : { p_replace_from: fromCostaRica(date, replaceFrom) }),
    ...(dropKeys.length > 0 ? { p_drop_keys: dropKeys } : {}),
  })
  if (error) throw error
  return data === true
}

/**
 * Pone en los bloques propios (de hoy en adelante) el título actual de cada
 * tarea en Jira: los que faltan y los que cambiaron. El agente renombra su cita en Outlook.
 */
export async function syncTitles(tasks: JiraTask[]): Promise<void> {
  if (tasks.length === 0) return
  const { error } = await supabase.rpc('flock_fill_titles', {
    p_titles: tasks.slice(0, 300).map((t) => ({ task_key: t.key, task_title: t.summary })),
  })
  if (error) throw error
}

const toKept = (b: PlanBlock): KeptBlock => ({
  taskKey: b.task_key,
  start: toCostaRica(b.start_at).minutes,
  minutes: b.minutes,
  counts: b.status !== 'no_cumplido',
})

/**
 * Si hoy es día laboral y todavía no tiene plan, lo calcula y lo guarda
 * (congelado). Si solo tenía bloques que Recalcular pasó de otro día, los
 * respeta (salvo los de tareas que ya no están abiertas) y arma el resto.
 * Devuelve true si lo guardó. Si otra pestaña se adelantó, no hace nada.
 */
export async function ensureTodayPlan(tasks: JiraTask[], userId: string, now = new Date()): Promise<boolean> {
  const today = todayKey(now)
  const [day] = await Promise.all([getPlanDay(today), syncTitles(tasks)])
  if (day?.complete) return false
  const settings = await getSettings()
  if (!settings.workdays.includes(weekday(today))) return false
  const [meetings, existing] = await Promise.all([
    listDayMeetings(userId, today),
    day ? listPlanBlocks(today, addDays(today, 1)) : Promise.resolve([]),
  ])
  const open = new Set(tasks.map((t) => t.key))
  const closed = existing.filter((b) => b.status === 'planeado' && !open.has(b.task_key))
  const kept = existing.filter((b) => !closed.includes(b)).map(toKept)
  const plan = planDay({
    date: today,
    tasks,
    meetings,
    settings,
    from: planStart(toCostaRica(now).minutes, settings),
    kept,
  })
  return savePlan(today, plan.blocks, tasks, null, [...new Set(closed.map((b) => b.task_key))])
}

export interface RecalculateResult {
  plan: DayPlan
  /** Tareas que ya no cabían hoy y quedaron en otro día. */
  moved: { task: JiraTask; date: DateKey; start: number }[]
  /** Tareas que no cabían hoy ni en los próximos días laborales. */
  unplaced: JiraTask[]
}

/**
 * "Recalcular": vuelve a armar el resto del día. Se quedan el bloque en curso,
 * lo que empieza en la próxima hora y lo ya marcado; lo demás se reemplaza.
 * Las tareas del plan que ya no caben hoy pasan al próximo día laboral con
 * espacio (hasta 5); lo que ya había pasado a otros días se vuelve a calcular.
 */
export async function recalculateToday(tasks: JiraTask[], userId: string, now = new Date()): Promise<RecalculateResult> {
  const today = todayKey(now)
  const until = addDays(today, 15)
  const [settings, meetings, existing] = await Promise.all([
    getSettings(),
    listBusyEvents(userId, today, until),
    listPlanBlocks(today, until),
  ])
  const from = planStart(toCostaRica(now).minutes, settings, true)
  const cutoff = Date.parse(fromCostaRica(today, from))
  const todays = existing.filter((b) => b.plan_date === today)
  const later = existing.filter((b) => b.plan_date > today)
  const kept = todays.filter((b) => Date.parse(b.start_at) < cutoff || b.status !== 'planeado').map(toKept)
  const plan = planDay({ date: today, tasks, meetings, settings, from, kept })

  // Solo pasan a otro día las tareas que ya estaban en el plan (hoy, o pasadas antes).
  const planned = new Set([...todays, ...later.filter((b) => b.status === 'planeado')].map((b) => b.task_key))
  const keptLater = new Map<DateKey, KeptBlock[]>()
  for (const b of later.filter((b) => b.status !== 'planeado')) {
    keptLater.set(b.plan_date, [...(keptLater.get(b.plan_date) ?? []), toKept(b)])
  }
  const carried = planLater({
    today,
    tasks: plan.pending.filter((p) => planned.has(p.task.key)).map((p) => p.task),
    meetings,
    settings,
    kept: keptLater,
  })
  await savePlan(today, [...plan.blocks, ...carried.blocks], tasks, from)
  const byKey = new Map(tasks.map((t) => [t.key, t]))
  return {
    plan,
    moved: carried.blocks.map((b) => ({ task: byKey.get(b.taskKey)!, date: b.date, start: b.start })),
    unplaced: carried.unplaced,
  }
}

const DAY_NAMES = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']
const MONTH_NAMES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
]

/** "martes 8 de diciembre a las 8:00 a. m." */
export function formatDayAndTime(date: DateKey, minutes: number): string {
  const day = Number(date.slice(8, 10))
  const month = MONTH_NAMES[Number(date.slice(5, 7)) - 1]
  const hour = formatTime(minutes)
  return `${DAY_NAMES[weekday(date)]} ${day} de ${month} a la${hour.startsWith('1:') ? '' : 's'} ${hour}`
}

/**
 * Aviso al recalcular: "Plan recalculado. LIT-88 · Revisar contrato no cabía hoy:
 * quedó para el martes 8 de diciembre a las 8:00 a. m."
 */
export function describeRecalculation(base: string, { moved, unplaced }: Pick<RecalculateResult, 'moved' | 'unplaced'>): string {
  const parts = [base]
  for (const m of moved) {
    // La hora ya termina en punto ("a. m."): no se repite.
    parts.push(`${m.task.key} · ${m.task.summary} no cabía hoy: quedó para el ${formatDayAndTime(m.date, m.start)}`)
  }
  for (const t of unplaced) {
    parts.push(`${t.key} · ${t.summary} no cabe hoy ni en los próximos ${CARRY_WORKDAYS} días laborales.`)
  }
  return parts.join(' ')
}
