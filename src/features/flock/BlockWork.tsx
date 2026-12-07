import { useState } from 'react'
import { formatTime, toCostaRica } from '../../lib/dates'
import { toSpanishMessage } from '../../lib/errors'
import styles from './DayPlanPanel.module.css'
import type { PlanBlock } from './plan'
import { formatDuration } from './planner'
import { SlipDialog } from './SlipDialog'
import { closeTask, saveSlip, slipFromBlock, type Slip } from './slips'
import type { JiraTask } from './tasks'

/**
 * Debajo de un bloque cumplido: el trabajo registrado (Slip) y la pregunta
 * "¿La tarea quedó terminada?" con "Cerrar en Jira" (pide confirmación).
 * Lo usan el Plan del día y el detalle del bloque en el calendario.
 */
export function BlockWork({
  block,
  slip,
  task,
  onSlip,
  onNotice,
  onClosed,
}: {
  block: PlanBlock
  slip: Slip | undefined
  /** La tarea abierta en Jira (undefined = ya no está abierta o Jira no respondió). */
  task: JiraTask | undefined
  onSlip: (blockId: number, slip: Slip | null) => void
  onNotice: (message: string, tone: 'success' | 'error') => void
  onClosed?: (taskKey: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [closed, setClosed] = useState(false)

  async function register() {
    setBusy(true)
    try {
      const saved = await saveSlip(slip ? { ...toInput(slip), slip_id: slip.id } : slipFromBlock(block, task?.summary))
      onSlip(block.id, saved)
      onNotice(
        saved.jira_error ? `No se copió a Jira: ${saved.jira_error}` : 'Trabajo registrado y copiado a Jira.',
        saved.jira_error ? 'error' : 'success',
      )
    } catch (err) {
      onNotice(toSpanishMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function close() {
    const question = `¿Cerrar ${block.task_key} en Jira? La tarea pasa a terminada y deja de aparecer en FLOCK.`
    if (!window.confirm(question)) return
    setBusy(true)
    try {
      const status = await closeTask(block.task_key)
      setClosed(true)
      onNotice(`${block.task_key} quedó en "${status}" en Jira.`, 'success')
      onClosed?.(block.task_key)
    } catch (err) {
      onNotice(toSpanishMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  if (block.status !== 'cumplido') return null
  const start = slip ? toCostaRica(slip.start_at).minutes : 0

  return (
    <div className={styles.work}>
      {slip ? (
        <p className={styles.slip} data-error={slip.jira_error ? 'true' : undefined}>
          <span>
            Trabajo registrado: {formatDuration(slip.minutes)} desde {formatTime(start)}
            {slip.jira_error ? ' · no se copió a Jira' : slip.jira_worklog_id ? ' · en Jira' : ''}
          </span>
          {slip.jira_error && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void register()} disabled={busy}>
              Reintentar
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(true)} disabled={busy}>
            Ajustar
          </button>
        </p>
      ) : (
        <p className={styles.slip}>
          <span>Sin trabajo registrado.</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void register()} disabled={busy}>
            Registrar
          </button>
        </p>
      )}

      {task && !closed && (
        <p className={styles.slip}>
          <span>¿La tarea quedó terminada?</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void close()} disabled={busy}>
            Cerrar en Jira
          </button>
        </p>
      )}

      {editing && slip && (
        <SlipDialog
          slip={slip}
          tasks={[]}
          onClose={() => setEditing(false)}
          onSaved={(saved) => {
            setEditing(false)
            onSlip(block.id, saved)
            onNotice(
              saved.jira_error ? `Se guardó, pero no se copió a Jira: ${saved.jira_error}` : 'Trabajo ajustado.',
              saved.jira_error ? 'error' : 'success',
            )
          }}
          onDeleted={(_, warning) => {
            setEditing(false)
            onSlip(block.id, null)
            onNotice(warning ?? 'Registro borrado.', warning ? 'error' : 'success')
          }}
        />
      )}
    </div>
  )
}

function toInput(slip: Slip) {
  return {
    block_id: slip.block_id,
    task_key: slip.task_key,
    task_title: slip.task_title,
    start_at: slip.start_at,
    minutes: slip.minutes,
    note: slip.note,
  }
}
