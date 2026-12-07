import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Icon } from '../../components/Icon'
import { todayKey } from '../../lib/dates'
import { toSpanishMessage } from '../../lib/errors'
import { useAuth } from '../auth/AuthContext'
import { fetchTasks, getJiraConnection, TasksError, type JiraConnection, type TasksResult } from './api'
import { DayPlanPanel } from './DayPlanPanel'
import { JiraConnectionForm } from './JiraConnectionForm'
import {
  dueLabel,
  dueState,
  filterTasks,
  projectsOf,
  SORT_LABELS,
  sortTasks,
  summarize,
  type JiraTask,
  type SortMode,
} from './tasks'
import styles from './TasksPage.module.css'

type LoadError = { message: string; code: string | null }

const TIME = new Intl.DateTimeFormat('es-CR', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Costa_Rica' })

/** Códigos en los que hay que revisar la conexión (token, sitio o permisos). */
const CONNECTION_CODES = ['token_invalido', 'no_encontrado', 'sin_permiso', 'sin_conexion']

type Tab = 'tareas' | 'plan'

export function TasksPage() {
  const { state } = useAuth()
  const userId = state.status === 'signedIn' ? state.profile.id : ''
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('vista') === 'plan' ? 'plan' : 'tareas'
  // undefined = cargando; null = todavía no se conectó.
  const [connection, setConnection] = useState<JiraConnection | null | undefined>(undefined)
  const [connectionError, setConnectionError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [result, setResult] = useState<TasksResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<LoadError | null>(null)
  const [query, setQuery] = useState('')
  const [project, setProject] = useState('')
  const [sort, setSort] = useState<SortMode>('vencimiento')

  const loadTasks = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      setResult(await fetchTasks())
    } catch (err) {
      setLoadError({
        message: err instanceof TasksError ? err.message : toSpanishMessage(err),
        code: err instanceof TasksError ? err.code : null,
      })
    } finally {
      setLoading(false)
    }
  }, [])

  const loadConnection = useCallback(async () => {
    try {
      const current = await getJiraConnection()
      setConnection(current)
      setConnectionError(null)
      return current
    } catch (err) {
      setConnectionError(toSpanishMessage(err))
      return undefined
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    getJiraConnection().then(
      (current) => {
        if (cancelled) return
        setConnection(current)
        if (current) void loadTasks()
      },
      (err) => {
        if (!cancelled) setConnectionError(toSpanishMessage(err))
      },
    )
    return () => {
      cancelled = true
    }
  }, [loadTasks])

  async function handleSaved() {
    setEditing(false)
    setResult(null)
    await loadConnection()
    await loadTasks()
    // El estado (cuenta, token inválido) lo deja la consulta.
    await loadConnection()
  }

  function handleRemoved() {
    setEditing(false)
    setResult(null)
    setLoadError(null)
    setConnection(null)
  }

  const today = todayKey()
  const tasks = useMemo(() => result?.tasks ?? [], [result])
  const projects = useMemo(() => projectsOf(tasks), [tasks])
  const visible = useMemo(() => sortTasks(filterTasks(tasks, query, project), sort), [tasks, query, project, sort])
  const counts = summarize(tasks, today)

  if (connectionError) {
    return (
      <section className="stack narrow-wide">
        <h1>Tareas</h1>
        <p className="alert alert-error" role="alert">
          {connectionError}
        </p>
      </section>
    )
  }

  if (connection === undefined) return <p className="page-loading">Cargando…</p>

  if (connection === null || editing) {
    return (
      <section className="stack narrow-wide">
        <div className="page-header">
          <div>
            <h1>Tareas</h1>
            <p className="muted">Sus tareas de Jira, para priorizar el trabajo (FLOCK).</p>
          </div>
        </div>
        <JiraConnectionForm
          key={connection ? 'editar' : 'nueva'}
          connection={connection}
          onSaved={() => void handleSaved()}
          onRemoved={handleRemoved}
          onCancel={connection ? () => setEditing(false) : undefined}
        />
      </section>
    )
  }

  const needsConnection = loadError?.code ? CONNECTION_CODES.includes(loadError.code) : false
  const accountName = result?.account.name ?? connection.account_name

  return (
    <section className="stack narrow-wide">
      <div className="page-header">
        <div>
          <h1>Tareas</h1>
          <p className="muted">
            {accountName ? `${accountName} · ` : ''}
            {connection.site.replace(/^https:\/\//, '')}
            {result && <> · Actualizado a las {TIME.format(new Date(result.fetchedAt))}</>}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => void loadTasks()} disabled={loading}>
            <Icon name="refresh" size={18} />
            {loading ? 'Consultando…' : 'Actualizar'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)} disabled={loading}>
            <Icon name="key" size={18} />
            Conexión con Jira
          </button>
        </div>
      </div>

      {loadError && (
        <div className="alert alert-error stack" role="alert">
          <span>{loadError.message}</span>
          {needsConnection && (
            <span>
              <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)}>
                Revisar la conexión
              </button>
            </span>
          )}
        </div>
      )}

      <fieldset className={`segmented ${styles.tabs}`}>
        <legend className="sr-only">Vista</legend>
        {(
          [
            ['tareas', 'Tareas'],
            ['plan', 'Plan del día'],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className={tab === value ? 'is-selected' : undefined}>
            <input
              type="radio"
              name="vista-tareas"
              checked={tab === value}
              onChange={() => setParams(value === 'plan' ? { vista: 'plan' } : {})}
            />
            {label}
          </label>
        ))}
      </fieldset>

      {tab === 'plan' && (result || !loading) && userId && <DayPlanPanel tasks={result?.tasks ?? null} userId={userId} />}

      {tab === 'tareas' && result && (
        <>
          <div className={styles.summary} aria-label="Resumen">
            <div className={`card ${styles.stat}`}>
              <strong>{counts.total}</strong>
              <span>{counts.total === 1 ? 'tarea abierta' : 'tareas abiertas'}</span>
            </div>
            <div className={`card ${styles.stat}`} data-tone={counts.vencidas ? 'danger' : undefined}>
              <strong>{counts.vencidas}</strong>
              <span>{counts.vencidas === 1 ? 'vencida' : 'vencidas'}</span>
            </div>
            <div className={`card ${styles.stat}`} data-tone={counts.hoy ? 'warning' : undefined}>
              <strong>{counts.hoy}</strong>
              <span>{counts.hoy === 1 ? 'vence hoy' : 'vencen hoy'}</span>
            </div>
          </div>

          {result.truncated && (
            <p className="alert alert-warning">Tiene más de 300 tareas abiertas: se muestran las primeras 300.</p>
          )}

          {tasks.length > 0 && (
            <div className={styles.toolbar}>
              <label className={`field ${styles.search}`}>
                <span className="sr-only">Buscar</span>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar tareas"
                />
              </label>
              {projects.length > 1 && (
                <label className="field">
                  <span className="sr-only">Proyecto</span>
                  <select value={project} onChange={(e) => setProject(e.target.value)}>
                    <option value="">Todos los proyectos</option>
                    {projects.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="field">
                <span className="sr-only">Ordenar por</span>
                <select value={sort} onChange={(e) => setSort(e.target.value as SortMode)}>
                  {(Object.keys(SORT_LABELS) as SortMode[]).map((mode) => (
                    <option key={mode} value={mode}>
                      Ordenar: {SORT_LABELS[mode]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {tasks.length === 0 ? (
            <div className="card empty-state">
              <h2>Sin tareas abiertas</h2>
              <p>No tiene tareas asignadas pendientes en Jira.</p>
            </div>
          ) : visible.length === 0 ? (
            <p className="muted">Ninguna tarea coincide con la búsqueda.</p>
          ) : (
            <ul className={styles.list}>
              {visible.map((task) => (
                <TaskItem key={task.key} task={task} today={today} />
              ))}
            </ul>
          )}
        </>
      )}

      {!result && loading && <p className="page-loading">Consultando Jira…</p>}

      <p className={`muted ${styles.note}`}>
        Solo lectura: FLOCK no cambia nada en Jira ni en Outlook. Las tareas no se guardan en el Calendario GEM; del plan
        del día solo se guardan las claves (por ejemplo, LIT-88), las horas y si se cumplió.
      </p>
    </section>
  )
}

function TaskItem({ task, today }: { task: JiraTask; today: string }) {
  const state = dueState(task.dueDate, today)
  return (
    <li className={`card ${styles.item}`} data-due={state}>
      <div className={styles.meta}>
        <span className={styles.key}>{task.key}</span>
        <span>{task.project.name}</span>
        {task.issueType && <span>{task.issueType}</span>}
      </div>
      <a className={styles.title} href={task.url} target="_blank" rel="noopener noreferrer">
        {task.summary}
        <Icon name="external" size={15} />
      </a>
      <div className={styles.badges}>
        <span className={`badge ${task.status.category === 'new' ? 'badge-muted' : ''}`}>{task.status.name}</span>
        {task.priority && (
          <span className="badge badge-muted" data-rank={task.priority.rank}>
            Prioridad: {task.priority.name}
          </span>
        )}
        <span className={styles.due} data-due={state}>
          {dueLabel(task.dueDate, today)}
        </span>
      </div>
    </li>
  )
}
