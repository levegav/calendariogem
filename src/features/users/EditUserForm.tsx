import { useState, type FormEvent } from 'react'
import { ColorPicker } from '../../components/ColorPicker'
import { normalizeUsername, USERNAME_PATTERN, type UserRole } from '../../lib/auth'
import { isColorAvailable } from '../../lib/colors'
import { toSpanishMessage } from '../../lib/errors'
import type { Profile } from '../auth/AuthContext'
import { setUsername, updateUser } from './api'
import { FlockAccessField } from './FlockAccessField'
import { GeneralAccessField } from './GeneralAccessField'
import { normalizeOutlookEmail, outlookEmailProblem, setOutlookEmail } from './outlook'
import { OutlookEmailField } from './OutlookEmailField'
import { RoleSelect } from './RoleSelect'

export function EditUserForm({
  user,
  users,
  outlookEmail: savedOutlookEmail,
  isSelf,
  onSaved,
  onCancel,
}: {
  user: Profile
  users: Profile[]
  /** Correo de Outlook actual ('' si no tiene). */
  outlookEmail: string
  isSelf: boolean
  onSaved: () => void
  onCancel: () => void
}) {
  const [username, setUsernameValue] = useState(user.username)
  const [fullName, setFullName] = useState(user.full_name)
  const [role, setRole] = useState<UserRole>(user.role)
  const [color, setColor] = useState(user.color)
  const [generalAccess, setGeneralAccess] = useState(user.general_access)
  const [flockAccess, setFlockAccess] = useState(user.flock_access)
  const [outlookEmail, setOutlookEmailValue] = useState(savedOutlookEmail)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    const newUsername = normalizeUsername(username)
    if (!USERNAME_PATTERN.test(newUsername)) {
      setError('El usuario debe tener de 3 a 30 caracteres: letras minúsculas, números, punto, guion o guion bajo.')
      return
    }
    if (!fullName.trim()) {
      setError('Ingrese el nombre completo.')
      return
    }
    if (!isColorAvailable(color, users, user.id)) {
      setError('Elija un color que no use otro usuario.')
      return
    }
    const emailProblem = outlookEmailProblem(outlookEmail)
    if (emailProblem) {
      setError(emailProblem)
      return
    }
    setSubmitting(true)
    try {
      if (newUsername !== user.username) {
        await setUsername(user.id, newUsername)
      }
      await updateUser({
        id: user.id,
        full_name: fullName.trim(),
        role,
        active: user.active,
        color,
        general_access: generalAccess,
        flock_access: flockAccess,
      })
      if (normalizeOutlookEmail(outlookEmail) !== savedOutlookEmail) {
        await setOutlookEmail(user.id, outlookEmail)
      }
      onSaved()
    } catch (err) {
      setError(toSpanishMessage(err))
      setSubmitting(false)
    }
  }

  return (
    <form className="stack" onSubmit={handleSubmit} noValidate>
      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      <div className="field">
        <label className="field">
          <span>Usuario</span>
          <input
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="off"
            value={username}
            onChange={(e) => setUsernameValue(e.target.value)}
          />
        </label>
        <small className="muted">
          {normalizeUsername(username) !== user.username
            ? `A partir de ahora ${isSelf ? 'usted' : 'esta persona'} inicia sesión con «${normalizeUsername(username) || '…'}». La contraseña no cambia.`
            : 'Con este nombre inicia sesión. Sin espacios ni tildes.'}
        </small>
      </div>
      <label className="field">
        <span>Nombre completo</span>
        <input value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </label>
      <RoleSelect value={role} onChange={setRole} disabled={isSelf} />
      {isSelf && <small className="muted">No puede cambiar su propio rol.</small>}
      <GeneralAccessField checked={generalAccess} onChange={setGeneralAccess} />
      <OutlookEmailField value={outlookEmail} onChange={setOutlookEmailValue} />
      <FlockAccessField checked={flockAccess} onChange={setFlockAccess} wasChecked={user.flock_access} />
      <ColorPicker value={color} onChange={setColor} users={users} excludeId={user.id} />
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? 'Guardando…' : 'Guardar'}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={submitting}>
          Cancelar
        </button>
      </div>
    </form>
  )
}
