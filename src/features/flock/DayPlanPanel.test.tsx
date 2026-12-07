import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fromCostaRica, todayKey, weekday } from '../../lib/dates'
import { fakeAuth, fakeProfile, renderWithAuth } from '../../test/fakeAuth'
import { fetchTasks, getJiraConnection, type JiraConnection, type TasksResult } from './api'
import {
  ensureTodayPlan,
  getPlanDay,
  getSettings,
  listDayMeetings,
  listMissedBlocks,
  listPlanBlocks,
  recalculateToday,
  saveSettings,
  setBlockStatus,
  type PlanBlock,
} from './plan'
import { DEFAULT_SETTINGS } from './planner'
import type { JiraTask } from './tasks'
import { TasksPage } from './TasksPage'

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getJiraConnection: vi.fn(),
  fetchTasks: vi.fn(),
}))
vi.mock('./plan', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./plan')>()),
  ensureTodayPlan: vi.fn(),
  getPlanDay: vi.fn(),
  getSettings: vi.fn(),
  listDayMeetings: vi.fn(),
  listMissedBlocks: vi.fn(),
  listPlanBlocks: vi.fn(),
  recalculateToday: vi.fn(),
  saveSettings: vi.fn(),
  setBlockStatus: vi.fn(),
}))

const connection: JiraConnection = {
  site: 'https://gem.atlassian.net',
  email: 'piloto@gem.com',
  status: 'ok',
  status_detail: null,
  account_name: 'Piloto GEM',
  checked_at: '2026-12-03T15:00:00Z',
  updated_at: '2026-12-03T15:00:00Z',
}

function task(key: string, overrides: Partial<JiraTask> = {}): JiraTask {
  return {
    key,
    summary: `Tarea ${key}`,
    url: `https://gem.atlassian.net/browse/${key}`,
    project: { key: 'LEG', name: 'Legal' },
    status: { name: 'Por hacer', category: 'new' },
    priority: { name: 'Medium', rank: 3 },
    issueType: 'Tarea',
    dueDate: null,
    updated: null,
    ...overrides,
  }
}

const result: TasksResult = {
  account: { name: 'Piloto GEM', email: 'piloto@gem.com', site: 'https://gem.atlassian.net' },
  tasks: [
    task('LEG-1', { summary: 'Revisar contrato', dueDate: '2020-01-01' }),
    task('OPS-2', { summary: 'Pagar patentes', project: { key: 'OPS', name: 'Operaciones' } }),
  ],
  truncated: false,
  fetchedAt: '2026-12-03T15:30:00Z',
}

const today = todayKey()
const emptyPlan = { workday: true, dayOff: false, freeMinutes: 0, budgetMinutes: 0, blocks: [], pending: [] }
const block = (id: number, key: string, minutes: number, score: number): PlanBlock => ({
  id,
  plan_date: today,
  task_key: key,
  start_at: fromCostaRica(today, minutes),
  minutes: 60,
  score,
  status: 'planeado',
})
// Todos los días laborales: la prueba no depende del día en que corra.
const everyDay = { ...DEFAULT_SETTINGS, workdays: [0, 1, 2, 3, 4, 5, 6] }
const profile = fakeProfile({ flock_access: true })

function renderPlan() {
  return renderWithAuth(
    [{ path: '/tareas', element: <TasksPage /> }],
    '/tareas?vista=plan',
    fakeAuth({ status: 'signedIn', profile }),
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.mocked(getJiraConnection).mockReset().mockResolvedValue(connection)
  vi.mocked(fetchTasks).mockReset().mockResolvedValue(result)
  vi.mocked(ensureTodayPlan).mockReset().mockResolvedValue(true)
  vi.mocked(getSettings).mockReset().mockResolvedValue(everyDay)
  vi.mocked(listPlanBlocks).mockReset().mockResolvedValue([block(1, 'LEG-1', 480, 65), block(2, 'LIT-9', 540, 30)])
  vi.mocked(listDayMeetings).mockReset().mockResolvedValue([])
  vi.mocked(listMissedBlocks).mockReset().mockResolvedValue([])
  vi.mocked(getPlanDay).mockReset().mockResolvedValue({ created_at: '2026-12-07T14:05:00Z', recalculated_at: null, complete: true })
  vi.mocked(recalculateToday).mockReset().mockResolvedValue({ plan: emptyPlan, moved: [], unplaced: [] })
  vi.mocked(saveSettings).mockReset().mockResolvedValue(undefined)
  vi.mocked(setBlockStatus).mockReset().mockResolvedValue(undefined)
})

