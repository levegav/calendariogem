// FLOCK (fase 14): la Edge Function flock-jira contra Supabase local.
// Requiere `npx supabase functions serve` corriendo. Consulta un sitio de Jira
// que no existe con un token falso: nunca usa credenciales reales.
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { createServiceClient, createSignedInUser, readLocalStatus, runLocalSql, uniqueSuffix } from './helpers.ts'

const status = readLocalStatus()
const service = createServiceClient(status)

async function invoke(client: SupabaseClient): Promise<{ status: number; body: { error?: string; code?: string } }> {
  const { data, error } = await client.functions.invoke('flock-jira', { body: { action: 'tasks' } })
  if (error instanceof FunctionsHttpError) {
    const response = error.context as Response
    return { status: response.status, body: (await response.json()) as { error?: string; code?: string } }
  }
  if (error) throw error
  return { status: 200, body: data }
}

async function userId(client: SupabaseClient): Promise<string> {
  const { data } = await client.auth.getUser()
  return data.user!.id
}

describe('flock-jira', () => {
  it('sin FLOCK no consulta; sin conexión lo dice; con un token falso informa el error de Jira', async () => {
    const client = await createSignedInUser(status, service, `flock.${uniqueSuffix()}`, 'user')

    const denied = await invoke(client)
    expect(denied.status).toBe(403)

    runLocalSql(`update public.profiles set flock_access = true where id = '${await userId(client)}';`)
    const missing = await invoke(client)
    expect(missing).toMatchObject({ status: 409, body: { code: 'sin_conexion' } })

    const { error: saveError } = await client.rpc('flock_save_jira', {
      p_site: `gem-flock-prueba-${uniqueSuffix()}`,
      p_email: 'prueba@example.com',
      p_token: 'ATATT3xFfGF0tokenfalsodeprueba000',
    })
    expect(saveError).toBeNull()

    const failed = await invoke(client)
    expect(failed.status).toBe(502)
    expect(['token_invalido', 'no_encontrado', 'error']).toContain(failed.body.code)
    expect(failed.body.error).toBeTruthy()

    const { data: connection } = await client.rpc('flock_jira_status')
    expect(connection[0]).toMatchObject({ status: failed.body.code, status_detail: failed.body.error })
    expect(connection[0].checked_at).not.toBeNull()
  }, 30_000)
})
