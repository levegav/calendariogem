/**
 * FLOCK, fase 15: cálculo del plan del día (sin efectos: no consulta ni guarda nada).
 *
 * 1. Puntaje de cada tarea (0–100): vencimiento + prioridad + en curso + olvidada.
 * 2. Tiempo libre: horario laboral − almuerzo − reuniones de Outlook y recordatorios
 *    del Calendario GEM con hora de fin (+10 min de margen).
 * 3. Reserva: solo se planifica una parte del tiempo libre (por defecto, el 50 %).
 * 4. Reparto: primero un bloque por tarea (las vencidas antes que nadie), luego un
 *    segundo bloque a las de mayor puntaje; siempre en el espacio libre más temprano.
 *
 * Las horas son minutos desde la medianoche, en hora de Costa Rica.
 */
import { daysBetween, MINUTES_PER_DAY, toCostaRica, weekday, addDays, type DateKey } from '../../lib/dates'
import type { CalendarEvent } from '../calendar/types'
import type { PlanBlock } from './plan'
import type { JiraTask } from './tasks'

export interface FlockSettings {
  /** 0 = lunes … 6 = domingo. */
  workdays: number[]
  work_start: number
  work_end: number
  lunch_start: number | null
  lunch_end: number | null
  /** Porcentaje del tiempo libre que se deja para imprevistos. */
  reserve_pct: number
  block_minutes: number
  /** Escribir los bloques en el calendario de Outlook (lo hace el agente de la VM). */
  write_outlook: boolean
  /** Hora del aviso diario de inicio y de cierre (minutos desde la medianoche); null = sin aviso. */
  notify_start: number | null
  notify_end: number | null
}

export const DEFAULT_SETTINGS: FlockSettings = {
  workdays: [0, 1, 2, 3, 4],
  work_start: 8 * 60,
  work_end: 17 * 60,
  lunch_start: 12 * 60,
  lunch_end: 13 * 60,
  reserve_pct: 50,
  block_minutes: 60,
  write_outlook: false,
  notify_start: 9 * 60,
  notify_end: 18 * 60,
}

export const MIN_BLOCK = 30
export const MAX_BLOCK = 90
export const MAX_BLOCKS_PER_TASK = 2
/** Margen después de cada reunión antes de un bloque. */
export const MEETING_MARGIN = 10
/** Días sin cambios para considerar una tarea "olvidada". */
export const FORGOTTEN_DAYS = 14
/** Al recalcular no se toca lo que empieza en la próxima hora. */
export const FROZEN_MINUTES = 60
/** Recalcular busca espacio para lo que no cupo hoy en los próximos días laborales (hasta 5). */
export const CARRY_WORKDAYS = 5

/** Revisa el horario como lo hace la base de datos, con mensajes claros. null = está bien. */
export function validateSettings(s: FlockSettings): string | null {
  if (s.workdays.length === 0) return 'Elija al menos un día de trabajo.'
  if (s.work_end - s.work_start < 60) return 'La salida debe ser al menos una hora después de la entrada.'
  if (s.lunch_start !== null && s.lunch_end !== null) {
    if (s.lunch_end <= s.lunch_start) return 'El almuerzo debe terminar después de empezar.'
    if (s.lunch_start < s.work_start || s.lunch_end > s.work_end) return 'El almuerzo debe quedar dentro del horario.'
  }
  if (s.reserve_pct < 0 || s.reserve_pct > 90) return 'La reserva va de 0 % a 90 %.'
  if (s.block_minutes < MIN_BLOCK || s.block_minutes > MAX_BLOCK) return `Los bloques duran de ${MIN_BLOCK} a ${MAX_BLOCK} minutos.`
  return null
}

// ---------------------------------------------------------------------------
// 1. Puntaje
// ---------------------------------------------------------------------------

export interface ScorePart {
  label: string
  points: number
}

export interface TaskScore {
  total: number
  parts: ScorePart[]
}

