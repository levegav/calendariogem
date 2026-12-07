import type { PlanBlock } from '../flock/plan'
import { missLabel, type countMisses } from '../flock/planner'
import type { Slip } from '../flock/slips'
import type { JiraTask } from '../flock/tasks'
import { JIRA_COLOR } from './jira'
import type { CalendarEvent, Person } from './types'

/** Nombre con que se muestran los bloques del plan del día de FLOCK. */
export const PLAN_NAME = 'Plan FLOCK'

/** Categoría ficticia (no existe en la base): sirve para el punto de color y el filtro. */
export const PLAN_CATEGORY: CalendarEvent['category'] = {
  id: -3,
  name: PLAN_NAME,
  color: JIRA_COLOR,
  active: true,
  personal_only: false,
}

/** Trabajo registrado (Slips): otra categoría ficticia, para verlo u ocultarlo aparte. */
export const SLIP_CATEGORY: CalendarEvent['category'] = {
  id: -4,
  name: 'Trabajo registrado',
  color: JIRA_COLOR,
  active: true,
  personal_only: false,
}

/** Los id van aún más abajo que los de las tareas de Jira para no chocar. */
const ID_BASE = -2_000_000_000
const SLIP_ID_BASE = -2_100_000_000

/** Bloques del plan como eventos con hora (el título viene de Jira en vivo o, si no, el guardado). */
export function planBlocksToEvents(
  blocks: PlanBlock[],
  tasks: JiraTask[],
  owner: Person,
  misses: ReturnType<typeof countMisses> = { byTask: new Map(), byBlock: new Map() },
): CalendarEvent[] {
  const byKey = new Map(tasks.map((t) => [t.key, t]))
  return blocks.map((block) => {
    const task = byKey.get(block.task_key) ?? null
    const summary = task?.summary ?? block.task_title
    return {
      id: ID_BASE - block.id,
      title: summary ? `${block.task_key} · ${summary}` : block.task_key,
      description: null,
      start_at: block.start_at,
      end_at: new Date(Date.parse(block.start_at) + block.minutes * 60_000).toISOString(),
      all_day: false,
      location: null,
      note: null,
      category: PLAN_CATEGORY,
      owner,
      is_general: false,
      participants: [],
      my_alerts: [],
      plan: { block, task, miss: missLabel(block, misses) },
    }
  })
}

/**
 * Slips como eventos con hora. El de un bloque cumplido que quedó igual (misma
 * hora y minutos) no se repite: se ve en el detalle del bloque.
 */
export function slipsToEvents(slips: Slip[], blocks: PlanBlock[], owner: Person): CalendarEvent[] {
  const byId = new Map(blocks.map((b) => [b.id, b]))
  return slips
    .filter((slip) => {
      const block = slip.block_id === null ? undefined : byId.get(slip.block_id)
      return !block || Date.parse(block.start_at) !== Date.parse(slip.start_at) || block.minutes !== slip.minutes
    })
    .map((slip) => ({
      id: SLIP_ID_BASE - slip.id,
      title: `Slip · ${slip.task_key}${slip.task_title ? ` · ${slip.task_title}` : ''}`,
      description: null,
      start_at: slip.start_at,
      end_at: new Date(Date.parse(slip.start_at) + slip.minutes * 60_000).toISOString(),
      all_day: false,
      location: null,
      note: slip.note,
      category: SLIP_CATEGORY,
      owner,
      is_general: false,
      participants: [],
      my_alerts: [],
      slip,
    }))
}
