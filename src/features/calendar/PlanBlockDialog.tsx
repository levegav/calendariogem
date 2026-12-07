import { useState } from 'react'
import { Modal } from '../../components/Modal'
import { formatTime, toCostaRica, todayKey } from '../../lib/dates'
import { toSpanishMessage } from '../../lib/errors'
import { BlockWork } from '../flock/BlockWork'
import type { BlockStatus } from '../flock/plan'
import { describeScore, formatDuration, LATER_BLOCK_NOTICE, scoreTask } from '../flock/planner'
import type { Slip } from '../flock/slips'
import styles from './EventDetailsDialog.module.css'
import { JIRA_COLOR } from './jira'
import type { CalendarEvent } from './types'

const STATUS_LABELS: Record<BlockStatus, string> = {
  planeado: 'Planeado',
  cumplido: 'Cumplido',
  no_cumplido: 'No cumplido',
}

/**
 * Bloque del plan del día de FLOCK: qué tarea, cuándo, por qué y si se cumplió.
 * Cumplido registra el trabajo (Slip); ahí mismo se ajusta y se puede cerrar la tarea en Jira.
 */
export function PlanBlockDialog({
  event,
  onClose,
  onMark,
  hasLaterBlock = false,
  confirmed = false,
  onRecalculate,
  slip,
  onSlip,
  onTaskClosed,
}: {
  event: CalendarEvent
  onClose: () => void
  /** Devuelve un aviso si el trabajo no se pudo copiar o borrar en Jira. */
  onMark: (status: BlockStatus) => Promise<string | null>
  /** La tarea ya tiene otro bloque pendiente más tarde (el que creó Recalcular). */
  hasLaterBlock?: boolean
  /** Estaba inactivo ("no cumplido") y se confirmó con "Sí se cumplió". */
  confirmed?: boolean
  /** Recalcula el resto de hoy (solo si se puede: plan de hoy y tareas de Jira a mano). */
  onRecalculate?: () => Promise<void>
  /** El trabajo registrado de este bloque. */
  slip?: Slip
  onSlip?: (blockId: number, slip: Slip | null) => void
  onTaskClosed?: () => void
}) {
  const { block, task, miss } = event.plan!
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const start = toCostaRica(block.start_at).minutes

  async function recalculate() {
    setSaving(true)
    setError(null)
    try {
      await onRecalculate!()
    } catch (err) {
      setError(toSpanishMessage(err))
      setSaving(false)
    }
  }

  async function mark(status: BlockStatus) {
    setSaving(true)
    setError(null)
    try {
      const wasMissed = block.status === 'no_cumplido'
      const warning = await onMark(block.status === status ? 'planeado' : status)
      setNotice(wasMissed && hasLaterBlock ? LATER_BLOCK_NOTICE : null)
      if (warning) setError(warning)
    } catch (err) {
      setError(toSpanishMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={task?.summary ?? block.task_title ?? block.task_key}
      onClose={onClose}
      accentColor={JIRA_COLOR}
      footer={
        <>
          {block.status === 'no_cumplido' ? (
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => void mark('cumplido')}>
              Sí se cumplió
            </button>
          ) : block.status === 'cumplido' && confirmed ? (
            onRecalculate && (
              <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => void recalculate()}>
                Recalcular
              </button>
            )
          ) : (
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
                disabled={saving}
                onClick={() => void mark('no_cumplido')}
              >
                No cumplido
              </button>
            </>
          )}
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
        {notice && (
          <p className="alert alert-warning" role="status">
            {notice}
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

        {onSlip && (
          <BlockWork
            block={block}
            slip={slip}
            task={task ?? undefined}
            onSlip={onSlip}
            onNotice={(message, tone) => {
              if (tone === 'error') {
                setError(message)
                setNotice(null)
              } else {
                setNotice(message)
                setError(null)
              }
            }}
            onClosed={onTaskClosed}
          />
        )}

        <p className="muted">
          {block.outlook_id
            ? 'También está en su calendario de Outlook, como Tentativo. '
            : 'Este bloque no está en Outlook. '}
          Lo armó FLOCK según el puntaje de las tareas, su horario, sus reuniones y sus recordatorios.
        </p>
      </div>
    </Modal>
  )
}
