import { useCallback, useEffect, useMemo, useState } from 'react'
import { Icon } from '../../components/Icon'
import { addDays, formatLongDate, formatTime, toCostaRica, todayKey, weekday } from '../../lib/dates'
import { toSpanishMessage } from '../../lib/errors'
import { useNowMinutes } from '../../lib/useNowMinutes'
import type { CalendarEvent } from '../calendar/types'
import { BlockWork } from './BlockWork'
import { addConfirmed, readConfirmed, removeConfirmed } from './confirmed'
import styles from './DayPlanPanel.module.css'
import { FlockSettingsDialog } from './FlockSettingsDialog'
import {
  describeRecalculation,
  ensureTodayPlan,
  getPlanDay,
  getSettings,
  listDayMeetings,
  listMissedBlocks,
  listPlanBlocks,
  recalculateToday,
  setBlockStatus,
  type BlockStatus,
  type PlanBlock,
  type PlanDayInfo,
} from './plan'
import {
  busyFromMeetings,
  countMisses,
  hasLaterPlannedBlock,
  LATER_BLOCK_NOTICE,
  missLabel,
  describeScore,
  formatDuration,
  freeWindows,
  plannable,
  scoreTask,
  totalMinutes,
  type FlockSettings,
} from './planner'
import { listSlips, slipAfterMark, type Slip } from './slips'
import type { JiraTask } from './tasks'

const PENDING_SHOWN = 5

interface Loaded {
  settings: FlockSettings
  blocks: PlanBlock[]
  meetings: CalendarEvent[]
  day: PlanDayInfo | null
  /** Bloques "no cumplido" del último año (para contar las veces por tarea). */
  missed: Awaited<ReturnType<typeof listMissedBlocks>>
  /** Trabajo registrado hoy (los Slips de los bloques cumplidos y los registrados a mano). */
  slips: Slip[]
}

/**
 * Plan del día de FLOCK: bloques de trabajo para hoy según el puntaje de las
 * tareas, el horario, las reuniones de Outlook y los recordatorios del
 * Calendario GEM. Al marcar un bloque como cumplido se registra el trabajo
 * (Slip), que se copia a Jira; en Outlook, solo si se activa en Horario.
 */
