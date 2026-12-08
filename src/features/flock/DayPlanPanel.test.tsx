import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fromCostaRica, todayKey, weekday } from '../../lib/dates'
import { fakeAuth, fakeProfile, renderWithAuth } from '../../test/fakeAuth'
import { fetchTasks, getJiraConnection, invokeFlock, type JiraConnection, type TasksResult } from './api'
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
import { listSlips, type Slip } from './slips'
import type { JiraTask } from './tasks'
import { TasksPage } from './TasksPage'

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getJiraConnection: vi.fn(),
  fetchTasks: vi.fn(),
  invokeFlock: vi.fn(),
}))
vi.mock('./slips', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./slips')>()),
  listSlips: vi.fn(),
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
const slip = (id: number, overrides: Partial<Slip> = {}): Slip => ({
  id,
  block_id: 1,
  task_key: 'LEG-1',
  task_title: 'Revisar contrato',
  start_at: fromCostaRica(today, 480),
  minutes: 60,
  note: null,
  jira_worklog_id: '10042',
  jira_error: null,
  outlook_id: null,
  ...overrides,
})
/** Lo que responde la Edge Function: guarda el Slip tal como llega (id 50) y lo copia a Jira. */
function fakeFlock(body: Record<string, unknown>) {
  if (body.action === 'slip_save') {
    const { action: _action, slip_id, ...rest } = body
    return Promise.resolve({ slip: slip((slip_id as number) ?? 50, { note: null, ...(rest as Partial<Slip>) }) })
  }
  if (body.action === 'slip_delete') return Promise.resolve({ deleted: true, jira_error: null })
  if (body.action === 'close_task') return Promise.resolve({ status: 'Listo' })
  return Promise.reject(new Error('acción inesperada'))
}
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
  vi.mocked(listSlips).mockReset().mockResolvedValue([])
  vi.mocked(invokeFlock).mockReset().mockImplementation((body) => fakeFlock(body) as never)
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
    // Cumplido registra el trabajo con la hora y los minutos del bloque (y lo copia a Jira).
    expect(invokeFlock).toHaveBeenCalledWith(
      {
        action: 'slip_save',
        block_id: 1,
        task_key: 'LEG-1',
        task_title: 'Revisar contrato',
        start_at: fromCostaRica(today, 480),
        minutes: 60,
      },
      expect.any(String),
    )
    expect(await within(item).findByText('Trabajo registrado: 1 h desde 8:00 a. m. · en Jira')).toBeInTheDocument()
    await userEvent.click(done)
    expect(setBlockStatus).toHaveBeenLastCalledWith(1, 'planeado')
    expect(done).toHaveAttribute('aria-pressed', 'false')
    // Desmarcarlo borra lo registrado (fue un error).
    expect(invokeFlock).toHaveBeenLastCalledWith({ action: 'slip_delete', slip_id: 50 }, expect.any(String))
    expect(within(item).queryByText(/Trabajo registrado/)).not.toBeInTheDocument()
  })

  it('si Jira no acepta el registro, queda guardado con el aviso y se puede reintentar', async () => {
    vi.mocked(invokeFlock).mockImplementation(((body: Record<string, unknown>) =>
      fakeFlock(body).then((r) =>
        'slip' in (r as object) ? { slip: { ...(r as { slip: Slip }).slip, jira_worklog_id: null, jira_error: 'Jira no aceptó.' } } : r,
      )) as never)
    renderPlan()
    const item = (await screen.findByText('Revisar contrato')).closest('li')!
    await userEvent.click(within(item).getByRole('button', { name: 'Cumplido' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Se registró el trabajo, pero no se copió a Jira: Jira no aceptó.')
    expect(within(item).getByText(/no se copió a Jira/)).toBeInTheDocument()
    vi.mocked(invokeFlock).mockImplementation((body) => fakeFlock(body) as never)
    await userEvent.click(within(item).getByRole('button', { name: 'Reintentar' }))
    expect(invokeFlock).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'slip_save', slip_id: 50 }), expect.any(String))
    expect(await within(item).findByText(/· en Jira$/)).toBeInTheDocument()
  })

  it('ajusta el trabajo registrado de un bloque cumplido', async () => {
    vi.mocked(listPlanBlocks).mockResolvedValue([{ ...block(1, 'LEG-1', 480, 65), status: 'cumplido' }])
    vi.mocked(listSlips).mockResolvedValue([slip(8)])
    renderPlan()
    const item = (await screen.findByText('Revisar contrato')).closest('li')!
    await userEvent.click(within(item).getByRole('button', { name: 'Ajustar' }))
    const dialog = await screen.findByRole('dialog', { name: 'Ajustar trabajo registrado' })
    const minutes = within(dialog).getByLabelText('Minutos')
    await userEvent.clear(minutes)
    await userEvent.type(minutes, '45')
    await userEvent.type(within(dialog).getByLabelText('Nota (opcional)'), 'Borrador listo')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    expect(invokeFlock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'slip_save', slip_id: 8, block_id: 1, minutes: 45, note: 'Borrador listo' }),
      expect.any(String),
    )
    expect(await within(item).findByText('Trabajo registrado: 45 min desde 8:00 a. m. · en Jira')).toBeInTheDocument()
  })

  it('pregunta si la tarea quedó terminada y la cierra en Jira solo si se confirma', async () => {
    vi.mocked(listPlanBlocks).mockResolvedValue([{ ...block(1, 'LEG-1', 480, 65), status: 'cumplido' }])
    vi.mocked(listSlips).mockResolvedValue([slip(8)])
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPlan()
    const item = (await screen.findByText('Revisar contrato')).closest('li')!
    expect(within(item).getByText('¿La tarea quedó terminada?')).toBeInTheDocument()
    await userEvent.click(within(item).getByRole('button', { name: 'Cerrar en Jira' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('¿Cerrar LEG-1 en Jira?'))
    expect(invokeFlock).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'close_task' }), expect.any(String))
    confirm.mockReturnValue(true)
    await userEvent.click(within(item).getByRole('button', { name: 'Cerrar en Jira' }))
    expect(invokeFlock).toHaveBeenCalledWith({ action: 'close_task', task_key: 'LEG-1' }, expect.any(String))
    expect(await screen.findByRole('status')).toHaveTextContent('LEG-1 quedó en "Listo" en Jira.')
    // Vuelve a consultar las tareas (la cerrada ya no aparece).
    expect(fetchTasks).toHaveBeenCalledTimes(2)
    confirm.mockRestore()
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
    // Avisos diarios: sin aviso de inicio y el de cierre a las 5:30 p. m.
    expect(within(dialog).getByLabelText('Hora del aviso de inicio')).toHaveValue('9:00 a. m.')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Al empezar el día' }))
    expect(within(dialog).queryByLabelText('Hora del aviso de inicio')).not.toBeInTheDocument()
    const closing = within(dialog).getByLabelText('Hora del aviso de cierre')
    await userEvent.clear(closing)
    await userEvent.type(closing, '5:30 pm{Enter}')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar horario' }))
    expect(saveSettings).toHaveBeenCalledWith(
      {
        ...everyDay,
        workdays: [0, 1, 2, 3, 4, 5],
        reserve_pct: 40,
        write_outlook: true,
        notify_start: null,
        notify_end: 17 * 60 + 30,
      },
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

describe('Trabajo registrado (FLOCK)', () => {
  function renderWork() {
    return renderWithAuth(
      [{ path: '/tareas', element: <TasksPage /> }],
      '/tareas?vista=trabajo',
      fakeAuth({ status: 'signedIn', profile }),
    )
  }

  it('muestra lo registrado en la semana con los totales', async () => {
    vi.mocked(listSlips).mockResolvedValue([
      slip(8),
      slip(9, { block_id: null, task_key: 'OPS-2', task_title: 'Pagar patentes', start_at: fromCostaRica(today, 600), minutes: 30, note: 'Llamada al banco', jira_worklog_id: null, jira_error: 'Jira no aceptó.' }),
    ])
    renderWork()
    expect((await screen.findByText('registradas en la semana')).closest('p')).toHaveTextContent('1 h 30 min')
    // El día también lleva su total.
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('1 h 30 min')
    expect(screen.getByText('Llamada al banco')).toBeInTheDocument()
    expect(screen.getByText('Registrado a mano')).toBeInTheDocument()
    expect(screen.getByText('No se copió a Jira')).toHaveAttribute('title', 'Jira no aceptó.')
    expect(screen.getByRole('link', { name: /Pagar patentes/ })).toHaveAttribute('href', 'https://gem.atlassian.net/browse/OPS-2')
  })

  it('registra trabajo a mano en una tarea abierta', async () => {
    renderWork()
    expect(await screen.findByText('Sin trabajo registrado esta semana')).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Registrar trabajo' }))
    const dialog = await screen.findByRole('dialog', { name: 'Registrar trabajo' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Elija la tarea.')
    await userEvent.selectOptions(within(dialog).getByLabelText('Tarea'), 'OPS-2')
    const minutes = within(dialog).getByLabelText('Minutos')
    await userEvent.clear(minutes)
    await userEvent.type(minutes, '30')
    await userEvent.type(within(dialog).getByLabelText('Nota (opcional)'), 'Llamada al banco')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    expect(invokeFlock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'slip_save',
        block_id: null,
        task_key: 'OPS-2',
        task_title: 'Pagar patentes',
        minutes: 30,
        note: 'Llamada al banco',
      }),
      expect.any(String),
    )
    expect(await screen.findByRole('status')).toHaveTextContent('Trabajo registrado y copiado a Jira.')
  })

  it('no acepta minutos fuera de rango', async () => {
    renderWork()
    await userEvent.click(await screen.findByRole('button', { name: 'Registrar trabajo' }))
    const dialog = await screen.findByRole('dialog', { name: 'Registrar trabajo' })
    await userEvent.selectOptions(within(dialog).getByLabelText('Tarea'), 'OPS-2')
    const minutes = within(dialog).getByLabelText('Minutos')
    await userEvent.clear(minutes)
    await userEvent.type(minutes, '2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Los minutos deben estar entre 5 y 720.')
    expect(invokeFlock).not.toHaveBeenCalled()
  })

  it('borra un registro con confirmación', async () => {
    vi.mocked(listSlips).mockResolvedValueOnce([slip(8)]).mockResolvedValue([])
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderWork()
    await userEvent.click(await screen.findByRole('button', { name: 'Ajustar' }))
    const dialog = await screen.findByRole('dialog', { name: 'Ajustar trabajo registrado' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Borrar' }))
    expect(invokeFlock).toHaveBeenCalledWith({ action: 'slip_delete', slip_id: 8 }, expect.any(String))
    expect(await screen.findByRole('status')).toHaveTextContent('Registro borrado.')
    expect(await screen.findByText('Sin trabajo registrado esta semana')).toBeInTheDocument()
    confirm.mockRestore()
  })
})
