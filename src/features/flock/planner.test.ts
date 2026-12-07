import { describe, expect, it } from 'vitest'
import { fromCostaRica } from '../../lib/dates'
import type { CalendarEvent } from '../calendar/types'
import {
  businessDaysUntil,
  countMisses,
  hasLaterPlannedBlock,
  missLabel,
  busyFromMeetings,
  DEFAULT_SETTINGS,
  describeScore,
  formatDuration,
  freeWindows,
  planDay,
  planLater,
  planStart,
  scoreTask,
  totalMinutes,
  validateSettings,
} from './planner'
import type { JiraTask } from './tasks'

// Lunes 7 de diciembre de 2026.
const MONDAY = '2026-12-07'

function task(key: string, extra: Partial<JiraTask> = {}): JiraTask {
  return {
    key,
    summary: `Tarea ${key}`,
    url: `https://gem.atlassian.net/browse/${key}`,
    project: { key: 'LEG', name: 'Legal' },
    status: { name: 'Por hacer', category: 'new' },
    priority: { name: 'Medium', rank: 3 },
    issueType: 'Tarea',
    dueDate: null,
    updated: '2026-12-06T10:00:00.000-0600',
    ...extra,
  }
}

function meeting(
  start: string,
  end: string,
  extra: Partial<NonNullable<CalendarEvent['outlook']>> = {},
  allDay = false,
): CalendarEvent {
  const [sd, st] = start.split(' ')
  const [ed, et] = end.split(' ')
  const minutes = (t?: string) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : 0)
  return {
    id: -1,
    title: 'Reunión',
    description: null,
    start_at: fromCostaRica(sd, minutes(st)),
    end_at: fromCostaRica(ed, minutes(et)),
    all_day: allDay,
    location: null,
    note: null,
    category: { id: -1, name: 'Reunión de Outlook', color: '#0f6cbd', active: true, personal_only: false },
    owner: { id: 'u', full_name: 'Piloto', color: '#000000' },
    is_general: false,
    participants: [],
    my_alerts: [],
    outlook: {
      event_key: 'k',
      alerts_from_outlook: true,
      organizer_name: null,
      organizer_email: null,
      attendees: [],
      join_url: null,
      is_recurring: false,
      is_cancelled: false,
      show_as: 'Busy',
      my_response: 'Accept',
      ...extra,
    },
  }
}

describe('FLOCK: puntaje', () => {
  it('suma vencimiento, prioridad, en curso y olvidada', () => {
    const score = scoreTask(
      task('LIT-88', {
        dueDate: '2026-12-04',
        priority: { name: 'Highest', rank: 1 },
        status: { name: 'En curso', category: 'indeterminate' },
        updated: '2026-11-01T09:00:00.000-0600',
      }),
      MONDAY,
    )
    expect(score.total).toBe(95)
    expect(describeScore(score)).toBe('Vencida 50 + Prioridad Highest 30 + En curso 10 + Sin cambios hace más de 14 días 5 = 95')
  })

  it('pondera el vencimiento por días hábiles', () => {
    const due = (dueDate: string | null, today = MONDAY) => scoreTask(task('A-1', { dueDate }), today).parts[0]
    expect(due('2026-12-07')).toEqual({ label: 'Vence hoy', points: 45 })
    expect(due('2026-12-08')).toEqual({ label: 'Vence mañana', points: 40 })
    // Viernes → lunes: es el próximo día hábil.
    expect(due('2026-12-14', '2026-12-11')).toEqual({ label: 'Vence el próximo día hábil', points: 40 })
    expect(due('2026-12-10')).toEqual({ label: 'Vence en 2 o 3 días hábiles', points: 30 })
    expect(due('2026-12-13')).toEqual({ label: 'Vence esta semana', points: 20 })
    expect(due('2026-12-20')).toEqual({ label: 'Vence más adelante', points: 10 })
    expect(due(null)).toEqual({ label: 'Sin fecha', points: 5 })
  })

  it('da puntos por prioridad y 15 si no tiene', () => {
    const points = (priority: JiraTask['priority']) => scoreTask(task('A-1', { priority }), MONDAY).parts[1].points
    expect(points({ name: 'High', rank: 2 })).toBe(22)
    expect(points({ name: 'Low', rank: 4 })).toBe(8)
    expect(points({ name: 'Lowest', rank: 5 })).toBe(3)
    expect(points(null)).toBe(15)
    expect(points({ name: 'Personalizada', rank: 9 })).toBe(15)
  })

  it('cuenta los días hábiles sin fines de semana', () => {
    expect(businessDaysUntil('2026-12-11', '2026-12-14')).toBe(1)
    expect(businessDaysUntil(MONDAY, '2026-12-11')).toBe(4)
    expect(businessDaysUntil(MONDAY, MONDAY)).toBe(0)
  })
})

