import { describe, expect, it } from 'vitest'
import {
  adfText,
  commentBody,
  describeStart,
  basicAuth,
  describeHttpError,
  describeWorklogError,
  FIELDS,
  jiraStarted,
  parseSearchPage,
  pickCloseTransition,
  priorityRank,
  searchBody,
  toTask,
  worklogBody,
  worklogId,
} from './jira'

const SITE = 'https://gem.atlassian.net'

// Forma real de una respuesta de POST /rest/api/3/search/jql (recortada).
const PAGE = {
  issues: [
    {
      id: '10021',
      key: 'LEG-42',
      fields: {
        summary: 'Revisar contrato de arrendamiento',
        status: { name: 'En curso', statusCategory: { key: 'indeterminate', name: 'En curso' } },
        priority: { name: 'High', id: '2' },
        duedate: '2026-12-05',
        project: { key: 'LEG', name: 'Legal' },
        issuetype: { name: 'Tarea' },
        updated: '2026-12-02T10:15:00.000-0600',
        timeestimate: 5400,
        timeoriginalestimate: 14400,
      },
    },
    {
      id: '10022',
      key: 'LEG-43',
      fields: {
        summary: 'Preparar poder especial',
        status: { name: 'Por hacer', statusCategory: { key: 'new' } },
        priority: null,
        duedate: null,
        project: { key: 'LEG', name: 'Legal' },
        issuetype: { name: 'Subtarea' },
      },
    },
    { id: 'x', key: 'no es una clave', fields: {} },
  ],
  nextPageToken: 'abc123',
  isLast: false,
}

describe('flock-jira: conversión de tareas', () => {
  it('convierte una tarea completa', () => {
    expect(toTask(PAGE.issues[0], SITE)).toEqual({
      key: 'LEG-42',
      summary: 'Revisar contrato de arrendamiento',
      url: 'https://gem.atlassian.net/browse/LEG-42',
      project: { key: 'LEG', name: 'Legal' },
      status: { name: 'En curso', category: 'indeterminate' },
      priority: { name: 'High', rank: 2 },
      issueType: 'Tarea',
      dueDate: '2026-12-05',
      updated: '2026-12-02T10:15:00.000-0600',
      estimateMinutes: 90,
    })
  })

  it('toma lo que falta, si no la estimación original, y 0 como sin estimación', () => {
    const issue = (fields: Record<string, unknown>) => toTask({ key: 'LEG-1', fields }, SITE)?.estimateMinutes
    expect(issue({ timeestimate: 1800, timeoriginalestimate: 7200 })).toBe(30)
    expect(issue({ timeoriginalestimate: 7200 })).toBe(120)
    expect(issue({ timeestimate: 0, timeoriginalestimate: 7200 })).toBeNull()
    expect(issue({})).toBeNull()
  })

  it('tolera campos vacíos y descarta claves raras', () => {
    const page = parseSearchPage(PAGE, SITE)
    expect(page.tasks.map((t) => t.key)).toEqual(['LEG-42', 'LEG-43'])
    expect(page.tasks[1]).toMatchObject({
      priority: null, dueDate: null, updated: null, estimateMinutes: null, status: { category: 'new' },
    })
    expect(page.nextPageToken).toBe('abc123')
  })

  it('reconoce la última página', () => {
    expect(parseSearchPage({ ...PAGE, isLast: true }, SITE).nextPageToken).toBeNull()
    expect(parseSearchPage({ issues: [] }, SITE)).toEqual({ tasks: [], nextPageToken: null })
    expect(parseSearchPage(null, SITE)).toEqual({ tasks: [], nextPageToken: null })
  })

  it('ordena prioridades en inglés y español', () => {
    expect(priorityRank('Highest')).toBe(1)
    expect(priorityRank('Más alta')).toBe(1)
    expect(priorityRank('Media')).toBe(3)
    expect(priorityRank(' lowest ')).toBe(5)
    expect(priorityRank('Urgente para ayer')).toBe(9)
  })
})

describe('flock-jira: consulta', () => {
  it('pide solo lo asignado y no terminado, con la siguiente página', () => {
    expect(searchBody()).toMatchObject({ jql: expect.stringContaining('assignee = currentUser()'), maxResults: 100 })
    expect(searchBody()).not.toHaveProperty('nextPageToken')
    expect(searchBody('abc')).toMatchObject({ nextPageToken: 'abc' })
    expect(FIELDS).toEqual(expect.arrayContaining(['timeestimate', 'timeoriginalestimate']))
    // Nada de descripciones ni comentarios: solo lo necesario para priorizar.
    expect(FIELDS).not.toEqual(expect.arrayContaining(['description']))
  })

  it('arma la autenticación básica con caracteres no ASCII', () => {
    expect(basicAuth('ana@gem.com', 'tok')).toBe(`Basic ${btoa('ana@gem.com:tok')}`)
    expect(basicAuth('josé@gem.com', 't')).toBe('Basic am9zw6lAZ2VtLmNvbTp0')
  })

  it('traduce los errores de Jira', () => {
    expect(describeHttpError(401).status).toBe('token_invalido')
    expect(describeHttpError(403).status).toBe('sin_permiso')
    expect(describeHttpError(404).status).toBe('no_encontrado')
    expect(describeHttpError(500).status).toBe('error')
  })
})

