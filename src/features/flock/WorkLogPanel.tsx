import { useCallback, useEffect, useState } from 'react'
import { Icon } from '../../components/Icon'
import { addDays, formatLongDate, formatTime, formatWeekRange, startOfWeek, toCostaRica, todayKey } from '../../lib/dates'
import { toSpanishMessage } from '../../lib/errors'
import { formatDuration } from './planner'
import { SlipDialog } from './SlipDialog'
import { listSlips, totalsByDay, type Slip } from './slips'
import type { JiraTask } from './tasks'
import styles from './WorkLogPanel.module.css'

/**
 * Trabajo registrado (Slips) de una semana: por día, con totales. Desde aquí
 * se registra trabajo a mano y se ajusta o borra lo registrado.
 */
export function WorkLogPanel({ tasks, site }: { tasks: JiraTask[] | null; site: string | null }) {
  const today = todayKey()
  const [week, setWeek] = useState(() => startOfWeek(today))
  const [slips, setSlips] = useState<Slip[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /** null = cerrado; 'nuevo' = registrar a mano; un Slip = ajustarlo. */
  const [editing, setEditing] = useState<Slip | 'nuevo' | null>(null)

  const load = useCallback(() => listSlips(week, addDays(week, 7)), [week])

  useEffect(() => {
    let cancelled = false
    load().then(
      (data) => !cancelled && (setSlips(data), setError(null)),
      (err) => !cancelled && setError(toSpanishMessage(err)),
    )
    return () => {
      cancelled = true
    }
  }, [load])

  async function reload(message: string, failed = false) {
    setEditing(null)
    if (failed) {
      setError(message)
      setNotice(null)
    } else {
      setNotice(message)
      setError(null)
    }
    try {
      setSlips(await load())
    } catch (err) {
      setError(toSpanishMessage(err))
    }
  }

  const { byDay, total } = totalsByDay(slips ?? [])
  const days = [...byDay.keys()].sort().reverse()

  return (
    <div className="stack">
      <div className={styles.header}>
        <div className={styles.week}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setWeek(addDays(week, -7))} aria-label="Semana anterior">
            <Icon name="chevronLeft" size={18} />
          </button>
          <h2>{formatWeekRange(week)}</h2>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setWeek(addDays(week, 7))}
            disabled={addDays(week, 7) > today}
            aria-label="Semana siguiente"
          >
            <Icon name="chevronRight" size={18} />
          </button>
          {week !== startOfWeek(today) && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setWeek(startOfWeek(today))}>
              Esta semana
            </button>
          )}
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setEditing('nuevo')}
          disabled={!tasks || tasks.length === 0}
          title={!tasks ? 'Primero hay que consultar las tareas de Jira' : undefined}
        >
          <Icon name="plus" size={18} />
          Registrar trabajo
        </button>
      </div>

      {notice && (
        <p className="alert alert-success" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}

      {!slips ? (
        !error && <p className="page-loading">Cargando el trabajo registrado…</p>
      ) : slips.length === 0 ? (
        <div className="card empty-state">
          <h2>Sin trabajo registrado esta semana</h2>
          <p>Se registra al marcar un bloque del plan como cumplido, o a mano con "Registrar trabajo".</p>
        </div>
      ) : (
        <>
          <p className={`card ${styles.total}`}>
            <strong>{formatDuration(total)}</strong>
            <span>registradas en la semana</span>
          </p>
          {days.map((day) => (
            <section key={day} className="stack" aria-label={formatLongDate(day)}>
              <h3 className={styles.day}>
                <span>{formatLongDate(day)}</span>
                <span className="muted">{formatDuration(byDay.get(day) ?? 0)}</span>
              </h3>
              <ul className={styles.list}>
                {slips
                  .filter((s) => toCostaRica(s.start_at).date === day)
                  .map((slip) => (
                    <SlipItem key={slip.id} slip={slip} site={site} onEdit={() => setEditing(slip)} />
                  ))}
              </ul>
            </section>
          ))}
        </>
      )}

      {editing && (
        <SlipDialog
          slip={editing === 'nuevo' ? undefined : editing}
          tasks={tasks ?? []}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            const date = toCostaRica(saved.start_at).date
            if (date < week || date >= addDays(week, 7)) setWeek(startOfWeek(date))
            void reload(
              saved.jira_error ? `Se guardó, pero no se copió a Jira: ${saved.jira_error}` : 'Trabajo registrado y copiado a Jira.',
              Boolean(saved.jira_error),
            )
          }}
          onDeleted={(_, warning) => void reload(warning ?? 'Registro borrado.', Boolean(warning))}
        />
      )}
    </div>
  )
}

function SlipItem({ slip, site, onEdit }: { slip: Slip; site: string | null; onEdit: () => void }) {
  const start = toCostaRica(slip.start_at).minutes
  return (
    <li className={`card ${styles.item}`}>
      <div className={styles.time}>
        <strong>{formatTime(start)}</strong>
        <span className="muted">{formatDuration(slip.minutes)}</span>
      </div>
      <div className={styles.body}>
        <div className={styles.meta}>
          <span className={styles.key}>{slip.task_key}</span>
          {slip.block_id === null && <span>Registrado a mano</span>}
          {slip.jira_error ? (
            <span className={styles.error} title={slip.jira_error}>
              No se copió a Jira
            </span>
          ) : slip.jira_worklog_id ? (
            <span>En Jira</span>
          ) : null}
        </div>
        {site ? (
          <a className={styles.title} href={`${site}/browse/${slip.task_key}`} target="_blank" rel="noopener noreferrer">
            {slip.task_title ?? slip.task_key}
            <Icon name="external" size={15} />
          </a>
        ) : (
          <span className={styles.title}>{slip.task_title ?? slip.task_key}</span>
        )}
        {slip.note && <p className={styles.note}>{slip.note}</p>}
      </div>
      <div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onEdit}>
          {slip.jira_error ? 'Ajustar o reintentar' : 'Ajustar'}
        </button>
      </div>
    </li>
  )
}
