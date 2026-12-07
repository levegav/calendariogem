import { daysBetween, type DateKey } from '../../lib/dates'

/** Tarea de Jira tal como la devuelve la Edge Function flock-jira (no se guarda). */
export interface JiraTask {
  key: string
  summary: string
  url: string
  project: { key: string; name: string }
  status: { name: string; category: 'new' | 'indeterminate' | 'done' }
  /** rank: 1 = la más alta … 5 = la más baja; 9 = desconocida. */
  priority: { name: string; rank: number } | null
  issueType: string
  /** AAAA-MM-DD o null. */
  dueDate: string | null
  updated: string | null
  /** Tiempo que falta según Jira, en minutos (null o ausente = sin estimación). */
  estimateMinutes?: number | null
}

export type SortMode = 'vencimiento' | 'prioridad' | 'actualizada'

export const SORT_LABELS: Record<SortMode, string> = {
  vencimiento: 'Vencimiento',
  prioridad: 'Prioridad',
  actualizada: 'Última actualización',
}

export type DueState = 'vencida' | 'hoy' | 'pronto' | 'luego' | 'sin_fecha'

/** Qué tan cerca está el vencimiento ("pronto" = en los próximos 3 días). */
export function dueState(dueDate: string | null, today: DateKey): DueState {
  if (!dueDate) return 'sin_fecha'
  const days = daysBetween(today, dueDate)
  if (days < 0) return 'vencida'
  if (days === 0) return 'hoy'
  if (days <= 3) return 'pronto'
  return 'luego'
}

/** "Venció hace 2 días", "Vence hoy", "Vence mañana", "Vence en 5 días". */
export function dueLabel(dueDate: string | null, today: DateKey): string {
  if (!dueDate) return 'Sin fecha de vencimiento'
  const days = daysBetween(today, dueDate)
  if (days === 0) return 'Vence hoy'
  if (days === 1) return 'Vence mañana'
  if (days === -1) return 'Venció ayer'
  return days < 0 ? `Venció hace ${-days} días` : `Vence en ${days} días`
}

const NO_DATE = '9999-12-31'

function byDue(a: JiraTask, b: JiraTask): number {
  return (a.dueDate ?? NO_DATE).localeCompare(b.dueDate ?? NO_DATE)
}

function byPriority(a: JiraTask, b: JiraTask): number {
  return (a.priority?.rank ?? 9) - (b.priority?.rank ?? 9)
}

function byUpdated(a: JiraTask, b: JiraTask): number {
  return Date.parse(b.updated ?? '') - Date.parse(a.updated ?? '') || 0
}

/** Ordena sin modificar la lista original. Los empates se resuelven con los otros criterios y la clave. */
export function sortTasks(tasks: JiraTask[], mode: SortMode): JiraTask[] {
  const order =
    mode === 'prioridad' ? [byPriority, byDue] : mode === 'actualizada' ? [byUpdated] : [byDue, byPriority]
  return [...tasks].sort((a, b) => {
    for (const compare of order) {
      const result = compare(a, b)
      if (result) return result
    }
    return a.key.localeCompare(b.key, 'es', { numeric: true })
  })
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** Filtra por proyecto ('' = todos) y por palabras (en clave, título, estado, tipo o proyecto). */
export function filterTasks(tasks: JiraTask[], query: string, project: string): JiraTask[] {
  const words = normalize(query).split(/\s+/).filter(Boolean)
  return tasks.filter((task) => {
    if (project && task.project.key !== project) return false
    if (words.length === 0) return true
    const haystack = normalize(
      [task.key, task.summary, task.status.name, task.issueType, task.project.name, task.priority?.name ?? ''].join(' '),
    )
    return words.every((word) => haystack.includes(word))
  })
}

/** Proyectos presentes en la lista, por nombre. */
export function projectsOf(tasks: JiraTask[]): { key: string; name: string }[] {
  const map = new Map(tasks.map((task) => [task.project.key, task.project.name]))
  return [...map].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name, 'es'))
}

/** Cuenta las vencidas y las que vencen hoy (para el resumen de arriba). */
export function summarize(tasks: JiraTask[], today: DateKey): { total: number; vencidas: number; hoy: number } {
  let vencidas = 0
  let hoy = 0
  for (const task of tasks) {
    const state = dueState(task.dueDate, today)
    if (state === 'vencida') vencidas++
    else if (state === 'hoy') hoy++
  }
  return { total: tasks.length, vencidas, hoy }
}

/** Lo que el usuario escribe como sitio: "empresa", "empresa.atlassian.net" o la URL completa. */
export function normalizeJiraSite(value: string): string {
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
  return `https://${/^[a-z0-9-]+$/.test(host) ? `${host}.atlassian.net` : host}`
}

export const JIRA_SITE_PATTERN = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net$/