/** Días hábiles (lunes a viernes) después de hoy y hasta el vencimiento, inclusive. */
export function businessDaysUntil(today: DateKey, due: DateKey): number {
  let count = 0
  for (let day = addDays(today, 1); day <= due; day = addDays(day, 1)) {
    if (weekday(day) < 5) count++
  }
  return count
}

function duePart(dueDate: string | null, today: DateKey): ScorePart {
  if (!dueDate) return { label: 'Sin fecha', points: 5 }
  const days = daysBetween(today, dueDate)
  if (days < 0) return { label: 'Vencida', points: 50 }
  if (days === 0) return { label: 'Vence hoy', points: 45 }
  if (days > 14) return { label: 'Vence más adelante', points: 10 }
  const business = businessDaysUntil(today, dueDate)
  if (business <= 1) return { label: days === 1 ? 'Vence mañana' : 'Vence el próximo día hábil', points: 40 }
  if (business <= 3) return { label: 'Vence en 2 o 3 días hábiles', points: 30 }
  if (days <= 7) return { label: 'Vence esta semana', points: 20 }
  return { label: 'Vence más adelante', points: 10 }
}

const PRIORITY_POINTS: Record<number, number> = { 1: 30, 2: 22, 3: 15, 4: 8, 5: 3 }

function priorityPart(priority: JiraTask['priority']): ScorePart {
  if (!priority || !(priority.rank in PRIORITY_POINTS)) {
    return { label: priority ? `Prioridad ${priority.name}` : 'Sin prioridad', points: 15 }
  }
  return { label: `Prioridad ${priority.name}`, points: PRIORITY_POINTS[priority.rank] }
}

export function scoreTask(task: JiraTask, today: DateKey): TaskScore {
  const parts = [duePart(task.dueDate, today), priorityPart(task.priority)]
  if (task.status.category === 'indeterminate') parts.push({ label: 'En curso', points: 10 })
  if (task.updated && !Number.isNaN(Date.parse(task.updated))) {
    if (daysBetween(toCostaRica(task.updated).date, today) > FORGOTTEN_DAYS) {
      parts.push({ label: `Sin cambios hace más de ${FORGOTTEN_DAYS} días`, points: 5 })
    }
  }
  return { total: Math.min(100, parts.reduce((sum, part) => sum + part.points, 0)), parts }
}

/** "Vence mañana 40 + Prioridad High 22 + En curso 10 = 72" */
export function describeScore(score: TaskScore): string {
  return `${score.parts.map((p) => `${p.label} ${p.points}`).join(' + ')} = ${score.total}`
}

// ---------------------------------------------------------------------------
// 2. Tiempo libre
// ---------------------------------------------------------------------------

export interface Interval {
  start: number
  end: number
}

/** Cómo aparece en Outlook el tiempo que NO ocupa el día. */
const FREE_SHOW_AS = new Set(['Free', 'WorkingElsewhere'])

/**
 * Lo que ocupa tiempo ese día (con su margen): reuniones de Outlook y recordatorios
 * del Calendario GEM con hora de inicio y fin. Y si el día entero está fuera de la oficina.
 */
export function busyFromMeetings(meetings: CalendarEvent[], date: DateKey): { busy: Interval[]; dayOff: boolean } {
  const busy: Interval[] = []
  let dayOff = false
  for (const meeting of meetings) {
    if (meeting.jira || meeting.plan) continue
    const info = meeting.outlook
    if (!info) {
      // Recordatorio del Calendario GEM: solo los que tienen hora de fin ocupan tiempo.
      if (meeting.all_day || !meeting.end_at || Date.parse(meeting.end_at) <= Date.parse(meeting.start_at)) continue
    } else {
      if (info.is_cancelled || info.my_response === 'Decline') continue
      if (info.show_as && FREE_SHOW_AS.has(info.show_as)) continue
    }
    const start = toCostaRica(meeting.start_at)
    const end = toCostaRica(meeting.end_at ?? meeting.start_at)
    if (meeting.all_day) {
      // De todo el día solo cuentan las de "Fuera de la oficina" (vacaciones, permisos).
      if (info?.show_as === 'OOF' && start.date <= date && date <= end.date) dayOff = true
      continue
    }
    if (end.date < date || start.date > date) continue
    const from = start.date < date ? 0 : start.minutes
    const to = end.date > date ? MINUTES_PER_DAY : end.minutes
    if (to <= from) continue
    busy.push({ start: from, end: Math.min(MINUTES_PER_DAY, to + MEETING_MARGIN) })
  }
  return { busy, dayOff }
}

