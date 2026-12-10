/**
 * FLOCK: plan del día. Las reglas (puntaje, tiempo libre, reserva y reparto)
 * están en supabase/functions/_shared/planner.ts, compartidas con el servidor,
 * que arma el plan solo antes de la hora de entrada (fase 19). Aquí quedan lo
 * propio de la app: revisar el Horario, textos y las veces que no se cumplió.
 */
import * as core from '../../../supabase/functions/_shared/planner.ts'
import { MAX_BLOCK, MIN_BLOCK, type FlockSettings, type TaskScore } from '../../../supabase/functions/_shared/planner.ts'
import type { PlanBlock } from './plan'
import type { JiraTask } from './tasks'

export {
  AUTO_PLAN_LEAD,
  businessDaysUntil,
  busyFromMeetings,
  CARRY_WORKDAYS,
  DEFAULT_SETTINGS,
  firstPlanOfDay,
  FORGOTTEN_DAYS,
  freeWindows,
  FROZEN_MINUTES,
  MAX_BLOCK,
  MAX_BLOCKS_PER_TASK,
  MEETING_MARGIN,
  MIN_BLOCK,
  planDay,
  planLater,
  plannable,
  planStart,
  scoreTask,
  toKept,
  totalMinutes,
  type BusyEvent,
  type FlockSettings,
  type Interval,
  type KeptBlock,
  type LaterBlock,
  type PlannedBlock,
  type ScorePart,
  type TaskScore,
} from '../../../supabase/functions/_shared/planner.ts'

export type DayPlan = core.DayPlan<JiraTask>
export type PendingTask = core.PendingTask<JiraTask>
export type PlanInput = core.PlanInput<JiraTask>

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

/** "Vence mañana 40 + Prioridad High 22 + En curso 10 = 72" */
export function describeScore(score: TaskScore): string {
  return `${score.parts.map((p) => `${p.label} ${p.points}`).join(' + ')} = ${score.total}`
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
