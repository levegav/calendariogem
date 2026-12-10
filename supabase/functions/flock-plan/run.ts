// Fase 19: el plan del día de FLOCK, armado por el servidor antes de la hora de
// entrada. Sin Deno ni red directa: la base y Jira llegan como funciones, así
// se prueba con Vitest. La Edge Function (index.ts) solo conecta las piezas.

import { fromCostaRica, toCostaRica } from '../_shared/dates.ts'
import { DEFAULT_SETTINGS, firstPlanOfDay, type BusyEvent, type FlockSettings, type SavedBlock } from '../_shared/planner.ts'
import { JiraError, type JiraTask } from '../flock-jira/jira.ts'

/** Lo que la base devuelve para calcular el plan de una persona (flock_auto_plan_context). */
export interface PlanContext {
  settings: FlockSettings | null
  /** null = el día todavía no tiene plan; false = solo tiene bloques pasados por Recalcular. */
  complete: boolean | null
  blocks: SavedBlock[]
  busy: BusyEvent[]
}

export interface PlanDeps {
  context(userId: string, date: string): Promise<PlanContext>
  /** Las tareas abiertas en Jira (lanza JiraError si Jira falla; null = sin conexión con Jira). */
  tasks(userId: string): Promise<JiraTask[] | null>
  save(userId: string, date: string, blocks: unknown[], dropKeys: string[]): Promise<boolean>
  /** null = terminó (con o sin plan); 'jira' o 'token' = falló y se reintenta. */
  result(userId: string, date: string, error: 'jira' | 'token' | null): Promise<void>
}

export type Outcome = 'armado' | 'ya_tenia' | 'sin_trabajo' | 'sin_conexion' | 'error_jira'

/** Arma y guarda el primer plan del día de una persona. Nunca lanza por errores de Jira. */
export async function planForUser(deps: PlanDeps, userId: string, date: string, now: Date): Promise<Outcome> {
  const context = await deps.context(userId, date)
  if (context.complete === true) {
    await deps.result(userId, date, null)
    return 'ya_tenia'
  }
  const settings = context.settings ?? DEFAULT_SETTINGS

  let tasks: JiraTask[] | null
  try {
    tasks = await deps.tasks(userId)
  } catch (error) {
    if (!(error instanceof JiraError)) throw error
    await deps.result(userId, date, error.connection === 'token_invalido' ? 'token' : 'jira')
    return 'error_jira'
  }
  if (tasks === null) {
    await deps.result(userId, date, null)
    return 'sin_conexion'
  }

  const { plan, dropKeys } = firstPlanOfDay({
    date,
    tasks,
    meetings: context.busy,
    settings,
    existing: context.complete === false ? context.blocks : [],
    // Antes de la hora de entrada se planifica desde la entrada (el día completo).
    nowMinutes: toCostaRica(now).date === date ? toCostaRica(now).minutes : 0,
  })
  if (!plan.workday) {
    await deps.result(userId, date, null)
    return 'sin_trabajo'
  }

  const titles = new Map(tasks.map((t) => [t.key, t.summary]))
  const blocks = plan.blocks.map((b) => ({
    task_key: b.taskKey,
    task_title: titles.get(b.taskKey) ?? null,
    start_at: fromCostaRica(date, b.start),
    minutes: b.minutes,
    score: b.score,
  }))
  const saved = await deps.save(userId, date, blocks, dropKeys)
  return saved ? 'armado' : 'ya_tenia'
}