describe('registro de tiempo (Slips)', () => {
  it('pone la hora de Costa Rica con su desfase', () => {
    expect(jiraStarted('2026-12-07T14:00:00.000Z')).toBe('2026-12-07T08:00:00.000-0600')
    expect(jiraStarted('2026-12-08T03:30:00Z')).toBe('2026-12-07T21:30:00.000-0600')
  })

  it('arma el cuerpo con segundos y la nota como comentario', () => {
    expect(worklogBody('2026-12-07T14:00:00Z', 45, 'Borrador listo\n\nFalta firmar')).toEqual({
      started: '2026-12-07T08:00:00.000-0600',
      timeSpentSeconds: 2700,
      comment: {
        type: 'doc',
        version: 1,
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Borrador listo' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Falta firmar' }] },
        ],
      },
    })
  })

  it('sin nota usa el texto fijo', () => {
    expect(worklogBody('2026-12-07T14:00:00Z', 60, '  ').comment).toEqual(adfText('Trabajo registrado desde FLOCK'))
    expect(worklogBody('2026-12-07T14:00:00Z', 60, null).comment).toEqual(adfText('Trabajo registrado desde FLOCK'))
  })

  it('lee el id que devuelve Jira', () => {
    expect(worklogId({ id: '10042', timeSpentSeconds: 2700 })).toBe('10042')
    expect(worklogId({ id: 10042 })).toBeNull()
    expect(worklogId(null)).toBeNull()
  })

  it('explica por qué Jira no aceptó el registro', () => {
    expect(describeWorklogError(400).message).toContain('registro de trabajo')
    expect(describeWorklogError(401).status).toBe('token_invalido')
    expect(describeWorklogError(403).status).toBe('sin_permiso')
  })
})

describe('cerrar en Jira', () => {
  const transition = (id: string, name: string, category: string, fields: Record<string, unknown> = {}) => ({
    id,
    name,
    to: { name, statusCategory: { key: category } },
    fields,
  })

  it('elige la transición que termina la tarea', () => {
    const body = {
      transitions: [transition('11', 'En curso', 'indeterminate'), transition('31', 'Listo', 'done')],
    }
    expect(pickCloseTransition(body)).toEqual({ id: '31', status: 'Listo' })
  })

  it('salta las que piden datos obligatorios', () => {
    const body = {
      transitions: [
        transition('41', 'Resuelta', 'done', { resolution: { required: true, hasDefaultValue: false } }),
        transition('51', 'Cerrada', 'done', { resolution: { required: true, hasDefaultValue: true } }),
      ],
    }
    expect(pickCloseTransition(body)).toEqual({ id: '51', status: 'Cerrada' })
  })

  it('null si no se puede cerrar desde FLOCK', () => {
    expect(pickCloseTransition({ transitions: [transition('11', 'En curso', 'indeterminate')] })).toBeNull()
    expect(pickCloseTransition({})).toBeNull()
  })
})

describe('comentario con la nota', () => {
  it('describe cuándo en hora de Costa Rica', () => {
    expect(describeStart('2026-12-07T14:00:00Z')).toBe('7/12/2026 a las 8:00 a. m.')
    expect(describeStart('2026-12-07T19:05:00Z')).toBe('7/12/2026 a la 1:05 p. m.')
    expect(describeStart('2026-12-08T05:30:00Z')).toBe('7/12/2026 a las 11:30 p. m.')
  })

  it('arma el comentario con cuánto, cuándo y la nota', () => {
    expect(commentBody('2026-12-07T14:00:00Z', 90, 'Borrador listo\nFalta firmar')).toEqual({
      body: adfText('Trabajo registrado desde FLOCK: 1 h 30 min, el 7/12/2026 a las 8:00 a. m.\nBorrador listo\nFalta firmar'),
    })
  })

  it('sin nota no hay comentario', () => {
    expect(commentBody('2026-12-07T14:00:00Z', 45, null)).toBeNull()
    expect(commentBody('2026-12-07T14:00:00Z', 45, '   ')).toBeNull()
  })
})
