/**
 * FLOCK, fase 17: Slips (trabajo registrado). Se escriben solo en la app (por
 * la Edge Function flock-jira) y se copian: a Jira como registro de tiempo y,
 * si "Escribir el plan en Outlook" está encendido, a Outlook como cita en Libre.
 */
import { addDays, fromCostaRica, toCostaRica, type DateKey } from '../../lib/dates'
import { supabase } from '../../lib/supabase'
import { invokeFlock } from './api'
import type { PlanBlock } from './plan'

export interface Slip {
  id: number
  block_id: number | null
  task_key: string
  task_title: string | null
  start_at: string
  minutes: number
  note: string | null
  /** El registro de tiempo en Jira (null = todavía no se copió). */
  jira_worklog_id: string | null
  /** Por qué no se pudo copiar a Jira (null = sin problema). */
  jira_error: string | null
  outlook_id: string | null
}

const SLIP_COLUMNS = 'id, block_id, task_key, task_title, start_at, minutes, note, jira_worklog_id, jira_error, outlook_id'

export const MIN_SLIP_MINUTES = 5
export const MAX_SLIP_MINUTES = 720
export const MAX_NOTE = 1000
/** Hasta cuántos días atrás se puede registrar trabajo. */
export const MAX_DAYS_BACK = 60

/** Slips propios entre dos días (el segundo no se incluye), del más antiguo al más reciente. */
export async function listSlips(from: DateKey, to: DateKey): Promise<Slip[]> {
  const { data, error } = await supabase
    .from('flock_slips')
    .select(SLIP_COLUMNS)
    .gte('start_at', fromCostaRica(from))
    .lt('start_at', fromCostaRica(to))
    .order('start_at')
  if (error) throw error
  return data as Slip[]
}

export interface SlipInput {
  /** Para ajustar uno que ya existe. */
  slip_id?: number
  /** El bloque cumplido del que sale (si viene del plan). */
  block_id?: number | null
  task_key: string
  task_title?: string | null
  start_at: string
  minutes: number
  note?: string | null
}

/** Guarda el Slip y lo copia a Jira. Si Jira falla, queda guardado con jira_error. */
export async function saveSlip(input: SlipInput): Promise<Slip> {
  const { slip } = await invokeFlock<{ slip: Slip }>(
    { action: 'slip_save', ...input },
    'No se pudo registrar el trabajo. Intente de nuevo.',
  )
  return slip
}

/** Borra el Slip (y su registro en Jira). Devuelve el aviso si en Jira no se pudo borrar. */
export async function deleteSlip(id: number): Promise<string | null> {
  const result = await invokeFlock<{ deleted: boolean; jira_error: string | null }>(
    { action: 'slip_delete', slip_id: id },
    'No se pudo borrar el registro. Intente de nuevo.',
  )
  return result.jira_error
}

/** Pasa la tarea a un estado terminado en Jira. Devuelve el nombre del estado. */
export async function closeTask(taskKey: string): Promise<string> {
  const result = await invokeFlock<{ status: string }>(
    { action: 'close_task', task_key: taskKey },
    'No se pudo cerrar la tarea en Jira. Intente de nuevo.',
  )
  return result.status
}

/** El Slip de un bloque cumplido: la misma hora y los mismos minutos. */
export function slipFromBlock(block: PlanBlock, title?: string | null): SlipInput {
  return {
    block_id: block.id,
    task_key: block.task_key,
    task_title: title ?? block.task_title ?? null,
    start_at: block.start_at,
    minutes: block.minutes,
  }
}

/** Minutos por día (AAAA-MM-DD) y en total. */
export function totalsByDay(slips: Slip[]): { byDay: Map<DateKey, number>; total: number } {
  const byDay = new Map<DateKey, number>()
  let total = 0
  for (const slip of slips) {
    const date = toCostaRica(slip.start_at).date
    byDay.set(date, (byDay.get(date) ?? 0) + slip.minutes)
    total += slip.minutes
  }
  return { byDay, total }
}

/** Revisa lo que escribió la persona antes de enviarlo. null = todo bien. */
export function validateSlip(
  { minutes, note, date }: { minutes: number; note: string; date: DateKey },
  today: DateKey,
): string | null {
  if (!Number.isInteger(minutes) || minutes < MIN_SLIP_MINUTES || minutes > MAX_SLIP_MINUTES) {
    return `Los minutos deben estar entre ${MIN_SLIP_MINUTES} y ${MAX_SLIP_MINUTES}.`
  }
  if (date > today) return 'No se puede registrar trabajo de un día que no ha llegado.'
  if (date < addDays(today, -MAX_DAYS_BACK)) return `Solo se puede registrar trabajo de los últimos ${MAX_DAYS_BACK} días.`
  if (note.trim().length > MAX_NOTE) return `La nota puede tener hasta ${MAX_NOTE} caracteres.`
  return null
}

export interface MarkResult {
  slip: Slip | null
  /** Aviso para la persona (p. ej., Jira no aceptó el registro). */
  warning: string | null
}

/**
 * Lo que pasa con el Slip al marcar un bloque: si queda cumplido se registra
 * (con su hora y sus minutos); si deja de estarlo, se borra (fue un error).
 * Llamar después de guardar el estado del bloque.
 */
export async function slipAfterMark(
  block: PlanBlock,
  status: PlanBlock['status'],
  current: Slip | undefined,
  title?: string | null,
): Promise<MarkResult> {
  if (status === 'cumplido') {
    if (current) return { slip: current, warning: null }
    const slip = await saveSlip(slipFromBlock(block, title))
    return { slip, warning: slip.jira_error ? `Se registró el trabajo, pero no se copió a Jira: ${slip.jira_error}` : null }
  }
  if (!current) return { slip: null, warning: null }
  return { slip: null, warning: await deleteSlip(current.id) }
}
