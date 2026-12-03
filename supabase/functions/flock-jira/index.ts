// Edge Function de FLOCK: consulta en vivo las tareas de Jira Cloud del usuario.
//
// * Solo para usuarios activos con FLOCK (profiles.flock_access).
// * El token de Jira se lee de Vault con service_role y nunca sale del servidor.
// * Las tareas NO se guardan: se devuelven y listo. Solo se guarda el estado de
//   la conexión (ok, token inválido, etc.) para mostrarlo en la app.
// * Solo lectura: únicamente GET /myself y POST /search/jql (búsqueda).

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import {
  basicAuth,
  describeHttpError,
  MAX_PAGES,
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
  constructor(public connection: ConnectionStatus, message: string) {
    super(message)
  }
}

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

async function jiraFetch(site: string, auth: string, path: string, init?: RequestInit): Promise<unknown> {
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
    const { status, message } = describeHttpError(response.status)
    throw new JiraError(status, message)
  }
  return response.json()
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
    if (!body || typeof body !== 'object' || body.action !== 'tasks') throw new HttpError(400, 'Acción no válida.')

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
