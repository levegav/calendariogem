// Edge Function de FLOCK: habla con Jira Cloud en nombre del usuario.
//
// * Solo para usuarios activos con FLOCK (profiles.flock_access).
// * El token de Jira se lee de Vault con service_role y nunca sale del servidor.
// * "tasks": lee en vivo las tareas abiertas (GET /myself y POST /search/jql).
//   No se guardan; solo el estado de la conexión, para mostrarlo en la app.
// * Fase 17, lo único que escribe en Jira:
//   - "slip_save" / "slip_delete": guarda o borra el Slip en la app y copia el
//     registro de tiempo (worklog) en la tarea; si tiene nota, también un
//     comentario de la tarea (pestaña "Comments"). El Slip manda: si Jira
//     falla, queda guardado igual, con el error, y se puede reintentar.
//   - "close_task": pasa la tarea a un estado terminado (la app pide confirmar).

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import {
  basicAuth,
  commentBody,
  commentId,
  describeHttpError,
  describeWorklogError,
  KEY_PATTERN,
  MAX_PAGES,
  pickCloseTransition,
  worklogBody,
  worklogId,
  parseSearchPage,
  searchBody,
  SITE_PATTERN,
  type ConnectionStatus,
  type JiraTask,
} from './jira.ts'

const ALLOWED_ORIGINS = ['https://calendariogem.pages.dev', 'http://localhost:5173', 'http://127.0.0.1:5173']
const TIMEOUT_MS = 15_000

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
  if (origin && ALLOWED_ORIGINS.includes(origin)) headers['Access-Control-Allow-Origin'] = origin
  return headers
}

class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message)
  }
}

/** Error de Jira: se informa al usuario y queda como estado de la conexión. */
class JiraError extends Error {
  constructor(public connection: ConnectionStatus, message: string, public httpStatus = 0) {
    super(message)
  }
}

type Describe = (status: number) => { status: ConnectionStatus; message: string }

function readKey(newName: string, legacyName: string): string {
  const raw = Deno.env.get(newName)
  if (raw) {
    try {
      const parsed = JSON.parse(raw)
      if (typeof parsed?.default === 'string') return parsed.default
    } catch {
      // formato inesperado: se intenta con la clave heredada
    }
  }
  const legacy = Deno.env.get(legacyName)
  if (legacy) return legacy
  throw new Error(`Falta ${newName} en el entorno de la función.`)
}

const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } }

