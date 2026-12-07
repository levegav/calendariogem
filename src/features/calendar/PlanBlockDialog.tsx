import { useState } from 'react'
import { Modal } from '../../components/Modal'
import { formatTime, toCostaRica, todayKey } from '../../lib/dates'
import { toSpanishMessage } from '../../lib/errors'
import type { BlockStatus } from '../flock/plan'
import { describeScore, formatDuration, scoreTask } from '../flock/planner'
import styles from './EventDetailsDialog.module.css'
import { JIRA_COLOR } from './jira'
import type { CalendarEvent } from './types'

const STATUS_LABELS: Record<BlockStatus, string> = {
  planeado: 'Planeado',
  cumplido: 'Cumplido',
  no_cumplido: 'No cumplido',
}

/** Bloque del plan del día de FLOCK (simulación): qué tarea, cuándo, por qué y si se cumplió. */
export function PlanBlockDialog({
  event,
  onClose,
  onMark,
}: {
  event: CalendarEvent
  onClose: () => void
  onMark: (status: BlockStatus) => Promise<void>
}) {
  const { block, task, miss } = event.plan!
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const start = toCostaRica(block.start_at).minutes

  async function mark(status: BlockStatus) {
    setSaving(true)
    setError(null)
    try {
      await onMark(block.status === status ? 'planeado' : status)
    } catch (err) {
      setError(toSpanishMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={task?.summary ?? block.task_key}
      onClose={onClose}
      accentColor={JIRA_COLOR}
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary"
            aria-pressed={block.status === 'cumplido'}
            disabled={saving}
            onClick={() => void mark('cumplido')}
          >
            Cumplido
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            aria-pressed={block.status === 'no_cumplido'}
            disabled={saving}
            onClick={() => void mark('no_cumplido')}
          >
            No cumplido
          </button>
          {task && (
            <a className="btn btn-primary" href={task.url} target="_blank" rel="noopener noreferrer">
              Abrir en Jira
            </a>
          )}
        </>
      }
    >
      <div className="stack">
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
        <div className={styles.meta}>
          <span className="plan-tag">Plan FLOCK</span>
          <span className="badge">{block.task_key}</span>
          {miss && (
            <span className="miss-tag" data-status={block.status}>
              {miss}
            </span>
          )}
        </div>

        <dl className={styles.details}>
          <dt>Bloque</dt>
          <dd>
            {formatTime(start)} a {formatTime(start + block.minutes)}
            <span className="muted"> · {formatDuration(block.minutes)}</span>
          </dd>

          <dt>Puntaje</dt>
          <dd>{task ? describeScore(scoreTask(task, todayKey())) : block.score}</dd>

          <dt>Resultado</dt>
          <dd>{STATUS_LABELS[block.status]}</dd>
        </dl>

        <p className="muted">
          Simulación: este bloque no está en Outlook. Lo armó FLOCK según el puntaje de las tareas, su horario y sus
          reuniones.
        </p>
      </div>
    </Modal>
  )
}