describe('FLOCK: tiempo libre', () => {
  it('cuenta solo reuniones que ocupan, con 10 min de margen', () => {
    const { busy, dayOff } = busyFromMeetings(
      [
        meeting(`${MONDAY} 09:00`, `${MONDAY} 10:00`),
        meeting(`${MONDAY} 10:30`, `${MONDAY} 11:00`, { show_as: 'Free' }),
        meeting(`${MONDAY} 14:00`, `${MONDAY} 15:00`, { my_response: 'Decline' }),
        meeting(`${MONDAY} 15:00`, `${MONDAY} 16:00`, { is_cancelled: true }),
        meeting(`${MONDAY} 16:00`, `${MONDAY} 16:30`, { show_as: 'Tentative' }),
        meeting(MONDAY, MONDAY, { show_as: 'Busy' }, true),
        meeting('2026-12-08 09:00', '2026-12-08 10:00'),
      ],
      MONDAY,
    )
    expect(busy).toEqual([
      { start: 540, end: 610 },
      { start: 960, end: 1000 },
    ])
    expect(dayOff).toBe(false)
  })

  it('un día entero "Fuera de la oficina" no tiene plan', () => {
    const meetings = [meeting('2026-12-07', '2026-12-08', { show_as: 'OOF' }, true)]
    expect(busyFromMeetings(meetings, MONDAY).dayOff).toBe(true)
    expect(planDay({ date: MONDAY, tasks: [task('A-1')], meetings, settings: DEFAULT_SETTINGS, from: 480 })).toMatchObject({
      dayOff: true,
      blocks: [],
    })
  })

  it('quita almuerzo y reuniones del horario', () => {
    const windows = freeWindows(DEFAULT_SETTINGS, [{ start: 540, end: 610 }], 480)
    expect(windows).toEqual([
      { start: 480, end: 540 },
      { start: 610, end: 720 },
      { start: 780, end: 1020 },
    ])
    expect(totalMinutes(windows)).toBe(410)
    expect(freeWindows({ ...DEFAULT_SETTINGS, lunch_start: null, lunch_end: null }, [], 900)).toEqual([{ start: 900, end: 1020 }])
  })

  it('empieza a planificar desde ahora (redondeado a 5 min) o, al recalcular, una hora después', () => {
    expect(planStart(7 * 60, DEFAULT_SETTINGS)).toBe(480)
    expect(planStart(10 * 60 + 2, DEFAULT_SETTINGS)).toBe(605)
    expect(planStart(10 * 60 + 2, DEFAULT_SETTINGS, true)).toBe(665)
  })
})

