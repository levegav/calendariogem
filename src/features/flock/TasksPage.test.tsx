import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAuth, fakeProfile, renderWithAuth } from '../../test/fakeAuth'
import {
  deleteJiraConnection,
  fetchTasks,
  getJiraConnection,
  saveJiraConnection,
  TasksError,
  type JiraConnection,
  type TasksResult,
} from './api'
import { TasksPage } from './TasksPage'
import type { JiraTask } from './tasks'

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getJiraConnection: vi.fn(),
  saveJiraConnection: vi.fn(),
  deleteJiraConnection: vi.fn(),
  fetchTasks: vi.fn(),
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

function renderPage() {
  const profile = fakeProfile({ flock_access: true })
  return renderWithAuth([{ path: '/tareas', element: <TasksPage /> }], '/tareas', fakeAuth({ status: 'signedIn', profile }))
}

beforeEach(() => {
  vi.mocked(getJiraConnection).mockReset().mockResolvedValue(connection)
  vi.mocked(fetchTasks).mockReset().mockResolvedValue(result)
  vi.mocked(saveJiraConnection).mockReset().mockResolvedValue(undefined)
  vi.mocked(deleteJiraConnection).mockReset().mockResolvedValue(undefined)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

describe('TasksPage', () => {
  it('sin conexión pide el sitio, el correo y el token', async () => {
    vi.mocked(getJiraConnection).mockResolvedValueOnce(null).mockResolvedValue(connection)
    renderPage()
    await userEvent.type(await screen.findByLabelText('Sitio de Jira'), 'gem')
    await userEvent.type(screen.getByLabelText('Correo de Atlassian'), 'piloto@gem.com')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar y consultar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Pegue el API token completo')
    expect(saveJiraConnection).not.toHaveBeenCalled()

    await userEvent.type(screen.getByLabelText('API token'), 'ATATT3xFfGF0abcdefghijklmnop')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar y consultar' }))
    expect(saveJiraConnection).toHaveBeenCalledWith('https://gem.atlassian.net', 'piloto@gem.com', 'ATATT3xFfGF0abcdefghijklmnop')
    expect(await screen.findByText('Revisar contrato')).toBeInTheDocument()
    expect(fetchTasks).toHaveBeenCalledTimes(1)
  })

  it('muestra las tareas con el resumen, el vencimiento y el enlace a Jira', async () => {
    renderPage()
    const link = await screen.findByRole('link', { name: /Revisar contrato/ })
    expect(link).toHaveAttribute('href', 'https://gem.atlassian.net/browse/LEG-1')
    expect(link).toHaveAttribute('target', '_blank')
    expect(screen.getByText(/Piloto GEM · gem.atlassian.net/)).toBeInTheDocument()
    const summary = screen.getByLabelText('Resumen')
    expect(within(summary).getByText('tareas abiertas').previousSibling).toHaveTextContent('2')
    expect(within(summary).getByText('vencida').previousSibling).toHaveTextContent('1')
    expect(screen.getByText(/Venció hace/)).toBeInTheDocument()
    expect(screen.getByText('Sin fecha de vencimiento')).toBeInTheDocument()
  })

  it('busca y filtra por proyecto', async () => {
    renderPage()
    await screen.findByText('Revisar contrato')
    await userEvent.selectOptions(screen.getByLabelText('Proyecto'), 'OPS')
    expect(screen.queryByText('Revisar contrato')).not.toBeInTheDocument()
    expect(screen.getByText('Pagar patentes')).toBeInTheDocument()

    await userEvent.selectOptions(screen.getByLabelText('Proyecto'), '')
    await userEvent.type(screen.getByLabelText('Buscar'), 'nada que coincida')
    expect(screen.getByText('Ninguna tarea coincide con la búsqueda.')).toBeInTheDocument()
  })

  it('si el token venció lo dice y lleva a la conexión', async () => {
    vi.mocked(fetchTasks).mockRejectedValue(new TasksError('Jira rechazó el token: venció.', 'token_invalido'))
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('Jira rechazó el token')
    await userEvent.click(screen.getByRole('button', { name: 'Revisar la conexión' }))
    expect(screen.getByLabelText('API token nuevo')).toHaveValue('')
    expect(screen.getByLabelText('Sitio de Jira')).toHaveValue('gem.atlassian.net')
  })

  it('Actualizar vuelve a consultar Jira', async () => {
    renderPage()
    await screen.findByText('Revisar contrato')
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
    expect(fetchTasks).toHaveBeenCalledTimes(2)
  })

  it('quita la conexión tras confirmar', async () => {
    renderPage()
    await screen.findByText('Revisar contrato')
    await userEvent.click(screen.getByRole('button', { name: 'Conexión con Jira' }))
    await userEvent.click(screen.getByRole('button', { name: 'Quitar conexión' }))
    expect(deleteJiraConnection).toHaveBeenCalled()
    expect(await screen.findByRole('button', { name: 'Guardar y consultar' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancelar' })).not.toBeInTheDocument()
  })

  it('sin tareas abiertas lo dice', async () => {
    vi.mocked(fetchTasks).mockResolvedValue({ ...result, tasks: [] })
    renderPage()
    expect(await screen.findByText('Sin tareas abiertas')).toBeInTheDocument()
  })
})
