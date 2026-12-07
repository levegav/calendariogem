import type { PlanBlock } from '../flock/plan'
import { missLabel, type countMisses } from '../flock/planner'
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

/** Los id van aún más abajo que los de las tareas de Jira para no chocar. */
const ID_BASE = -2_000_000_000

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
