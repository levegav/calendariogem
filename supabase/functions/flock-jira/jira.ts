// Partes de la Edge Function flock-jira sin Deno: consulta a Jira, conversión
// de las tareas y mensajes de error. Se prueban con Vitest. La Edge Function
// flock-plan (fase 19) también las usa para traer las tareas.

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
  if (!KEY_PATTERN.test(key)) return null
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

export const TIMEOUT_MS = 15_000

/** Error de Jira: se informa al usuario y queda como estado de la conexión. */
export class JiraError extends Error {
  connection: ConnectionStatus
  httpStatus: number
  constructor(connection: ConnectionStatus, message: string, httpStatus = 0) {
    super(message)
    this.connection = connection
    this.httpStatus = httpStatus
  }
}

export type Describe = (status: number) => { status: ConnectionStatus; message: string }

export async function jiraFetch(
  site: string,
  auth: string,
  path: string,
  init?: RequestInit,
  describe: Describe = describeHttpError,
): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(`${site}${path}`, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
    })
  } catch (error) {
    console.error('jira fetch', path, error)
    throw new JiraError('error', 'No se pudo conectar con Jira. Revise la dirección del sitio o intente de nuevo.')
  }
  if (!response.ok) {
    await response.body?.cancel()
    const { status, message } = describe(response.status)
    throw new JiraError(status, message, response.status)
  }
  // DELETE y las transiciones responden 204 sin cuerpo.
  const raw = await response.text()
  return raw ? JSON.parse(raw) : null
}

/** Las tareas abiertas asignadas a la persona (hasta MAX_PAGES páginas). */
export async function loadTasks(site: string, auth: string): Promise<{ tasks: JiraTask[]; truncated: boolean }> {
  const tasks: JiraTask[] = []
  let next: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = await jiraFetch(site, auth, '/rest/api/3/search/jql', {
      method: 'POST',
      body: JSON.stringify(searchBody(next)),
    })
    const result = parseSearchPage(body, site)
    tasks.push(...result.tasks)
    if (!result.nextPageToken) return { tasks, truncated: false }
    next = result.nextPageToken
  }
  return { tasks, truncated: true }
}

// ---------------------------------------------------------------------------
// Fase 17: escribir en Jira (registro de tiempo de los Slips y cerrar tareas)
// ---------------------------------------------------------------------------

export const KEY_PATTERN = /^[A-Z][A-Z0-9_]*-\d+$/
export const DEFAULT_WORKLOG_TEXT = 'Trabajo registrado desde FLOCK'

/** Hora para Jira en Costa Rica (UTC−6, sin horario de verano): 2026-12-07T08:00:00.000-0600. */
export function jiraStarted(iso: string): string {
  const local = new Date(Date.parse(iso) - 6 * 3_600_000)
  return `${local.toISOString().slice(0, 23)}-0600`
}

/** Texto en el formato de documento de Jira (ADF): un párrafo por línea. */
export function adfText(text: string): Record<string, unknown> {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  return {
    type: 'doc',
    version: 1,
    content: lines.map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })),
  }
}

/** Cuerpo de POST/PUT /rest/api/3/issue/{key}/worklog. Sin nota, un texto fijo. */
export function worklogBody(startAt: string, minutes: number, note: string | null): Record<string, unknown> {
  return {
    started: jiraStarted(startAt),
    timeSpentSeconds: minutes * 60,
    comment: adfText(note?.trim() || DEFAULT_WORKLOG_TEXT),
  }
}

/** Id del registro de tiempo que devuelve Jira al crearlo. */
export function worklogId(body: unknown): string | null {
  const id = record(body).id
  return typeof id === 'string' && /^\d{1,30}$/.test(id) ? id : null
}

export interface CloseTransition {
  id: string
  /** Estado al que pasa la tarea ("Listo", "Done"…). */
  status: string
}

/**
 * De GET /transitions?expand=transitions.fields, la transición que lleva a un
 * estado terminado y no pide datos obligatorios (FLOCK no sabría llenarlos).
 * null si no hay ninguna.
 */
export function pickCloseTransition(body: unknown): CloseTransition | null {
  const transitions = Array.isArray(record(body).transitions) ? (record(body).transitions as unknown[]) : []
  for (const raw of transitions) {
    const transition = record(raw)
    const to = record(transition.to)
    if (record(to.statusCategory).key !== 'done') continue
    const fields = Object.values(record(transition.fields)).map(record)
    if (fields.some((field) => field.required === true && field.hasDefaultValue !== true)) continue
    const id = text(transition.id)
    if (!/^\d{1,10}$/.test(id)) continue
    return { id, status: text(to.name) || text(transition.name) }
  }
  return null
}

/** Mensaje cuando Jira no acepta el registro de tiempo. */
export function describeWorklogError(status: number): { status: ConnectionStatus; message: string } {
  if (status === 400) {
    return {
      status: 'error',
      message: 'Jira no aceptó el registro de tiempo. Puede que ese proyecto no tenga activado el registro de trabajo.',
    }
  }
  if (status === 403) {
    return { status: 'sin_permiso', message: 'Su cuenta de Jira no tiene permiso para registrar tiempo en esa tarea.' }
  }
  if (status === 404) return { status: 'error', message: 'Esa tarea ya no existe en Jira o no tiene acceso a ella.' }
  return describeHttpError(status)
}

/**
 * Comentario de la tarea con la nota del Slip (pestaña "Comments" de Jira):
 * solo la nota, como si se escribiera en Jira. null si no hay nota.
 */
export function commentBody(note: string | null): Record<string, unknown> | null {
  const text = note?.trim()
  return text ? { body: adfText(text) } : null
}

/** Id del comentario que devuelve Jira al crearlo. */
export const commentId = worklogId