describe('FLOCK: plan del día', () => {
  const overdueLow = task('LEG-1', { dueDate: '2026-12-01', priority: { name: 'Low', rank: 4 } }) // 58
  const tomorrowTop = task('LIT-2', { dueDate: '2026-12-08', priority: { name: 'Highest', rank: 1 } }) // 70
  const noDate = task('LEG-3') // 20

  it('planifica la mitad del tiempo libre, las vencidas primero y luego por puntaje', () => {
    const plan = planDay({
      date: MONDAY,
      tasks: [noDate, tomorrowTop, overdueLow].map((t) => ({ ...t, estimateMinutes: 180 })),
      meetings: [],
      settings: DEFAULT_SETTINGS,
      from: 480,
    })
    expect(plan.freeMinutes).toBe(480)
    expect(plan.budgetMinutes).toBe(240)
    expect(plan.blocks.map((b) => [b.taskKey, b.start, b.minutes])).toEqual([
      ['LEG-1', 480, 60],
      ['LIT-2', 540, 60],
      ['LEG-3', 600, 60],
      ['LIT-2', 660, 60],
    ])
    expect(plan.blocks.reduce((sum, b) => sum + b.minutes, 0)).toBe(240)
    expect(plan.pending).toEqual([])
  })

  it('máximo 2 bloques por tarea; lo que no cabe queda para otro día', () => {
    const many = Array.from({ length: 6 }, (_, i) => task(`LEG-${10 + i}`))
    const plan = planDay({
      date: MONDAY,
      tasks: [{ ...tomorrowTop, estimateMinutes: 600 }, ...many],
      meetings: [],
      settings: DEFAULT_SETTINGS,
      from: 480,
    })
    expect(plan.blocks.filter((b) => b.taskKey === 'LIT-2')).toHaveLength(1) // 4 h: 1 de LIT-2 y 3 de las demás
    expect(plan.blocks).toHaveLength(4)
    expect(plan.pending.map((p) => p.task.key)).toEqual(['LEG-13', 'LEG-14', 'LEG-15'])
  })

  it('usa la estimación de Jira y no pone bloques en huecos de menos de 30 min', () => {
    const plan = planDay({
      date: MONDAY,
      tasks: [{ ...tomorrowTop, estimateMinutes: 45 }],
      meetings: [meeting(`${MONDAY} 08:00`, `${MONDAY} 08:45`), meeting(`${MONDAY} 09:15`, `${MONDAY} 10:00`)],
      settings: DEFAULT_SETTINGS,
      from: 480,
    })
    expect(plan.blocks).toEqual([{ taskKey: 'LIT-2', start: 610, minutes: 45, score: 70 }])
  })

  it('al recalcular respeta lo que se queda y lo descuenta', () => {
    const plan = planDay({
      date: MONDAY,
      tasks: [tomorrowTop, overdueLow],
      meetings: [],
      settings: DEFAULT_SETTINGS,
      from: 600,
      kept: [{ taskKey: 'LIT-2', start: 540, minutes: 60 }],
    })
    // Libre desde las 10:00: 10–12 y 13–17 = 6 h; se planifica la mitad.
    expect(plan.freeMinutes).toBe(360)
    expect(plan.budgetMinutes).toBe(180)
    // LIT-2 ya tenía su hora (60 min de estimación): no recibe otro bloque.
    expect(plan.blocks.map((b) => [b.taskKey, b.start])).toEqual([['LEG-1', 600]])
  })

  it('un bloque "no cumplido" ocupa su horario pero la tarea vuelve a competir', () => {
    const plan = planDay({
      date: MONDAY,
      tasks: [tomorrowTop],
      meetings: [],
      settings: DEFAULT_SETTINGS,
      from: 600,
      kept: [{ taskKey: 'LIT-2', start: 540, minutes: 60, counts: false }],
    })
    expect(plan.blocks.map((b) => [b.taskKey, b.start])).toEqual([['LIT-2', 600]])
    // Un "no cumplido" más tarde en el día sigue ocupando su espacio.
    const later = planDay({
      date: MONDAY,
      tasks: [tomorrowTop],
      meetings: [],
      settings: DEFAULT_SETTINGS,
      from: 600,
      kept: [{ taskKey: 'LIT-2', start: 600, minutes: 60, counts: false }],
    })
    expect(later.blocks.map((b) => [b.taskKey, b.start])).toEqual([['LIT-2', 660]])
  })

  it('no hay plan en días no laborales', () => {
    expect(planDay({ date: '2026-12-12', tasks: [noDate], meetings: [], settings: DEFAULT_SETTINGS, from: 480 })).toMatchObject({
      workday: false,
      blocks: [],
    })
  })

  it('escribe duraciones', () => {
    expect(formatDuration(45)).toBe('45 min')
    expect(formatDuration(120)).toBe('2 h')
    expect(formatDuration(90)).toBe('1 h 30 min')
  })
})

describe('FLOCK: horario', () => {
  it('valida como la base de datos', () => {
    expect(validateSettings(DEFAULT_SETTINGS)).toBeNull()
    expect(validateSettings({ ...DEFAULT_SETTINGS, workdays: [] })).toBe('Elija al menos un día de trabajo.')
    expect(validateSettings({ ...DEFAULT_SETTINGS, work_end: 500 })).toMatch(/al menos una hora/)
    expect(validateSettings({ ...DEFAULT_SETTINGS, lunch_start: 420, lunch_end: 480 })).toMatch(/dentro del horario/)
    expect(validateSettings({ ...DEFAULT_SETTINGS, lunch_start: 780, lunch_end: 720 })).toMatch(/terminar después/)
    expect(validateSettings({ ...DEFAULT_SETTINGS, lunch_start: null, lunch_end: null })).toBeNull()
  })
})

describe('FLOCK: veces que no se cumplió', () => {
  const missed = [
    { id: 9, task_key: 'LIT-88', start_at: '2026-12-08T15:00:00Z' },
    { id: 3, task_key: 'LIT-88', start_at: '2026-12-04T15:00:00Z' },
    { id: 5, task_key: 'LEG-1', start_at: '2026-12-05T15:00:00Z' },
  ]
  const misses = countMisses(missed)

  it('cuenta por tarea y numera cada vez en orden', () => {
    expect(misses.byTask.get('LIT-88')).toBe(2)
    expect(misses.byBlock.get(3)).toBe(1)
    expect(misses.byBlock.get(9)).toBe(2)
  })

  it('etiqueta el bloque no cumplido con su número de vez y avisa en los pendientes', () => {
    expect(missLabel({ id: 9, task_key: 'LIT-88', status: 'no_cumplido' }, misses)).toBe('No cumplido · 2.ª vez')
    expect(missLabel({ id: 5, task_key: 'LEG-1', status: 'no_cumplido' }, misses)).toBe('No cumplido · 1.ª vez')
    expect(missLabel({ id: 20, task_key: 'LIT-88', status: 'planeado' }, misses)).toBe('No se ha cumplido 2 veces')
    expect(missLabel({ id: 21, task_key: 'LEG-1', status: 'planeado' }, misses)).toBe('No se ha cumplido 1 vez')
    expect(missLabel({ id: 22, task_key: 'LIT-88', status: 'cumplido' }, misses)).toBeNull()
    expect(missLabel({ id: 23, task_key: 'OPS-7', status: 'planeado' }, misses)).toBeNull()
  })
})