describe('Plan del día (FLOCK)', () => {
  it('arma el plan con las tareas y muestra bloques, porqué y lo que queda para otros días', async () => {
    renderPlan()
    expect(await screen.findByRole('link', { name: /Revisar contrato/ })).toHaveAttribute(
      'href',
      'https://gem.atlassian.net/browse/LEG-1',
    )
    expect(ensureTodayPlan).toHaveBeenCalledWith(result.tasks, profile.id)
    // El porqué del puntaje queda al pasar el mouse por la clave (no ocupa espacio).
    expect(screen.getAllByText('LEG-1')[0]).toHaveAttribute('title', 'Puntaje: Vencida 50 + Prioridad Medium 15 = 65')
    expect(screen.getByText('Ya no está abierta en Jira (o ya no está asignada a usted).')).toBeInTheDocument()

    const summary = screen.getByLabelText('Resumen del día')
    expect(summary).toHaveTextContent('8 hlibres')
    expect(summary).toHaveTextContent('2 hplaneadas (meta 4 h)')
    expect(summary).toHaveTextContent('6 hde reserva (50 %)')

    const pending = screen.getByRole('region', { name: 'Para otros días' })
    expect(within(pending).getByText('Pagar patentes')).toBeInTheDocument()
    expect(within(pending).queryByText('Revisar contrato')).not.toBeInTheDocument()
  })

  it('cuenta las veces que una tarea no se cumplió', async () => {
    // LEG-1 ya no se cumplió una vez otro día.
    vi.mocked(listMissedBlocks).mockResolvedValue([{ id: 99, task_key: 'LEG-1', start_at: '2026-01-05T15:00:00Z' }])
    renderPlan()
    const item = (await screen.findByText('Revisar contrato')).closest('li')!
    expect(within(item).getByText('No se ha cumplido 1 vez')).toBeInTheDocument()
    await userEvent.click(within(item).getByRole('button', { name: 'No cumplido' }))
    expect(setBlockStatus).toHaveBeenCalledWith(1, 'no_cumplido')
    expect(within(item).getByText('No cumplido · 2.ª vez')).toBeInTheDocument()
    // Queda inactivo: solo se puede confirmar que al final sí se cumplió.
    expect(within(item).queryByRole('button', { name: 'Cumplido' })).not.toBeInTheDocument()
    await userEvent.click(within(item).getByRole('button', { name: 'Sí se cumplió' }))
    expect(setBlockStatus).toHaveBeenLastCalledWith(1, 'cumplido')
    expect(within(item).queryByText(/No cumplido ·/)).not.toBeInTheDocument()
    // Ya confirmado: solo No cumplido, por si fue un error (Recalcular queda solo arriba).
    expect(within(item).queryByRole('button', { name: 'Cumplido' })).not.toBeInTheDocument()
    expect(within(item).queryByRole('button', { name: /Recalcular/ })).not.toBeInTheDocument()
    await userEvent.click(within(item).getByRole('button', { name: 'No cumplido' }))
    expect(setBlockStatus).toHaveBeenLastCalledWith(1, 'no_cumplido')
    expect(within(item).getByText('No cumplido · 2.ª vez')).toBeInTheDocument()
    expect(within(item).getByRole('button', { name: 'Sí se cumplió' })).toBeInTheDocument()
    expect(within(item).queryByRole('button', { name: /Recalcular/ })).not.toBeInTheDocument()
  })

  it('si un bloque inactivo sí se cumplió y la tarea ya tenía otro más tarde, lo avisa', async () => {
    vi.mocked(listPlanBlocks).mockResolvedValue([
      { ...block(1, 'LEG-1', 480, 65), status: 'no_cumplido' },
      block(3, 'LEG-1', 660, 65),
    ])
    vi.mocked(listMissedBlocks).mockResolvedValue([{ id: 1, task_key: 'LEG-1', start_at: fromCostaRica(today, 480) }])
    renderPlan()
    await userEvent.click(await screen.findByRole('button', { name: 'Sí se cumplió' }))
    expect(setBlockStatus).toHaveBeenCalledWith(1, 'cumplido')
    expect(await screen.findByRole('status')).toHaveTextContent('Esta tarea ya tiene otro bloque más tarde')
    // En ese bloque solo queda No cumplido; se recalcula con el botón de arriba.
    const item = screen.getAllByRole('listitem').find((li) => li.textContent?.includes('8:00 a. m.'))!
    expect(within(item).queryByRole('button', { name: 'Cumplido' })).not.toBeInTheDocument()
    expect(within(item).getByRole('button', { name: 'No cumplido' })).toBeInTheDocument()
    expect(within(item).queryByRole('button', { name: /Recalcular/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Recalcular' }))
    expect(recalculateToday).toHaveBeenCalledWith(result.tasks, profile.id)
  })

  it('marca un bloque como cumplido y lo puede desmarcar', async () => {
    renderPlan()
    const item = (await screen.findByText('Revisar contrato')).closest('li')!
    const done = within(item).getByRole('button', { name: 'Cumplido' })
    await userEvent.click(done)
    expect(setBlockStatus).toHaveBeenCalledWith(1, 'cumplido')
    expect(done).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(done)
    expect(setBlockStatus).toHaveBeenLastCalledWith(1, 'planeado')
    expect(done).toHaveAttribute('aria-pressed', 'false')
  })

  it('recalcula el resto del día', async () => {
    renderPlan()
    await userEvent.click(await screen.findByRole('button', { name: 'Recalcular' }))
    expect(recalculateToday).toHaveBeenCalledWith(result.tasks, profile.id)
    expect(await screen.findByRole('status')).toHaveTextContent('Plan recalculado')
  })

  it('si al recalcular una tarea ya no cabe hoy, avisa a qué día y hora pasó', async () => {
    vi.mocked(recalculateToday).mockResolvedValue({
      plan: emptyPlan,
      moved: [{ task: result.tasks[1], date: '2026-12-08', start: 480 }],
      unplaced: [result.tasks[0]],
    })
    renderPlan()
    await userEvent.click(await screen.findByRole('button', { name: 'Recalcular' }))
    const notice = await screen.findByRole('status')
    expect(notice).toHaveTextContent('OPS-2 · Pagar patentes no cabía hoy: quedó para el martes 8 de diciembre a las 8:00 a. m.')
    expect(notice).toHaveTextContent('LEG-1 · Revisar contrato no cabe hoy ni en los próximos 5 días laborales.')
    expect(notice).not.toHaveTextContent('m..')
  })

  it('si Jira falla muestra el plan guardado con el título guardado y no lo recalcula', async () => {
    vi.mocked(listPlanBlocks).mockResolvedValue([{ ...block(1, 'LEG-1', 480, 65), task_title: 'Revisar contrato' }])
    vi.mocked(fetchTasks).mockRejectedValue(new Error('Jira caído'))
    renderPlan()
    expect(await screen.findByText(/se muestra el plan guardado/)).toBeInTheDocument()
    expect(ensureTodayPlan).not.toHaveBeenCalled()
    expect(screen.getAllByText('LEG-1').length).toBeGreaterThan(0)
    expect(screen.getByText('Revisar contrato')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Recalcular' })).toBeDisabled()
  })

  it('no hay plan en días que no son laborales', async () => {
    vi.mocked(getSettings).mockResolvedValue({ ...everyDay, workdays: everyDay.workdays.filter((d) => d !== weekday(today)) })
    renderPlan()
    expect(await screen.findByText('Hoy no es día laboral')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Recalcular' })).toBeDisabled()
  })

  it('guarda el horario', async () => {
    renderPlan()
    await userEvent.click(await screen.findByRole('button', { name: 'Horario' }))
    const dialog = await screen.findByRole('dialog', { name: 'Horario de FLOCK' })
    await userEvent.selectOptions(within(dialog).getByLabelText('Reserva para imprevistos'), '40')
    await userEvent.click(within(dialog).getByLabelText('Domingo'))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Escribir el plan en Outlook/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar horario' }))
    expect(saveSettings).toHaveBeenCalledWith(
      { ...everyDay, workdays: [0, 1, 2, 3, 4, 5], reserve_pct: 40, write_outlook: true },
      profile.id,
    )
    expect(await screen.findByRole('status')).toHaveTextContent('Horario guardado')
  })

  it('no deja guardar un horario sin días', async () => {
    vi.mocked(getSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, workdays: [weekday(today)] })
    renderPlan()
    await userEvent.click(await screen.findByRole('button', { name: 'Horario' }))
    const dialog = await screen.findByRole('dialog', { name: 'Horario de FLOCK' })
    const names = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
    await userEvent.click(within(dialog).getByLabelText(names[weekday(today)]))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar horario' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Elija al menos un día de trabajo.')
    expect(saveSettings).not.toHaveBeenCalled()
  })
})
