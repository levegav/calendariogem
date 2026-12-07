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

// FLOCK (fase 15): horario y plan del día por la API, con RLS real.
describe('plan del día', () => {
  /** Hoy en Costa Rica (AAAA-MM-DD) y una hora de hoy como instante. */
  const today = new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10)
  const at = (hhmm: string) => new Date(`${today}T${hhmm}:00-06:00`).toISOString()

  it('cada quien guarda y ve solo su horario y su plan; solo claves y horas', async () => {
    const piloto = await createSignedInUser(status, service, `plan.${uniqueSuffix()}`, 'user')
    const otro = await createSignedInUser(status, service, `plan.${uniqueSuffix()}`, 'user')
    const pilotoId = await userId(piloto)
    runLocalSql(
      `update public.profiles set flock_access = true where id in ('${pilotoId}', '${await userId(otro)}');`,
    )

    const { error: settingsError } = await piloto
      .from('flock_settings')
      .upsert({ user_id: pilotoId, reserve_pct: 40, block_minutes: 45 })
    expect(settingsError).toBeNull()

    const blocks = [
      { task_key: 'LIT-88', start_at: at('08:00'), minutes: 60, score: 95 },
      { task_key: 'LEG-214', start_at: at('09:00'), minutes: 45, score: 72 },
    ]
    const first = await piloto.rpc('flock_save_plan', { p_date: today, p_blocks: blocks })
    expect(first).toMatchObject({ data: true, error: null })
    const again = await piloto.rpc('flock_save_plan', { p_date: today, p_blocks: [] })
    expect(again.data).toBe(false)

    const { data: mine } = await piloto.from('flock_plan_blocks').select('task_key, minutes, status').order('start_at')
    expect(mine).toEqual([
      { task_key: 'LIT-88', minutes: 60, status: 'planeado' },
      { task_key: 'LEG-214', minutes: 45, status: 'planeado' },
    ])

    const { data: theirs } = await otro.from('flock_plan_blocks').select('id')
    expect(theirs).toEqual([])
    const { data: theirSettings } = await otro.from('flock_settings').select('user_id')
    expect(theirSettings).toEqual([])

    const { error: markError } = await piloto.from('flock_plan_blocks').update({ status: 'cumplido' }).eq('task_key', 'LIT-88')
    expect(markError).toBeNull()
    const { error: textError } = await piloto.rpc('flock_save_plan', {
      p_date: today,
      p_blocks: [{ task_key: 'Presentar escrito de contestación', start_at: at('15:00'), minutes: 60, score: 50 }],
      p_replace_from: at('14:00'),
    })
    expect(textError).not.toBeNull()
  }, 30_000)
})
