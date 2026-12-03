import { Modal } from '../../components/Modal'
import { formatDate, todayKey } from '../../lib/dates'
import { dueLabel } from '../flock/tasks'
import styles from './EventDetailsDialog.module.css'
import { JIRA_COLOR } from './jira'
import type { CalendarEvent } from './types'

/** Detalles de una tarea de Jira (FLOCK): solo lectura, se cambia en Jira. */
export function JiraDetailsDialog({ event, onClose }: { event: CalendarEvent; onClose: () => void }) {
  const task = event.jira!
  return (
    <Modal
      title={task.summary}
      onClose={onClose}
      accentColor={JIRA_COLOR}
      footer={
        <a className="btn btn-primary" href={task.url} target="_blank" rel="noopener noreferrer">
          Abrir en Jira
        </a>
      }
    >
      <div className="stack">
        <div className={styles.meta}>
          <span className="jira-tag">Tarea de Jira</span>
          <span className="badge">{task.key}</span>
        </div>

        <dl className={styles.details}>
          <dt>Vence</dt>
          <dd>
            {dueLabel(task.dueDate, todayKey())}
            {task.dueDate && <span className="muted"> · {formatDate(task.dueDate)}</span>}
          </dd>

          <dt>Proyecto</dt>
          <dd>
            {task.project.name}
            {task.issueType && <span className="muted"> · {task.issueType}</span>}
          </dd>

          <dt>Estado</dt>
          <dd>{task.status.name}</dd>

          {task.priority && (
            <>
              <dt>Prioridad</dt>
              <dd>{task.priority.name}</dd>
            </>
          )}
        </dl>

        <p className="muted">
          Viene de Jira en vivo y no se guarda en el Calendario GEM. Para cambiarla, hágalo en Jira.
        </p>
      </div>
    </Modal>
  )
}
