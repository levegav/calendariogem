import { describe, expect, it } from 'vitest'
import {
  dueLabel,
  dueState,
  filterTasks,
  JIRA_SITE_PATTERN,
  normalizeJiraSite,
  projectsOf,
  sortTasks,
  summarize,
  type JiraTask,
} from './tasks'

function task(overrides: Partial<JiraTask> & { key: string }): JiraTask {
  return {
    summary: `Tarea ${overrides.key}`,
    url: `https://gem.atlassian.net/browse/${overrides.key}`,
    project: { key: 'LEG', name: 'Legal' },
    status: { name: 'Por hacer', category: 'new' },
    priority: { name: 'Medium', rank: 3 },
    issueType: 'Tarea',
    dueDate: null,
    updated: '2026-12-01T10:00:00.000-0600',
    ...overrides,
  }
}

const TODAY = '2026-12-03'

describe('vencimientos', () => {
  it('clasifica según los días que faltan', () => {
    expect(dueState('2026-12-01', TODAY)).toBe('vencida')
    expect(dueState('2026-12-03', TODAY)).toBe('hoy')
    expect(dueState('2026-12-06', TODAY)).toBe('pronto')
    expect(dueState('2026-12-07', TODAY)).toBe('luego')
    expect(dueState(null, TODAY)).toBe('sin_fecha')
  })

  it('lo dice en palabras', () => {
    expect(dueLabel('2026-12-01', TODAY)).toBe('Venció hace 2 días')
    expect(dueLabel('2026-12-02', TODAY)).toBe('Venció ayer')
    expect(dueLabel('2026-12-03', TODAY)).toBe('Vence hoy')
    expect(dueLabel('2026-12-04', TODAY)).toBe('Vence mañana')
    expect(dueLabel('2026-12-13', TODAY)).toBe('Vence en 10 días')
    expect(dueLabel(null, TODAY)).toBe('Sin fecha de vencimiento')
  })

  it('cuenta vencidas y las de hoy', () => {
    const tasks = [
      task({ key: 'A-1', dueDate: '2026-11-30' }),
      task({ key: 'A-2', dueDate: '2026-12-03' }),
      task({ key: 'A-3', dueDate: '2026-12-03' }),
      task({ key: 'A-4' }),
    ]
    expect(summarize(tasks, TODAY)).toEqual({ total: 4, vencidas: 1, hoy: 2 })
  })
})

describe('orden', () => {
  const tasks = [
    task({ key: 'A-10', dueDate: null, priority: { name: 'Highest', rank: 1 } }),
    task({ key: 'A-2', dueDate: '2026-12-10', priority: { name: 'Low', rank: 4 }, updated: '2026-12-02T09:00:00Z' }),
    task({ key: 'A-3', dueDate: '2026-12-05', priority: null }),
    task({ key: 'A-1', dueDate: '2026-12-05', priority: { name: 'High', rank: 2 } }),
  ]

  it('por vencimiento: primero la más próxima, sin fecha al final; empata por prioridad', () => {
    expect(sortTasks(tasks, 'vencimiento').map((t) => t.key)).toEqual(['A-1', 'A-3', 'A-2', 'A-10'])
  })

  it('por prioridad: la más alta primero; empata por vencimiento', () => {
    expect(sortTasks(tasks, 'prioridad').map((t) => t.key)).toEqual(['A-10', 'A-1', 'A-2', 'A-3'])
  })

  it('por actualización: la más reciente primero', () => {
    expect(sortTasks(tasks, 'actualizada')[0].key).toBe('A-2')
  })

  it('no modifica la lista original', () => {
    const copy = [...tasks]
    sortTasks(tasks, 'prioridad')
    expect(tasks).toEqual(copy)
  })
})

describe('filtros', () => {
  const tasks = [
    task({ key: 'LEG-1', summary: 'Revisar contratación de personal' }),
    task({ key: 'OPS-7', summary: 'Pagar patentes', project: { key: 'OPS', name: 'Operaciones' } }),
  ]

  it('busca sin importar tildes ni mayúsculas, con todas las palabras', () => {
    expect(filterTasks(tasks, 'CONTRATACION', '').map((t) => t.key)).toEqual(['LEG-1'])
    expect(filterTasks(tasks, 'revisar personal', '').map((t) => t.key)).toEqual(['LEG-1'])
    expect(filterTasks(tasks, 'ops-7', '').map((t) => t.key)).toEqual(['OPS-7'])
    expect(filterTasks(tasks, '  ', '')).toHaveLength(2)
  })

  it('filtra por proyecto', () => {
    expect(filterTasks(tasks, '', 'OPS').map((t) => t.key)).toEqual(['OPS-7'])
    expect(projectsOf(tasks)).toEqual([
      { key: 'LEG', name: 'Legal' },
      { key: 'OPS', name: 'Operaciones' },
    ])
  })
})

describe('sitio de Jira', () => {
  it('acepta el nombre corto, el dominio o la URL completa', () => {
    expect(normalizeJiraSite('gem')).toBe('https://gem.atlassian.net')
    expect(normalizeJiraSite(' Gem.Atlassian.net ')).toBe('https://gem.atlassian.net')
    expect(normalizeJiraSite('https://gem.atlassian.net/jira/your-work')).toBe('https://gem.atlassian.net')
  })

  it('rechaza otros dominios', () => {
    expect(JIRA_SITE_PATTERN.test(normalizeJiraSite('evil.example.com'))).toBe(false)
    expect(JIRA_SITE_PATTERN.test(normalizeJiraSite('gem.atlassian.net.evil.com'))).toBe(false)
  })
})