/** Espacios libres dentro del horario, desde `from`, quitando el almuerzo y lo ocupado. */
export function freeWindows(settings: FlockSettings, busy: Interval[], from: number): Interval[] {
  const blocked = [...busy]
  if (settings.lunch_start !== null && settings.lunch_end !== null) {
    blocked.push({ start: settings.lunch_start, end: settings.lunch_end })
  }
  blocked.sort((a, b) => a.start - b.start)
  const windows: Interval[] = []
  let cursor = Math.max(settings.work_start, from)
  for (const b of blocked) {
    if (b.end <= cursor) continue
    if (b.start >= settings.work_end) break
    if (b.start > cursor) windows.push({ start: cursor, end: Math.min(b.start, settings.work_end) })
    cursor = Math.max(cursor, b.end)
  }
  if (cursor < settings.work_end) windows.push({ start: cursor, end: settings.work_end })
  return windows
}

export const totalMinutes = (intervals: Interval[]) => intervals.reduce((sum, i) => sum + (i.end - i.start), 0)

/** Minutos que se planifican de un tiempo libre, dejando la reserva. */
export function plannable(freeMinutes: number, settings: FlockSettings): number {
  return Math.floor((freeMinutes * (100 - settings.reserve_pct)) / 100)
}

// ---------------------------------------------------------------------------
// 3 y 4. Plan
// ---------------------------------------------------------------------------

/** Bloque que ya está en el plan y se respeta (en curso, de la próxima hora o ya marcado). */
export interface KeptBlock {
  taskKey: string
  start: number
  minutes: number
  /**
   * false = "no cumplido": su horario sigue ocupado, pero no cuenta como avance
   * de la tarea, así que la tarea vuelve a competir por un espacio.
   */
  counts?: boolean
}

export interface PlannedBlock {
  taskKey: string
  start: number
  minutes: number
  score: number
}

export interface PendingTask {
  task: JiraTask
  score: TaskScore
  /** Minutos que faltan por planificar. */
  minutes: number
}

export interface DayPlan {
  /** false = el día no es laboral en el horario. */
  workday: boolean
  /** Todo el día "Fuera de la oficina" en Outlook. */
  dayOff: boolean
  /** Tiempo libre desde la hora de inicio, sin contar lo que ya estaba planeado. */
  freeMinutes: number
  /** Cuánto de ese tiempo se podía planificar (sin la reserva). */
  budgetMinutes: number
  blocks: PlannedBlock[]
  /** Lo que no cupo hoy, de mayor a menor puntaje. */
  pending: PendingTask[]
}

export interface PlanInput {
  date: DateKey
  tasks: JiraTask[]
  meetings: CalendarEvent[]
  settings: FlockSettings
  /** Hora desde la que se puede poner bloques nuevos. */
  from: number
  kept?: KeptBlock[]
}

/** Hora desde la que se planifica hoy: ahora (redondeado a 5 min) o el inicio del horario. */
export function planStart(nowMinutes: number, settings: FlockSettings, recalculating = false): number {
  const base = recalculating ? nowMinutes + FROZEN_MINUTES : nowMinutes
  return Math.max(settings.work_start, Math.ceil(base / 5) * 5)
}

