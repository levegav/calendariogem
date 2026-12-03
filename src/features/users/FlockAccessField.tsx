/** Casilla "Usa FLOCK" (al editar un usuario): ve sus tareas de Jira en el menú "Tareas". */
export function FlockAccessField({
  checked,
  wasChecked,
  onChange,
}: {
  checked: boolean
  /** Lo tenía al abrir el formulario: si se quita, se avisa que se borra su conexión. */
  wasChecked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="check-row">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="check-row-title">
          <span className="badge badge-flock">FLOCK</span> Tareas de Jira
        </span>
        <small className="muted">
          {wasChecked && !checked
            ? 'Al guardar se borra su conexión con Jira (y su token). Si vuelve a tenerlo, deberá conectarse de nuevo.'
            : 'Ve el menú "Tareas" con sus tareas de Jira. Cada persona conecta su propia cuenta de Jira.'}
        </small>
      </span>
    </label>
  )
}