export function DayPlanPanel({
  tasks,
  userId,
  onTaskClosed,
}: {
  tasks: JiraTask[] | null
  userId: string
  /** Se cerró una tarea en Jira: conviene volver a consultar las tareas. */
  onTaskClosed?: () => void
}) {
  const today = todayKey()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  /** Bloques inactivos que luego se confirmaron con "Sí se cumplió". */
  const [confirmed, setConfirmed] = useState(() => readConfirmed(userId))
  const [editing, setEditing] = useState(false)
  const [showAllPending, setShowAllPending] = useState(false)
  const now = useNowMinutes().minutes

  const load = useCallback(async () => {
    // Con las tareas a mano, la primera vez del día se calcula y se congela el plan.
    if (tasks) await ensureTodayPlan(tasks, userId)
    const [settings, blocks, meetings, day, missed, slips] = await Promise.all([
      getSettings(),
      listPlanBlocks(today, addDays(today, 1)),
      listDayMeetings(userId, today),
      getPlanDay(today),
      listMissedBlocks(),
      listSlips(today, addDays(today, 1)),
    ])
    return { settings, blocks, meetings, day, missed, slips }
  }, [tasks, userId, today])

  useEffect(() => {
    let cancelled = false
    load().then(
      (data) => {
        if (cancelled) return
        setLoaded(data)
        setError(null)
      },
      (err) => !cancelled && setError(toSpanishMessage(err)),
    )
    return () => {
      cancelled = true
    }
  }, [load])

  const byKey = useMemo(() => new Map((tasks ?? []).map((t) => [t.key, t])), [tasks])

  /** Pone (o quita) el Slip de un bloque en lo cargado. */
  const setSlip = useCallback((blockId: number, slip: Slip | null) => {
    setLoaded(
      (prev) =>
        prev && {
          ...prev,
          slips: [...prev.slips.filter((s) => s.block_id !== blockId), ...(slip ? [slip] : [])],
        },
    )
  }, [])

  const showMessage = useCallback((message: string, tone: 'success' | 'error') => {
    if (tone === 'error') {
      setError(message)
      setNotice(null)
    } else {
      setNotice(message)
      setError(null)
    }
  }, [])

  async function recalculate() {
    if (!tasks) return
    setWorking(true)
    setNotice(null)
    try {
      const result = await recalculateToday(tasks, userId)
      setLoaded(await load())
      setError(null)
      setNotice(
        describeRecalculation(
          'Plan recalculado. Se respetaron el bloque en curso, lo de la próxima hora y lo ya marcado.',
          result,
        ),
      )
    } catch (err) {
      setError(toSpanishMessage(err))
    } finally {
      setWorking(false)
    }
  }

  async function mark(block: PlanBlock, status: BlockStatus) {
    const next = block.status === status ? 'planeado' : status
    try {
      await setBlockStatus(block.id, next)
      // Un bloque inactivo que al final sí se cumplió: avisa si Recalcular ya le había dado otro espacio.
      const wasMissed = block.status === 'no_cumplido' && next === 'cumplido'
      setNotice(wasMissed && loaded && hasLaterPlannedBlock(loaded.blocks, block) ? LATER_BLOCK_NOTICE : null)
      if (wasMissed) setConfirmed(addConfirmed(userId, block.id))
      else if (next === 'no_cumplido' && confirmed.has(block.id)) setConfirmed(removeConfirmed(userId, block.id))
      setLoaded(
        (prev) =>
          prev && {
            ...prev,
            blocks: prev.blocks.map((b) => (b.id === block.id ? { ...b, status: next } : b)),
            missed:
              next === 'no_cumplido'
                ? [...prev.missed, { id: block.id, task_key: block.task_key, start_at: block.start_at }]
                : prev.missed.filter((m) => m.id !== block.id),
          },
      )
      // Cumplido = trabajo registrado (se copia a Jira); si deja de estarlo, se borra.
      const current = loaded?.slips.find((s) => s.block_id === block.id)
      const result = await slipAfterMark({ ...block, status: next }, next, current, byKey.get(block.task_key)?.summary)
      setSlip(block.id, result.slip)
      if (result.warning) setError(result.warning)
    } catch (err) {
      setError(toSpanishMessage(err))
    }
  }

  if (error && !loaded) {
    return (
      <p className="alert alert-error" role="alert">
        {error}
      </p>
    )
  }
  if (!loaded) return <p className="page-loading">Armando el plan del día…</p>

  const { settings, blocks, meetings, day, missed, slips } = loaded
  const misses = countMisses(missed)
  const workday = settings.workdays.includes(weekday(today))
  const { busy, dayOff } = busyFromMeetings(meetings, today)
  const freeMinutes = totalMinutes(freeWindows(settings, busy, settings.work_start))
  // Lo no cumplido queda como registro (inactivo): no cuenta como tiempo planeado.
  const planned = blocks.filter((b) => b.status !== 'no_cumplido').reduce((sum, b) => sum + b.minutes, 0)
  const target = plannable(freeMinutes, settings)
  const meetingMinutes = totalMinutes(busy)

  const plannedKeys = new Set(blocks.map((b) => b.task_key))
  const pending = (tasks ?? [])
    .filter((t) => !plannedKeys.has(t.key))
    .map((task) => ({ task, score: scoreTask(task, today) }))
    .sort((a, b) => b.score.total - a.score.total)
  const shownPending = showAllPending ? pending : pending.slice(0, PENDING_SHOWN)

  return (
    <div className="stack">
      <div className={styles.header}>
        <div>
          <h2>{formatLongDate(today)}</h2>
        </div>
        <div className="actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void recalculate()}
            disabled={working || !tasks || !workday || dayOff}
            title={!tasks ? 'Primero hay que consultar las tareas de Jira' : undefined}
          >
            <Icon name="refresh" size={18} />
            {working ? 'Recalculando…' : 'Recalcular'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)}>
            <Icon name="calendar" size={18} />
            Horario
          </button>
        </div>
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

      {!workday ? (
        <div className="card empty-state">
          <h2>Hoy no es día laboral</h2>
          <p>Según su horario, hoy no hay plan. Puede cambiar los días en Horario.</p>
        </div>
      ) : dayOff ? (
        <div className="card empty-state">
          <h2>Hoy está fuera de la oficina</h2>
          <p>Outlook muestra el día completo como "Fuera de la oficina", así que no hay plan.</p>
        </div>
      ) : (
        <>
          <div className={styles.summary} aria-label="Resumen del día">
            <div className={`card ${styles.stat}`}>
              <strong>{formatDuration(freeMinutes)}</strong>
              <span>libres ({formatTime(settings.work_start)} a {formatTime(settings.work_end)})</span>
            </div>
            <div className={`card ${styles.stat}`}>
              <strong>{formatDuration(meetingMinutes)}</strong>
              <span>en reuniones y recordatorios</span>
            </div>
            <div className={`card ${styles.stat}`} data-tone="plan">
              <strong>{formatDuration(planned)}</strong>
              <span>planeadas (meta {formatDuration(target)})</span>
            </div>
            <div className={`card ${styles.stat}`}>
              <strong>{formatDuration(Math.max(0, freeMinutes - planned))}</strong>
              <span>de reserva ({settings.reserve_pct} %)</span>
            </div>
          </div>

          {!tasks && (
            <p className="alert alert-warning">
              No se pudieron consultar las tareas de Jira: se muestra el plan guardado.
            </p>
          )}

          {blocks.length === 0 ? (
            <div className="card empty-state">
              <h2>Sin bloques para hoy</h2>
              <p>
                {day
                  ? 'No quedó tiempo libre suficiente (bloques de al menos 30 min) o no hay tareas abiertas.'
                  : 'El plan se arma cuando se pueden consultar las tareas de Jira.'}
              </p>
            </div>
          ) : (
            <ol className={styles.blocks}>
              {blocks.map((block) => {
                const start = toCostaRica(block.start_at).minutes
                const end = start + block.minutes
                const task = byKey.get(block.task_key)
                const score = task ? scoreTask(task, today) : null
                const current = now >= start && now < end
                return (
                  <li key={block.id} className={`card ${styles.block}`} data-status={block.status} data-current={current}>
                    <div className={styles.time}>
                      <strong>{formatTime(start)}</strong>
                      <span>{formatTime(end)}</span>
                      <span className="muted">{formatDuration(block.minutes)}</span>
                    </div>
                    <div className={styles.body}>
                      <div className={styles.meta}>
                        <span className={styles.key} title={`Puntaje: ${score ? describeScore(score) : block.score}`}>
                          {block.task_key}
                        </span>
                        {current && <span className="badge">Ahora</span>}
                        {missLabel(block, misses) && (
                          <span className={styles.miss} data-status={block.status}>
                            {missLabel(block, misses)}
                          </span>
                        )}
                        {task && <span>{task.project.name}</span>}
                      </div>
                      {task ? (
                        <a className={styles.title} href={task.url} target="_blank" rel="noopener noreferrer">
                          {task.summary}
                          <Icon name="external" size={15} />
                        </a>
                      ) : (
                        <span className={styles.title}>
                          {tasks ? 'Ya no está abierta en Jira (o ya no está asignada a usted).' : (block.task_title ?? block.task_key)}
                        </span>
                      )}
                      <BlockWork
                        block={block}
                        slip={slips.find((s) => s.block_id === block.id)}
                        task={task}
                        onSlip={setSlip}
                        onNotice={showMessage}
                        onClosed={onTaskClosed}
                      />
                    </div>
                    <div className={styles.marks} role="group" aria-label={`Resultado de ${block.task_key}`}>
                      {block.status === 'no_cumplido' ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void mark(block, 'cumplido')}
                        >
                          Sí se cumplió
                        </button>
                      ) : block.status === 'cumplido' && confirmed.has(block.id) ? (
                        // Se cumplió al final: solo se puede regresar a gris si fue un error (Recalcular está arriba).
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void mark(block, 'no_cumplido')}
                        >
                          No cumplido
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            aria-pressed={block.status === 'cumplido'}
                            onClick={() => void mark(block, 'cumplido')}
                          >
                            Cumplido
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => void mark(block, 'no_cumplido')}
                          >
                            No cumplido
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
          )}

          {pending.length > 0 && (
            <section className="stack" aria-label="Para otros días">
              <h3>Para otros días ({pending.length})</h3>
              <ul className={styles.pending}>
                {shownPending.map(({ task, score }) => (
                  <li key={task.key}>
                    <span className={styles.key}>{task.key}</span>
                    <span className={styles.pendingTitle}>{task.summary}</span>
                    <span className="muted" title={describeScore(score)}>
                      {score.total} pts
                    </span>
                  </li>
                ))}
              </ul>
              {pending.length > PENDING_SHOWN && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowAllPending((v) => !v)}>
                  {showAllPending ? 'Ver menos' : `Ver las ${pending.length}`}
                </button>
              )}
            </section>
          )}
        </>
      )}

      {editing && (
        <FlockSettingsDialog
          settings={settings}
          userId={userId}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            setEditing(false)
            setLoaded((prev) => prev && { ...prev, settings: next })
            setNotice('Horario guardado. Se aplica al recalcular o desde mañana.')
          }}
        />
      )}
    </div>
  )
}
