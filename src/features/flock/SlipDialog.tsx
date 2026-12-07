import { useState, type FormEvent } from 'react'
import { Modal } from '../../components/Modal'
import { addDays, fromCostaRica, toCostaRica, todayKey } from '../../lib/dates'
import { toSpanishMessage } from '../../lib/errors'
import { TIME_OPTIONS } from '../calendar/reminderForm'
import { TimeInput } from '../calendar/TimeInput'
import styles from './DayPlanPanel.module.css'
import {
  deleteSlip,
  MAX_DAYS_BACK,
  MAX_NOTE,
  MAX_SLIP_MINUTES,
  MIN_SLIP_MINUTES,
  saveSlip,
  validateSlip,
  type Slip,
} from './slips'
import type { JiraTask } from './tasks'

/** Hora de inicio por defecto al registrar a mano: hace una hora, redondeada a 15 min. */
function defaultStart(now: Date): number {
  const minutes = toCostaRica(now).minutes - 60
  return Math.max(0, Math.floor(minutes / 15) * 15)
}

/**
 * Registrar trabajo (sin Slip) o ajustar uno (con Slip): tarea, día, hora,
 * minutos y una nota opcional. Al guardar se copia a Jira como registro de tiempo.
 */
export function SlipDialog({
  slip,
  tasks,
  onClose,
  onSaved,
  onDeleted,
}: {
  slip?: Slip
  /** Tareas abiertas, para elegir al registrar a mano. */
  tasks: JiraTask[]
  onClose: () => void
  onSaved: (slip: Slip) => void
  onDeleted?: (id: number, warning: string | null) => void
}) {
  const today = todayKey()
  const [taskKey, setTaskKey] = useState(slip?.task_key ?? '')
  const [date, setDate] = useState(() => (slip ? toCostaRica(slip.start_at).date : today))
  const [time, setTime] = useState(() => (slip ? toCostaRica(slip.start_at).minutes : defaultStart(new Date())))
  const [minutes, setMinutes] = useState(String(slip?.minutes ?? 60))
  const [note, setNote] = useState(slip?.note ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const task = tasks.find((t) => t.key === taskKey)
    if (!slip && !task) {
      setError('Elija la tarea.')
      return
    }
    const problem = validateSlip({ minutes: Number(minutes), note, date }, today)
    setError(problem)
    if (problem) return
    setBusy(true)
    try {
      const saved = await saveSlip({
        slip_id: slip?.id,
        block_id: slip?.block_id ?? null,
        task_key: slip?.task_key ?? taskKey,
        task_title: task?.summary ?? slip?.task_title ?? null,
        start_at: fromCostaRica(date, time),
        minutes: Number(minutes),
        note: note.trim() || null,
      })
      onSaved(saved)
    } catch (err) {
      setError(toSpanishMessage(err))
      setBusy(false)
    }
  }

  async function handleDelete() {
    if (!slip || !onDeleted) return
    if (!window.confirm('¿Borrar este registro de trabajo? También se quita de Jira y de Outlook.')) return
    setBusy(true)
    try {
      onDeleted(slip.id, await deleteSlip(slip.id))
    } catch (err) {
      setError(toSpanishMessage(err))
      setBusy(false)
    }
  }

  return (
    <Modal title={slip ? 'Ajustar trabajo registrado' : 'Registrar trabajo'} onClose={onClose} dismissible={!busy}>
      <form className="stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}

        {slip ? (
          <p>
            <strong>{slip.task_key}</strong>
            {slip.task_title ? ` · ${slip.task_title}` : ''}
          </p>
        ) : (
          <label className="field">
            <span>Tarea</span>
            <select value={taskKey} onChange={(e) => setTaskKey(e.target.value)} required>
              <option value="">Elija una tarea…</option>
              {tasks.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.key} · {t.summary}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className={styles.row}>
          <label className="field">
            <span>Día</span>
            <input
              type="date"
              value={date}
              min={addDays(today, -MAX_DAYS_BACK)}
              max={today}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </label>
          <TimeInput label="Desde" value={time} options={TIME_OPTIONS} onChange={setTime} />
          <label className="field">
            <span>Minutos</span>
            <input
              type="number"
              inputMode="numeric"
              min={MIN_SLIP_MINUTES}
              max={MAX_SLIP_MINUTES}
              step={5}
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              required
            />
          </label>
        </div>

        <label className="field">
          <span>Nota (opcional)</span>
          <textarea
            rows={3}
            maxLength={MAX_NOTE}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Qué se hizo. Se copia como comentario del registro de tiempo en Jira."
          />
        </label>

        <p className="muted">
          Se copia a Jira como registro de tiempo (lo ven quienes tienen acceso a la tarea) y, si escribe el plan en
          Outlook, como cita en Libre.
        </p>

        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Guardando…' : 'Guardar'}
          </button>
          {slip && onDeleted && (
            <button type="button" className="btn btn-danger" onClick={() => void handleDelete()} disabled={busy}>
              Borrar
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
        </div>
      </form>
    </Modal>
  )
}
