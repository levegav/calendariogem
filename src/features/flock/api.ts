import { FunctionsHttpError } from '@supabase/supabase-js'
import { AppError } from '../../lib/errors'
import { supabase } from '../../lib/supabase'
import type { JiraTask } from './tasks'

export type JiraConnectionStatus = 'pendiente' | 'ok' | 'token_invalido' | 'sin_permiso' | 'no_encontrado' | 'error'

/** Conexión con Jira del usuario (nunca incluye el token). */
export interface JiraConnection {
  site: string
  email: string
  status: JiraConnectionStatus
  status_detail: string | null
  account_name: string | null
  checked_at: string | null
  updated_at: string
}

export interface TasksResult {
  account: { name: string | null; email: string; site: string }
  tasks: JiraTask[]
  /** Había más de 300 tareas: solo vienen las primeras. */
  truncated: boolean
  fetchedAt: string
}

/** Error al consultar Jira, con el código para decidir qué mostrar. */
export class TasksError extends AppError {
  code: string | null

  constructor(message: string, code: string | null) {
    super(message)
    this.code = code
  }
}

export async function getJiraConnection(): Promise<JiraConnection | null> {
  const { data, error } = await supabase.rpc('flock_jira_status')
  if (error) throw error
  return ((data as JiraConnection[] | null) ?? [])[0] ?? null
}

/** Guarda (o reemplaza) el sitio, el correo y el token. El token se cifra y no se puede volver a leer. */
export async function saveJiraConnection(site: string, email: string, token: string): Promise<void> {
  const { error } = await supabase.rpc('flock_save_jira', { p_site: site, p_email: email, p_token: token })
  if (error) throw error
}

export async function deleteJiraConnection(): Promise<void> {
  const { error } = await supabase.rpc('flock_delete_jira')
  if (error) throw error
}

/** Llama a la Edge Function flock-jira; sus errores llegan con el mensaje para el usuario. */
export async function invokeFlock<T>(body: Record<string, unknown>, fallback: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>('flock-jira', { body })
  if (error instanceof FunctionsHttpError) {
    const payload = await (error.context as Response).json().catch(() => null)
    throw new TasksError(payload?.error ?? fallback, typeof payload?.code === 'string' ? payload.code : null)
  }
  if (error) throw error
  return data as T
}

/** Consulta en vivo las tareas de Jira (no se guardan en ningún lado). */
export function fetchTasks(): Promise<TasksResult> {
  return invokeFlock<TasksResult>({ action: 'tasks' }, 'No se pudieron consultar las tareas. Intente de nuevo.')
}