async function jiraFetch(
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

async function loadTasks(site: string, auth: string): Promise<{ tasks: JiraTask[]; truncated: boolean }> {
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
// Fase 17: Slips y cerrar en Jira
// ---------------------------------------------------------------------------

type Service = ReturnType<typeof createClient>

interface Slip {
  id: number
  block_id: number | null
  task_key: string
  task_title: string | null
  start_at: string
  minutes: number
  note: string | null
  jira_worklog_id: string | null
  jira_comment_id: string | null
  jira_error: string | null
  outlook_id: string | null
}

const SLIP_COLUMNS =
  'id, block_id, task_key, task_title, start_at, minutes, note, jira_worklog_id, jira_comment_id, jira_error, outlook_id'

function optionalId(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new HttpError(400, 'Datos no válidos.')
  return value
}

/** Errores de la base que el usuario puede corregir (fecha, minutos, permisos). */
function rpcError(error: { code?: string; message?: string }): Error {
  if (error.code === 'P0001') return new HttpError(400, error.message ?? 'No se pudo guardar.')
  if (error.code === 'P0002') return new HttpError(404, 'Ese registro ya no existe.')
  if (error.code === '42501') return new HttpError(403, error.message ?? 'No tiene acceso a FLOCK.')
  if (error.code === '23514') return new HttpError(400, 'Los minutos deben estar entre 5 y 720.')
  return new Error(error.message)
}

const worklogPath = (key: string, id?: string) =>
  `/rest/api/3/issue/${encodeURIComponent(key)}/worklog${id ? `/${encodeURIComponent(id)}` : ''}`

const commentPath = (key: string, id?: string) =>
  `/rest/api/3/issue/${encodeURIComponent(key)}/comment${id ? `/${encodeURIComponent(id)}` : ''}`

async function removeComment(site: string, auth: string, key: string, id: string): Promise<void> {
  try {
    await jiraFetch(site, auth, commentPath(key, id), { method: 'DELETE' })
  } catch (error) {
    if (!(error instanceof JiraError) || error.httpStatus !== 404) throw error
  }
}

/**
 * El comentario con la nota: se crea, se edita o se borra (sin nota). Devuelve
 * su id (null = sin comentario).
 */
async function pushComment(site: string, auth: string, slip: Slip, previous: Slip | null): Promise<string | null> {
  const body = commentBody(slip.start_at, slip.minutes, slip.note)
  const oldId = previous?.jira_comment_id ?? null
  const sameTask = previous?.task_key === slip.task_key
  if (!body) {
    if (previous && oldId) await removeComment(site, auth, previous.task_key, oldId)
    return null
  }
  if (previous && oldId && sameTask) {
    try {
      await jiraFetch(site, auth, commentPath(slip.task_key, oldId), { method: 'PUT', body: JSON.stringify(body) })
      return oldId
    } catch (error) {
      // Lo borraron en Jira: se publica de nuevo.
      if (!(error instanceof JiraError) || error.httpStatus !== 404) throw error
    }
  } else if (previous && oldId) {
    await removeComment(site, auth, previous.task_key, oldId)
  }
  return commentId(await jiraFetch(site, auth, commentPath(slip.task_key), { method: 'POST', body: JSON.stringify(body) }))
}

async function removeWorklog(site: string, auth: string, key: string, id: string): Promise<void> {
  try {
    await jiraFetch(site, auth, worklogPath(key, id), { method: 'DELETE' }, describeWorklogError)
  } catch (error) {
    // Ya no estaba en Jira: no hay nada que borrar.
    if (!(error instanceof JiraError) || error.httpStatus !== 404) throw error
  }
}

/** Crea o cambia el registro de tiempo en Jira. Devuelve su id. */
async function pushWorklog(site: string, auth: string, slip: Slip, previous: Slip | null): Promise<string | null> {
  const body = JSON.stringify(worklogBody(slip.start_at, slip.minutes, slip.note))
  const oldId = previous?.jira_worklog_id ?? null
  if (previous && oldId && previous.task_key === slip.task_key) {
    try {
      await jiraFetch(site, auth, worklogPath(slip.task_key, oldId), { method: 'PUT', body }, describeWorklogError)
      return oldId
    } catch (error) {
      // Lo borraron en Jira: se crea de nuevo.
      if (!(error instanceof JiraError) || error.httpStatus !== 404) throw error
    }
  } else if (previous && oldId) {
    // Cambió de tarea: se quita de la anterior.
    await removeWorklog(site, auth, previous.task_key, oldId)
  }
  const created = await jiraFetch(site, auth, worklogPath(slip.task_key), { method: 'POST', body }, describeWorklogError)
  return worklogId(created)
}

async function saveSlip(
  service: Service,
  site: string,
  auth: string,
  userId: string,
  body: Record<string, unknown>,
  reportToken: (error: JiraError) => Promise<void>,
): Promise<{ slip: Slip }> {
  const slipId = optionalId(body.slip_id)
  const blockId = optionalId(body.block_id)
  const key = typeof body.task_key === 'string' ? body.task_key : ''
  const startAt = typeof body.start_at === 'string' ? body.start_at : ''
  const minutes = body.minutes
  if (!KEY_PATTERN.test(key) || Number.isNaN(Date.parse(startAt))) throw new HttpError(400, 'Datos no válidos.')
  if (typeof minutes !== 'number' || !Number.isInteger(minutes)) throw new HttpError(400, 'Datos no válidos.')
  const title = typeof body.task_title === 'string' ? body.task_title : null
  const note = typeof body.note === 'string' ? body.note : null

  // Cómo estaba antes (para saber si ya tenía registro en Jira).
  let previous: Slip | null = null
  if (slipId !== null || blockId !== null) {
    const query = service.from('flock_slips').select(SLIP_COLUMNS).eq('user_id', userId)
    const { data, error } = await (slipId !== null ? query.eq('id', slipId) : query.eq('block_id', blockId!)).maybeSingle()
    if (error) throw error
    if (slipId !== null && !data) throw new HttpError(404, 'Ese registro ya no existe.')
    previous = data as Slip | null
  }

  const { data: saved, error: putError } = await service
    .rpc('flock_slip_put', {
      p_user_id: userId,
      p_slip_id: slipId,
      p_block_id: blockId,
      p_task_key: key,
      p_task_title: title,
      p_start_at: new Date(startAt).toISOString(),
      p_minutes: minutes,
      p_note: note,
    })
    .single()
  if (putError) throw rpcError(putError)
  const slip = saved as Slip

  let worklog = slip.jira_worklog_id
  let comment = slip.jira_comment_id
  let jiraError: string | null = null
  try {
    worklog = await pushWorklog(site, auth, slip, previous)
    comment = await pushComment(site, auth, slip, previous)
  } catch (error) {
    if (!(error instanceof JiraError)) throw error
    await reportToken(error)
    jiraError = error.message
  }
  const { error: markError } = await service.rpc('flock_slip_jira', {
    p_user_id: userId,
    p_slip_id: slip.id,
    p_worklog_id: worklog,
    p_error: jiraError,
    p_comment_id: comment,
  })
  if (markError) throw markError
  return { slip: { ...slip, jira_worklog_id: worklog, jira_comment_id: comment, jira_error: jiraError } }
}

async function deleteSlip(
  service: Service,
  site: string,
  auth: string,
  userId: string,
  body: Record<string, unknown>,
  reportToken: (error: JiraError) => Promise<void>,
): Promise<{ deleted: boolean; jira_error: string | null }> {
  const slipId = optionalId(body.slip_id)
  if (slipId === null) throw new HttpError(400, 'Datos no válidos.')
  const { data, error } = await service.rpc('flock_slip_remove', { p_user_id: userId, p_slip_id: slipId })
  if (error) throw error
  const slip = (data as Slip[] | null)?.[0]
  if (!slip) return { deleted: false, jira_error: null }
  try {
    if (slip.jira_worklog_id) await removeWorklog(site, auth, slip.task_key, slip.jira_worklog_id)
    if (slip.jira_comment_id) await removeComment(site, auth, slip.task_key, slip.jira_comment_id)
    return { deleted: true, jira_error: null }
  } catch (error) {
    if (!(error instanceof JiraError)) throw error
    await reportToken(error)
    // El Slip ya se borró en la app; lo de Jira queda y se avisa.
    return {
      deleted: true,
      jira_error: `${error.message} El registro de tiempo o el comentario siguen en Jira: bórrelos allí.`,
    }
  }
}

async function closeTask(site: string, auth: string, key: string): Promise<{ status: string }> {
  const path = `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`
  const options = await jiraFetch(site, auth, `${path}?expand=transitions.fields`)
  const transition = pickCloseTransition(options)
  if (!transition) {
    throw new HttpError(
      409,
      'Jira no permite cerrar esta tarea desde FLOCK (no hay un paso directo a terminada o pide datos). Ciérrela en Jira.',
      'sin_transicion',
    )
  }
  await jiraFetch(site, auth, path, { method: 'POST', body: JSON.stringify({ transition: { id: transition.id } }) })
  return { status: transition.status }
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin')
  const cors = corsHeaders(origin)
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  if (origin && !ALLOWED_ORIGINS.includes(origin)) return json(403, { error: 'Origen no permitido.' })
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json(405, { error: 'Método no permitido.' })

  try {
    const url = Deno.env.get('SUPABASE_URL')
    if (!url) throw new Error('Falta SUPABASE_URL en el entorno de la función.')

    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    if (!token) throw new HttpError(401, 'Sesión no válida. Inicie sesión de nuevo.')

    const caller = createClient(url, readKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'), {
      ...clientOptions,
      global: { headers: { Authorization: `Bearer ${token}` } },
    })
    const { data: userData, error: userError } = await caller.auth.getUser(token)
    if (userError || !userData.user) throw new HttpError(401, 'Sesión no válida. Inicie sesión de nuevo.')
    const userId = userData.user.id

    const body = await req.json().catch(() => null)
    const action = body && typeof body === 'object' ? body.action : null
    if (!['tasks', 'slip_save', 'slip_delete', 'close_task'].includes(action)) throw new HttpError(400, 'Acción no válida.')

    const service = createClient(url, readKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), clientOptions)

    // Solo devuelve algo si el usuario está activo y tiene FLOCK.
    const { data: creds, error: credsError } = await service.rpc('flock_jira_credentials', { p_user_id: userId })
    if (credsError) throw credsError
    const cred = (creds as { site: string; email: string; token: string }[] | null)?.[0]
    if (!cred) {
      const { data: hasAccess, error: accessError } = await service.rpc('flock_user_has_access', { p_user_id: userId })
      if (accessError) throw accessError
      if (!hasAccess) throw new HttpError(403, 'No tiene acceso a FLOCK.')
      throw new HttpError(409, 'Todavía no conectó su cuenta de Jira.', 'sin_conexion')
    }
    if (!SITE_PATTERN.test(cred.site)) throw new HttpError(409, 'El sitio de Jira guardado no es válido.', 'sin_conexion')

    const auth = basicAuth(cred.email, cred.token)
    const report = (status: ConnectionStatus, detail: string | null, accountName: string | null) =>
      service.rpc('flock_jira_report', {
        p_user_id: userId,
        p_status: status,
        p_detail: detail,
        p_account_name: accountName,
      })
    // Un token vencido se ve también al escribir: queda en "Conexión con Jira".
    const reportToken = async (error: JiraError) => {
      if (error.connection === 'token_invalido') await report(error.connection, error.message, null)
    }

    if (action === 'slip_save') return json(200, await saveSlip(service, cred.site, auth, userId, body, reportToken))
    if (action === 'slip_delete') return json(200, await deleteSlip(service, cred.site, auth, userId, body, reportToken))
    if (action === 'close_task') {
      const key = typeof body.task_key === 'string' ? body.task_key : ''
      if (!KEY_PATTERN.test(key)) throw new HttpError(400, 'Tarea no válida.')
      try {
        return json(200, await closeTask(cred.site, auth, key))
      } catch (error) {
        if (error instanceof JiraError) {
          await reportToken(error)
          return json(502, { error: error.message, code: error.connection })
        }
        throw error
      }
    }

    try {
      const [me, result] = await Promise.all([
        jiraFetch(cred.site, auth, '/rest/api/3/myself') as Promise<{ displayName?: string }>,
        loadTasks(cred.site, auth),
      ])
      const accountName = typeof me?.displayName === 'string' ? me.displayName : null
      await report('ok', null, accountName)
      return json(200, {
        account: { name: accountName, email: cred.email, site: cred.site },
        tasks: result.tasks,
        truncated: result.truncated,
        fetchedAt: new Date().toISOString(),
      })
    } catch (error) {
      if (error instanceof JiraError) {
        await report(error.connection, error.message, null)
        return json(502, { error: error.message, code: error.connection })
      }
      throw error
    }
  } catch (error) {
    if (error instanceof HttpError) return json(error.status, { error: error.message, code: error.code })
    console.error(error)
    return json(500, { error: 'Error interno. Intente de nuevo.' })
  }
})
