import { useState, type FormEvent } from 'react'
import { PasswordInput } from '../../components/PasswordInput'
import { toSpanishMessage } from '../../lib/errors'
import { deleteJiraConnection, saveJiraConnection, type JiraConnection } from './api'
import { JIRA_SITE_PATTERN, normalizeJiraSite } from './tasks'

const TOKEN_URL = 'https://id.atlassian.com/manage-profile/security/api-tokens'

/** Sitio, correo y API token de Jira de la persona. El token no se vuelve a mostrar. */
export function JiraConnectionForm({
  connection,
  onSaved,
  onRemoved,
  onCancel,
}: {
  connection: JiraConnection | null
  onSaved: () => void
  onRemoved: () => void
  onCancel?: () => void
}) {
  const [site, setSite] = useState(connection?.site.replace(/^https:\/\//, '') ?? '')
  const [email, setEmail] = useState(connection?.email ?? '')
  const [token, setToken] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    if (!JIRA_SITE_PATTERN.test(normalizeJiraSite(site))) {
      setError('Escriba el sitio de Jira de la empresa, por ejemplo: empresa.atlassian.net')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Escriba el correo con el que entra a Jira.')
      return
    }
    if (token.trim().length < 20 || /\s/.test(token.trim())) {
      setError('Pegue el API token completo, sin espacios.')
      return
    }
    setBusy(true)
    try {
      await saveJiraConnection(normalizeJiraSite(site), email, token)
      setToken('')
      onSaved()
    } catch (err) {
      setError(toSpanishMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleRemove() {
    if (!window.confirm('¿Quitar la conexión con Jira?\n\nSe borra el token guardado. Para volver a ver sus tareas deberá pegar un token de nuevo.')) {
      return
    }
    setError(null)
    setBusy(true)
    try {
      await deleteJiraConnection()
      onRemoved()
    } catch (err) {
      setError(toSpanishMessage(err))
      setBusy(false)
    }
  }

  return (
    <form className="card stack" onSubmit={handleSubmit} noValidate>
      <div>
        <h2>Conexión con Jira</h2>
        <p className="muted">
          FLOCK lee sus tareas de Jira con su propio API token. Solo lectura: no cambia nada en Jira.
        </p>
      </div>
      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      <label className="field">
        <span>Sitio de Jira</span>
        <input
          value={site}
          onChange={(e) => setSite(e.target.value)}
          placeholder="empresa.atlassian.net"
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <label className="field">
        <span>Correo de Atlassian</span>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="nombre@empresa.com"
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <div className="field">
        <label className="field">
          <span>{connection ? 'API token nuevo' : 'API token'}</span>
          <PasswordInput
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            placeholder={connection ? 'Pegue el token para reemplazar el guardado' : 'Pegue aquí el token'}
          />
        </label>
        <small className="muted">
          Créelo en{' '}
          <a href={TOKEN_URL} target="_blank" rel="noopener noreferrer">
            id.atlassian.com → Seguridad → Tokens de API
          </a>{' '}
          con «Crear token de API» (el normal, sin alcances). Vence como máximo en un año. Se guarda cifrado y nadie
          puede volver a verlo, ni el administrador.
        </small>
      </div>
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Guardando…' : 'Guardar y consultar'}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
            Cancelar
          </button>
        )}
        {connection && (
          <button type="button" className="btn btn-ghost" onClick={() => void handleRemove()} disabled={busy}>
            Quitar conexión
          </button>
        )}
      </div>
    </form>
  )
}
