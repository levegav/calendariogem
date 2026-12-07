import { useState, type FormEvent } from 'react'
import { Modal } from '../../components/Modal'
import { WEEKDAY_SHORT } from '../../lib/dates'
import { toSpanishMessage } from '../../lib/errors'
import { TIME_OPTIONS } from '../calendar/reminderForm'
import { TimeInput } from '../calendar/TimeInput'
import { saveSettings } from './plan'
import { DEFAULT_SETTINGS, MAX_BLOCK, MIN_BLOCK, validateSettings, type FlockSettings } from './planner'
import styles from './DayPlanPanel.module.css'

const WEEKDAY_NAMES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const RESERVE_OPTIONS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]
const BLOCK_OPTIONS = [30, 45, 60, 75, 90]

/** Horario de FLOCK: días y horas de trabajo, almuerzo, reserva y duración de los bloques. */
export function FlockSettingsDialog({
  settings,
  userId,
  onClose,
  onSaved,
}: {
  settings: FlockSettings
  userId: string
  onClose: () => void
  onSaved: (settings: FlockSettings) => void
}) {
  const [values, setValues] = useState<FlockSettings>(settings)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const hasLunch = values.lunch_start !== null && values.lunch_end !== null

  const set = <K extends keyof FlockSettings>(key: K, value: FlockSettings[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }))

  function toggleDay(day: number) {
    set(
      'workdays',
      values.workdays.includes(day) ? values.workdays.filter((d) => d !== day) : [...values.workdays, day].sort((a, b) => a - b),
    )
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const problem = validateSettings(values)
    setError(problem)
    if (problem) return
    setSaving(true)
    try {
      await saveSettings(values, userId)
      onSaved(values)
    } catch (err) {
      setError(toSpanishMessage(err))
      setSaving(false)
    }
  }

  return (
    <Modal title="Horario de FLOCK" onClose={onClose} dismissible={!saving}>
      <form className="stack" onSubmit={handleSubmit} noValidate>
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}

        <fieldset className={styles.daysField}>
          <legend>Días de trabajo</legend>
          <div className={`segmented ${styles.days}`}>
            {WEEKDAY_SHORT.map((short, day) => (
              <label key={short} className={values.workdays.includes(day) ? 'is-selected' : undefined}>
                <input
                  type="checkbox"
                  aria-label={WEEKDAY_NAMES[day]}
                  checked={values.workdays.includes(day)}
                  onChange={() => toggleDay(day)}
                />
                {short}
              </label>
            ))}
          </div>
        </fieldset>

        <div className={styles.row}>
          <TimeInput label="Entrada" value={values.work_start} options={TIME_OPTIONS} onChange={(m) => set('work_start', m)} />
          <TimeInput label="Salida" value={values.work_end} options={TIME_OPTIONS} onChange={(m) => set('work_end', m)} />
        </div>

        <label className="check-row">
          <input
            type="checkbox"
            checked={hasLunch}
            onChange={(e) =>
              setValues((prev) => ({
                ...prev,
                lunch_start: e.target.checked ? (DEFAULT_SETTINGS.lunch_start as number) : null,
                lunch_end: e.target.checked ? (DEFAULT_SETTINGS.lunch_end as number) : null,
              }))
            }
          />
          <span className="check-row-title">Almuerzo (no se planifica nada)</span>
        </label>
        {hasLunch && (
          <div className={styles.row}>
            <TimeInput
              label="Almuerzo desde"
              value={values.lunch_start as number}
              options={TIME_OPTIONS}
              onChange={(m) => set('lunch_start', m)}
            />
            <TimeInput
              label="Hasta"
              value={values.lunch_end as number}
              options={TIME_OPTIONS}
              onChange={(m) => set('lunch_end', m)}
            />
          </div>
        )}

        <div className={styles.row}>
          <label className="field">
            <span>Reserva para imprevistos</span>
            <select value={values.reserve_pct} onChange={(e) => set('reserve_pct', Number(e.target.value))}>
              {RESERVE_OPTIONS.map((pct) => (
                <option key={pct} value={pct}>
                  {pct} % del tiempo libre
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Duración de los bloques</span>
            <select value={values.block_minutes} onChange={(e) => set('block_minutes', Number(e.target.value))}>
              {BLOCK_OPTIONS.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes} minutos
                </option>
              ))}
            </select>
          </label>
        </div>

        <p className="muted">
          Si una tarea tiene estimación en Jira, se usa esa (en bloques de {MIN_BLOCK} a {MAX_BLOCK} min). Los cambios se
          aplican al recalcular o desde mañana.
        </p>

        <label className="check-row">
          <input
            type="checkbox"
            checked={values.write_outlook}
            onChange={(e) => set('write_outlook', e.target.checked)}
          />
          <span>
            <span className="check-row-title">Escribir el plan en Outlook</span>
            <small className="muted">
              Los bloques aparecen en su calendario de Outlook como "FLOCK · clave · título", en Tentativo, y el trabajo
              registrado como "Slip · clave · título", en Libre; sin alarma y sin invitar a nadie (tarda hasta un
              minuto). Al apagarlo, se borran de Outlook.
            </small>
          </span>
        </label>

        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar horario'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
        </div>
      </form>
    </Modal>
  )
}
