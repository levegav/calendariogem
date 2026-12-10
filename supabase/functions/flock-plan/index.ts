// Edge Function de FLOCK (fase 19): arma sola el plan del día, 15 minutos antes
// de la hora de entrada de cada persona.
//
// * La llama pg_cron (private.request_flock_auto_plan) cada minuto, solo si
//   alguien necesita su plan. Autenticación: cabecera x-plan-token = secreto
//   FLOCK_PLAN_TOKEN (el mismo valor está en Vault como flock_plan_token).
// * Toma a esas personas (flock_auto_plan_claim), trae sus tareas abiertas de
//   Jira con su token guardado y calcula el plan con las mismas reglas de la app
//   (_shared/planner.ts). Lo guarda con flock_auto_save_plan; el agente de la VM
//   lo escribe en Outlook si la persona lo tiene activado.
// * Si Jira falla, lo informa (flock_auto_plan_result) y se reintenta más tarde.
//   Las tareas no se guardan: solo los bloques, como cuando lo arma la app.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import { basicAuth, JiraError, loadTasks, SITE_PATTERN } from '../flock-jira/jira.ts'
import { planForUser, type Outcome, type PlanContext } from './run.ts'

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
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

/** Comparación en tiempo constante (el token no se adivina midiendo tiempos). */
function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  if (x.length !== y.length) return false
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}

Deno.serve(async (req) => {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })

  // Solo la llama pg_cron, nunca un navegador.
  if (req.headers.get('Origin')) return json(403, { error: 'Origen no permitido.' })
  if (req.method !== 'POST') return json(405, { error: 'Método no permitido.' })

  try {
    const expected = Deno.env.get('FLOCK_PLAN_TOKEN')
    const token = req.headers.get('x-plan-token') ?? ''
    if (!expected || !token || !sameSecret(token, expected)) throw new HttpError(401, 'Token no válido.')

    const url = Deno.env.get('SUPABASE_URL')
    if (!url) throw new Error('Falta SUPABASE_URL en el entorno de la función.')
    const db = createClient(url, readKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { persistSession: false, autoRefreshToken: false },
    })

    const { data: claimed, error: claimError } = await db.rpc('flock_auto_plan_claim')
    if (claimError) throw claimError

    const deps = {
      async context(userId: string, date: string): Promise<PlanContext> {
        const { data, error } = await db.rpc('flock_auto_plan_context', { p_user_id: userId, p_date: date })
        if (error) throw error
        return data as PlanContext
      },
      async tasks(userId: string) {
        const { data, error } = await db.rpc('flock_jira_credentials', { p_user_id: userId })
        if (error) throw error
        const cred = (data as { site: string; email: string; token: string }[] | null)?.[0]
        if (!cred || !SITE_PATTERN.test(cred.site)) return null
        try {
          const { tasks } = await loadTasks(cred.site, basicAuth(cred.email, cred.token))
          await db.rpc('flock_jira_report', { p_user_id: userId, p_status: 'ok', p_detail: null, p_account_name: null })
          return tasks
        } catch (error) {
          // Queda en "Conexión con Jira", como cuando la app no puede consultar.
          if (error instanceof JiraError) {
            await db.rpc('flock_jira_report', {
              p_user_id: userId,
              p_status: error.connection,
              p_detail: error.message,
              p_account_name: null,
            })
          }
          throw error
        }
      },
      async save(userId: string, date: string, blocks: unknown[], dropKeys: string[]) {
        const { data, error } = await db.rpc('flock_auto_save_plan', {
          p_user_id: userId,
          p_date: date,
          p_blocks: blocks,
          p_drop_keys: dropKeys.length > 0 ? dropKeys : null,
        })
        if (error) throw error
        return data === true
      },
      async result(userId: string, date: string, failure: 'jira' | 'token' | null) {
        const { error } = await db.rpc('flock_auto_plan_result', { p_user_id: userId, p_date: date, p_error: failure })
        if (error) throw error
      },
    }

    // Una persona a la vez: son pocas y así no se satura Jira.
    const outcomes: Record<string, number> = {}
    for (const row of (claimed ?? []) as { user_id: string; plan_date: string }[]) {
      let outcome: Outcome | 'error'
      try {
        outcome = await planForUser(deps, row.user_id, row.plan_date, new Date())
      } catch (error) {
        // Error inesperado: cuenta como falla y se reintenta en 5 minutos.
        console.error('flock-plan', row.user_id, error)
        await deps.result(row.user_id, row.plan_date, 'jira').catch((e) => console.error('flock-plan result', e))
        outcome = 'error'
      }
      outcomes[outcome] = (outcomes[outcome] ?? 0) + 1
    }
    return json(200, { ok: true, outcomes })
  } catch (error) {
    if (error instanceof HttpError) return json(error.status, { error: error.message })
    console.error(error)
    return json(500, { error: 'Error interno.' })
  }
})
