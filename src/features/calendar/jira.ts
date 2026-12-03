import { fromCostaRica, isDateKey, type DateKey } from '../../lib/dates'
import type { JiraTask } from '../flock/tasks'
import type { CalendarEvent, Person } from './types'

/** Nombre y color con que se muestran las tareas de Jira (FLOCK) en el calendario. */
export const JIRA_NAME = 'Tarea de Jira'
export const JIRA_COLOR = '#0c66e4'

/** Categoría ficticia (no existe en la base): sirve para el punto de color y el filtro. */
export const JIRA_CATEGORY: CalendarEvent['category'] = {
  id: -2,
  name: JIRA_NAME,
  color: JIRA_COLOR,
  active: true,
  personal_only: false,
}

/** Los id de las tareas van muy abajo para no chocar con recordatorios (+) ni reuniones de Outlook (−). */
const ID_BASE = -1_000_000_000

/**
 * Las tareas con fecha de vencimiento, como eventos de todo el día ese día.
 * Las que no tienen fecha no van al calendario. No se guardan: vienen en vivo de Jira.
 */
export function jiraTasksToEvents(tasks: JiraTask[], owner: Person): CalendarEvent[] {
  return tasks
    .filter((task) => isDateKey(task.dueDate))
    .map((task, index) => ({
      id: ID_BASE - index,
      title: `${task.key} · ${task.summary}`,
      description: null,
      start_at: fromCostaRica(task.dueDate as DateKey),
      end_at: null,
      all_day: true,
      location: null,
      note: null,
      category: JIRA_CATEGORY,
      owner,
      is_general: false,
      participants: [],
      my_alerts: [],
      jira: task,
    }))
}

/** Tareas del calendario que coinciden con la búsqueda (todas las palabras, sin tildes). */
export function searchJiraEvents(events: CalendarEvent[], query: string): CalendarEvent[] {
  const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const words = normalize(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return events.filter((event) => {
    const task = event.jira
    if (!task) return false
    const text = normalize([task.key, task.summary, task.project.name, task.status.name].join(' '))
    return words.every((word) => text.includes(word))
  })
}