export function planDay({ date, tasks, meetings, settings, from, kept = [] }: PlanInput): DayPlan {
  const empty = { freeMinutes: 0, budgetMinutes: 0, blocks: [], pending: [] }
  if (!settings.workdays.includes(weekday(date))) return { workday: false, dayOff: false, ...empty }
  const { busy, dayOff } = busyFromMeetings(meetings, date)
  if (dayOff) return { workday: true, dayOff: true, ...empty }

  const keptIntervals = kept.map((k) => ({ start: k.start, end: k.start + k.minutes }))
  const windows = freeWindows(settings, [...busy, ...keptIntervals], from)
  const freeMinutes = totalMinutes(windows)
  // Lo ya planeado desde `from` cuenta contra lo que se puede planificar.
  const counted = kept.filter((k) => k.counts !== false)
  const keptAfter = counted.filter((k) => k.start >= from).reduce((sum, k) => sum + k.minutes, 0)
  const budgetMinutes = Math.max(0, plannable(freeMinutes + keptAfter, settings) - keptAfter)

  const scored = tasks
    .map((task) => {
      const keptOfTask = counted.filter((k) => k.taskKey === task.key)
      const estimate = task.estimateMinutes ?? settings.block_minutes
      return {
        task,
        score: scoreTask(task, date),
        need: Math.max(0, estimate - keptOfTask.reduce((sum, k) => sum + k.minutes, 0)),
        blocksLeft: MAX_BLOCKS_PER_TASK - keptOfTask.length,
        overdue: task.dueDate !== null && task.dueDate < date,
      }
    })
    .sort(
      (a, b) =>
        b.score.total - a.score.total ||
        (a.task.dueDate ?? '9999').localeCompare(b.task.dueDate ?? '9999') ||
        a.task.key.localeCompare(b.task.key, 'es', { numeric: true }),
    )

  const open = windows.filter((w) => w.end - w.start >= MIN_BLOCK).map((w) => ({ ...w }))
  const blocks: PlannedBlock[] = []
  let budget = budgetMinutes

  function place(item: (typeof scored)[number]): void {
    if (item.need <= 0 || item.blocksLeft <= 0 || budget < MIN_BLOCK) return
    const wanted = Math.min(Math.max(MIN_BLOCK, Math.min(item.need, settings.block_minutes)), MAX_BLOCK, budget)
    const window = open.find((w) => w.end - w.start >= MIN_BLOCK)
    if (!window) return
    const minutes = Math.min(wanted, window.end - window.start)
    blocks.push({ taskKey: item.task.key, start: window.start, minutes, score: item.score.total })
    window.start += minutes
    budget -= minutes
    item.need -= minutes
    item.blocksLeft--
  }

  // Primera vuelta: un bloque por tarea, las vencidas primero. Segunda: un bloque más a las de mayor puntaje.
  for (const item of [...scored.filter((s) => s.overdue), ...scored.filter((s) => !s.overdue)]) place(item)
  for (const item of scored) place(item)

  blocks.sort((a, b) => a.start - b.start)
  const pending = scored
    .filter((s) => s.need > 0 && !blocks.some((b) => b.taskKey === s.task.key) && !counted.some((k) => k.taskKey === s.task.key))
    .map((s) => ({ task: s.task, score: s.score, minutes: s.need }))
  return { workday: true, dayOff: false, freeMinutes, budgetMinutes, blocks, pending }
}

/** Bloque que Recalcular pasó a otro día. */
export interface LaterBlock extends PlannedBlock {
  date: DateKey
}

export interface LaterInput {
  today: DateKey
  /** Tareas que ya no caben hoy, de mayor a menor puntaje. */
  tasks: JiraTask[]
  /** Reuniones y recordatorios de los próximos días. */
  meetings: CalendarEvent[]
  settings: FlockSettings
  /** Lo que ya está en esos días y se respeta. */
  kept?: Map<DateKey, KeptBlock[]>
}

