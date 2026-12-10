import { describe, expect, it } from 'vitest'
import { fromCostaRica } from '../_shared/dates.ts'
import { DEFAULT_SETTINGS } from '../_shared/planner.ts'
import { JiraError, type JiraTask } from '../flock-jira/jira.ts'
import { planForUser, type PlanContext, type PlanDeps } from './run.ts'

// Lunes 7 de diciembre de 2026; el servidor corre 15 minutos antes de las 8:00.
const MONDAY = '2026-12-07'
const BEFORE_START = new Date(fromCostaRica(MONDAY, 7 * 60 + 45))

function task(key: string, extra: Partial<JiraTask> = {}): JiraTask {
  return {
    key,
    summary: `Tarea ${key}`,
    url: `https://gem.atlassian.net/browse/${key}`,
    project: { key: 'LIT', name: 'Litigios' },
    status: { name: 'Por hacer', category: 'new' },
    priority: { name: 'High', rank: 2 },
    issueType: 'Tarea',
    dueDate: '2026-12-08',
    updated: '2026-12-06T10:00:00.000-0600',
    estimateMinutes: null,
    ...extra,
  }
}

function fakeDeps(context: Partial<PlanContext>, tasks: JiraTask[] | null | Error) {
  const calls = {
    saved: [] as { blocks: { task_key: string; task_title: string | null; start_at: string; minutes: number }[]; dropKeys: string[] }[],
    results: [] as ('jira' | 'token' | null)[],
  }
  const deps: PlanDeps = {
    context: async () => ({ settings: null, complete: null, blocks: [], busy: [], ...context }),
    tasks: async () => {
      if (tasks instanceof Error) throw tasks
      return tasks
    },
    save: async (_user, _date, blocks, dropKeys) => {
      calls.saved.push({ blocks: blocks as (typeof calls.saved)[number]['blocks'], dropKeys })
      return true
    },
    result: async (_user, _date, error) => {
      calls.results.push(error)
    },
  }
  return { deps, calls }
}

const at = (minutes: number) => fromCostaRica(MONDAY, minutes)

describe('planForUser (plan armado por el servidor)', () => {
  it('antes de la entrada arma el día completo, desde la hora de entrada', async () => {
    const { deps, calls } = fakeDeps({}, [task('LIT-1'), task('LIT-2'), task('LIT-3'), task('LIT-4'), task('LIT-5')])
    expect(await planForUser(deps, 'u1', MONDAY, BEFORE_START)).toBe('armado')
    const blocks = calls.saved[0].blocks
    expect(blocks[0].start_at).toBe(at(8 * 60))
    // 8 h libres con 50 % de reserva = 4 bloques de 60 min.
    expect(blocks.map((b) => b.minutes)).toEqual([60, 60, 60, 60])
    expect(blocks[0]).toMatchObject({ task_key: 'LIT-1', task_title: 'Tarea LIT-1' })
    expect(calls.results).toEqual([])
  })

  it('respeta las reuniones de Outlook y su margen', async () => {
    const meeting = {
      start_at: at(8 * 60),
      end_at: at(9 * 60),
      all_day: false,
      outlook: { is_cancelled: false, my_response: 'Accept', show_as: 'Busy' },
    }
    const { deps, calls } = fakeDeps({ busy: [meeting] }, [task('LIT-1')])
    await planForUser(deps, 'u1', MONDAY, BEFORE_START)
    expect(calls.saved[0].blocks[0].start_at).toBe(at(9 * 60 + 10))
  })

  it('usa el horario de la persona', async () => {
    const { deps, calls } = fakeDeps(
      { settings: { ...DEFAULT_SETTINGS, work_start: 7 * 60, lunch_start: null, lunch_end: null, block_minutes: 90 } },
      [task('LIT-1')],
    )
    await planForUser(deps, 'u1', MONDAY, BEFORE_START)
    // Ya pasó la entrada (7:00): planifica desde ahora (7:45).
    expect(calls.saved[0].blocks[0]).toMatchObject({ start_at: at(7 * 60 + 45), minutes: 90 })
  })

  it('si la app ya armó el plan, no hace nada', async () => {
    const { deps, calls } = fakeDeps({ complete: true }, [task('LIT-1')])
    expect(await planForUser(deps, 'u1', MONDAY, BEFORE_START)).toBe('ya_tenia')
    expect(calls.saved).toEqual([])
    expect(calls.results).toEqual([null])
  })

  it('respeta lo que Recalcular pasó a este día y quita lo de tareas ya cerradas', async () => {
    const carried = [
      { task_key: 'LIT-1', start_at: at(8 * 60), minutes: 60, status: 'planeado' },
      { task_key: 'LIT-9', start_at: at(10 * 60), minutes: 60, status: 'planeado' },
    ]
    const { deps, calls } = fakeDeps({ complete: false, blocks: carried }, [task('LIT-1'), task('LIT-2')])
    await planForUser(deps, 'u1', MONDAY, BEFORE_START)
    expect(calls.saved[0].dropKeys).toEqual(['LIT-9'])
    // LIT-1 ya tiene su bloque de las 8:00: el nuevo (LIT-2) va después.
    expect(calls.saved[0].blocks.map((b) => [b.task_key, b.start_at])).toEqual([['LIT-2', at(9 * 60)]])
  })

  it('Jira rechazó el token: avisa "token" y no guarda nada', async () => {
    const { deps, calls } = fakeDeps({}, new JiraError('token_invalido', 'Jira rechazó el token', 401))
    expect(await planForUser(deps, 'u1', MONDAY, BEFORE_START)).toBe('error_jira')
    expect(calls.saved).toEqual([])
    expect(calls.results).toEqual(['token'])
  })

  it('Jira no respondió: avisa "jira" para reintentar', async () => {
    const { deps, calls } = fakeDeps({}, new JiraError('error', 'No se pudo conectar con Jira.'))
    await planForUser(deps, 'u1', MONDAY, BEFORE_START)
    expect(calls.results).toEqual(['jira'])
  })

  it('sin conexión con Jira no arma nada', async () => {
    const { deps, calls } = fakeDeps({}, null)
    expect(await planForUser(deps, 'u1', MONDAY, BEFORE_START)).toBe('sin_conexion')
    expect(calls.saved).toEqual([])
  })

  it('un día que no es de trabajo no arma plan', async () => {
    const { deps, calls } = fakeDeps({ settings: { ...DEFAULT_SETTINGS, workdays: [1, 2, 3, 4] } }, [task('LIT-1')])
    expect(await planForUser(deps, 'u1', MONDAY, BEFORE_START)).toBe('sin_trabajo')
    expect(calls.saved).toEqual([])
  })

  it('fuera de la oficina todo el día: guarda un plan vacío', async () => {
    const oof = {
      start_at: at(0),
      end_at: at(0),
      all_day: true,
      outlook: { is_cancelled: false, my_response: null, show_as: 'OOF' },
    }
    const { deps, calls } = fakeDeps({ busy: [oof] }, [task('LIT-1')])
    expect(await planForUser(deps, 'u1', MONDAY, BEFORE_START)).toBe('armado')
    expect(calls.saved[0].blocks).toEqual([])
  })
})
