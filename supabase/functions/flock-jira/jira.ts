// Partes puras de la Edge Function flock-jira (sin Deno): consulta a Jira,
// conversión de las tareas y mensajes de error. Se prueban con Vitest.

export const SITE_PATTERN = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net$/

/** Tareas asignadas a quien es dueño del token, que no estén terminadas. */
export const DEFAULT_JQL = 'assignee = currentUser() AND statusCategory != Done ORDER BY duedate ASC, priority DESC'

export const FIELDS = [
  'summary', 'status', 'priority', 'duedate', 'project', 'issuetype', 'updated', 'timeestimate', 'timeoriginalestimate',
]

export const PAGE_SIZE = 100
export const MAX_PAGES = 3

export type StatusCategory = 'new' | 'indeterminate' | 'done'

export interface JiraTask {
  key: string
  summary: string
  url: string
  project: { key: string; name: string }
  status: { name: string; category: StatusCategory }
  /** rank: 1 = la más alta … 5 = la más baja; 9 = desconocida o sin prioridad. */
  priority: { name: string; rank: number } | null
  issueType: string
  /** AAAA-MM-DD o null. */
  dueDate: string | null
  updated: string | null
  /** Tiempo que falta según Jira (o la estimación original), en minutos; null si no tiene. */
  estimateMinutes: number | null
}

export type ConnectionStatus = 'ok' | 'token_invalido' | 'sin_permiso' | 'no_encontrado' | 'error'

export function basicAuth(email: string, token: string): string {
  const bytes = new TextEncoder().encode(`${email}:${token}`)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return `Basic ${btoa(binary)}`
}

/** Cuerpo de POST /rest/api/3/search/jql (la búsqueda nueva de Jira Cloud). */
export function searchBody(nextPageToken?: string): Record<string, unknown> {
  return {
    jql: DEFAULT_JQL,
    fields: FIELDS,
    maxResults: PAGE_SIZE,
    ...(nextPageToken ? { nextPageToken } : {}),
  }
}

// Nombres de las prioridades por defecto de Jira (inglés y español).
const PRIORITY_RANKS: Record<string, number> = {
  highest: 1, blocker: 1, 'más alta': 1, 'mas alta': 1, bloqueante: 1, critical: 1, crítica: 1, critica: 1,
  high: 2, alta: 2, major: 2, mayor: 2,
  medium: 3, media: 3, normal: 3,
  low: 4, baja: 4, minor: 4, menor: 4,
  lowest: 5, 'más baja': 5, 'mas baja': 5, trivial: 5,
}

export function priorityRank(name: string): number {
  return PRIORITY_RANKS[name.trim().toLowerCase()] ?? 9
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

/** Segundos de Jira a minutos (redondeados); null si no hay estimación. */
function minutesOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.max(1, Math.round(value / 60)) : null
}

function category(value: unknown): StatusCategory {
  return value === 'new' || value === 'done' ? value : 'indeterminate'
}

/** Convierte un "issue" de Jira en lo que necesita la app (nada más). */
export function toTask(issue: unknown, site: string): JiraTask | null {
  const raw = record(issue)
  const key = text(raw.key)
  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) return null
  const fields = record(raw.fields)
  const project = record(fields.project)
  const status = record(fields.status)
  const priority = record(fields.priority)
  const priorityName = text(priority.name)
  const dueDate = text(fields.duedate)
  return {
    key,
    summary: text(fields.summary) || '(sin título)',
    url: `${site}/browse/${key}`,
    project: { key: text(project.key), name: text(project.name) || text(project.key) },
    status: { name: text(status.name), category: category(record(status.statusCategory).key) },
    priority: priorityName ? { name: priorityName, rank: priorityRank(priorityName) } : null,
    issueType: text(record(fields.issuetype).name),
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : null,
    updated: text(fields.updated) || null,
    // Manda lo que falta. Si Jira no lo tiene, la estimación original. Si lo que
    // falta es 0 (se agotó, pero sigue abierta), queda sin estimación.
    estimateMinutes:
      typeof fields.timeestimate === 'number' ? minutesOf(fields.timeestimate) : minutesOf(fields.timeoriginalestimate),
  }
}

/** Lee una página de la búsqueda: tareas y el token de la siguiente (si hay). */
export function parseSearchPage(body: unknown, site: string): { tasks: JiraTask[]; nextPageToken: string | null } {
  const raw = record(body)
  const issues = Array.isArray(raw.issues) ? raw.issues : []
  const tasks = issues.map((issue) => toTask(issue, site)).filter((task): task is JiraTask => task !== null)
  const next = text(raw.nextPageToken)
  return { tasks, nextPageToken: raw.isLast === true || !next ? null : next }
}

/** Estado de la conexión y mensaje para el usuario según la respuesta HTTP de Jira. */
export function describeHttpError(status: number): { status: ConnectionStatus; message: string } {
  if (status === 401) {
    return {
      status: 'token_invalido',
      message: 'Jira rechazó el token: venció, se revocó o el correo no corresponde. Cree uno nuevo y guárdelo en "Conexión con Jira".',
    }
  }
  if (status === 403) {
    return {
      status: 'sin_permiso',
      message: 'Jira no permitió la consulta. Puede que la empresa limite el acceso por IP o que la cuenta no tenga permiso para usar la API.',
    }
  }
  if (status === 404) {
    return { status: 'no_encontrado', message: 'No se encontró ese sitio de Jira. Revise la dirección (https://empresa.atlassian.net).' }
  }
  if (status === 429) {
    return { status: 'error', message: 'Jira recibió demasiadas consultas. Espere un minuto y vuelva a intentar.' }
  }
  return { status: 'error', message: `Jira respondió con un error (${status}). Intente de nuevo en unos minutos.` }
}