/**
 * Recalcular: a las tareas que ya no caben hoy les busca un bloque en los
 * próximos días laborales (hasta CARRY_WORKDAYS), en el espacio libre más
 * temprano y respetando la reserva de cada día. Devuelve los bloques y las
 * tareas que no cupieron en ninguno.
 */
export function planLater({ today, tasks, meetings, settings, kept = new Map() }: LaterInput): {
  blocks: LaterBlock[]
  unplaced: JiraTask[]
} {
  const blocks: LaterBlock[] = []
  let remaining = [...tasks]
  let workdays = 0
  for (let date = addDays(today, 1); remaining.length > 0 && workdays < CARRY_WORKDAYS && date <= addDays(today, 14); date = addDays(date, 1)) {
    if (!settings.workdays.includes(weekday(date))) continue
    workdays++
    const dayKept = [...(kept.get(date) ?? [])]
    // Un bloque por tarea: el resto se planifica cuando llegue ese día.
    for (const task of [...remaining]) {
      const plan = planDay({ date, tasks: [task], meetings, settings, from: settings.work_start, kept: dayKept })
      const first = plan.blocks[0]
      if (!first) continue
      blocks.push({ ...first, date })
      dayKept.push({ taskKey: first.taskKey, start: first.start, minutes: first.minutes })
      remaining = remaining.filter((t) => t.key !== task.key)
    }
  }
  return { blocks, unplaced: remaining }
}

// ---------------------------------------------------------------------------
// Veces que no se cumplió
// ---------------------------------------------------------------------------

/**
 * Veces que no se cumplió cada tarea, y en qué número de vez quedó cada bloque
 * marcado "no cumplido" (1 = la primera vez, 2 = la segunda…).
 */
export function countMisses(missed: Pick<PlanBlock, 'id' | 'task_key' | 'start_at'>[]): {
  byTask: Map<string, number>
  byBlock: Map<number, number>
} {
  const byTask = new Map<string, number>()
  const byBlock = new Map<number, number>()
  for (const block of [...missed].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at) || a.id - b.id)) {
    const count = (byTask.get(block.task_key) ?? 0) + 1
    byTask.set(block.task_key, count)
    byBlock.set(block.id, count)
  }
  return { byTask, byBlock }
}

/** "No cumplido · 2.ª vez" en el bloque marcado; "No se ha cumplido 2 veces" en uno pendiente. */
export function missLabel(block: Pick<PlanBlock, 'id' | 'task_key' | 'status'>, misses: ReturnType<typeof countMisses>): string | null {
  if (block.status === 'no_cumplido') {
    const n = misses.byBlock.get(block.id) ?? 1
    return `No cumplido · ${n}.ª vez`
  }
  if (block.status === 'planeado') {
    const n = misses.byTask.get(block.task_key) ?? 0
    if (n > 0) return `No se ha cumplido ${n === 1 ? '1 vez' : `${n} veces`}`
  }
  return null
}

/** Aviso al marcar "Sí se cumplió" en un bloque inactivo cuya tarea ya tiene otro bloque más tarde. */
export const LATER_BLOCK_NOTICE = 'Esta tarea ya tiene otro bloque más tarde. Toque Recalcular si quiere liberar ese espacio.'

/** ¿La tarea del bloque tiene otro bloque pendiente más tarde (p. ej., el que creó Recalcular)? */
export function hasLaterPlannedBlock(
  blocks: Pick<PlanBlock, 'id' | 'task_key' | 'start_at' | 'status'>[],
  block: Pick<PlanBlock, 'id' | 'task_key' | 'start_at'>,
): boolean {
  return blocks.some(
    (b) =>
      b.id !== block.id &&
      b.task_key === block.task_key &&
      b.status === 'planeado' &&
      Date.parse(b.start_at) > Date.parse(block.start_at),
  )
}

/** "1 h 30 min", "45 min", "2 h". */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}