describe('FLOCK: bloque inactivo que sí se cumplió', () => {
  const b = (id: number, key: string, hour: number, status: 'planeado' | 'cumplido' | 'no_cumplido') => ({
    id,
    task_key: key,
    start_at: `2026-12-07T${String(hour + 6).padStart(2, '0')}:00:00Z`,
    status,
  })
  it('detecta si la tarea ya tiene otro bloque pendiente más tarde', () => {
    const missed = b(1, 'IP-4', 11, 'no_cumplido')
    expect(hasLaterPlannedBlock([missed, b(2, 'IP-4', 13, 'planeado')], missed)).toBe(true)
    expect(hasLaterPlannedBlock([missed, b(2, 'IP-4', 13, 'cumplido')], missed)).toBe(false)
    expect(hasLaterPlannedBlock([missed, b(2, 'IP-7', 13, 'planeado')], missed)).toBe(false)
    expect(hasLaterPlannedBlock([b(2, 'IP-4', 9, 'planeado'), missed], missed)).toBe(false)
  })
})

/** Recordatorio del Calendario GEM (sin datos de Outlook). */
function reminder(start: string, end: string | null, allDay = false): CalendarEvent {
  const { outlook: _outlook, ...base } = meeting(start, end ?? start)
  return { ...base, title: 'Recordatorio', end_at: end ? base.end_at : null, all_day: allDay }
}

describe('FLOCK: recordatorios del Calendario GEM', () => {
  it('los que tienen hora de fin restan tiempo; los de todo el día o sin fin, no', () => {
    const { busy } = busyFromMeetings(
      [
        reminder(`${MONDAY} 09:00`, `${MONDAY} 10:00`),
        reminder(`${MONDAY} 11:00`, null),
        reminder(`${MONDAY} 00:00`, `${MONDAY} 23:59`, true),
      ],
      MONDAY,
    )
    expect(busy).toEqual([{ start: 540, end: 610 }])
  })
})

describe('FLOCK: lo que no cabe hoy pasa a otro día', () => {
  it('va al próximo día laboral, en el espacio libre más temprano', () => {
    // Viernes 11: el próximo día laboral es el lunes 14 (el fin de semana no cuenta).
    const result = planLater({
      today: '2026-12-11',
      tasks: [task('LIT-88')],
      meetings: [meeting('2026-12-14 08:00', '2026-12-14 09:00')],
      settings: DEFAULT_SETTINGS,
    })
    expect(result.blocks).toEqual([{ taskKey: 'LIT-88', start: 550, minutes: 60, score: 20, date: '2026-12-14' }])
    expect(result.unplaced).toEqual([])
  })

  it('respeta lo que ya está ese día y si un día no tiene espacio prueba el siguiente', () => {
    // Martes 8 todo ocupado; miércoles 9 con un bloque que ya estaba a las 8:00.
    const result = planLater({
      today: MONDAY,
      tasks: [task('A-1'), task('B-2')],
      meetings: [meeting('2026-12-08 08:00', '2026-12-08 17:00')],
      settings: DEFAULT_SETTINGS,
      kept: new Map([['2026-12-09', [{ taskKey: 'C-3', start: 480, minutes: 60 }]]]),
    })
    expect(result.blocks.map((b) => [b.taskKey, b.date, b.start])).toEqual([
      ['A-1', '2026-12-09', 540],
      ['B-2', '2026-12-09', 600],
    ])
  })

  it('si no cabe en los próximos 5 días laborales, lo dice', () => {
    const busyWeek = ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14'].map((d) =>
      meeting(`${d} 08:00`, `${d} 17:00`),
    )
    const result = planLater({ today: MONDAY, tasks: [task('A-1')], meetings: busyWeek, settings: DEFAULT_SETTINGS })
    expect(result.blocks).toEqual([])
    expect(result.unplaced.map((t) => t.key)).toEqual(['A-1'])
  })
})
