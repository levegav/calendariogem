import type { CSSProperties } from 'react'
import type { CalendarEvent } from './types'

/** Nombre que se muestra para el calendario compartido. */
export const GENERAL_NAME = 'Calendario general'

/** Color fijo del calendario general: un degradado con todos los colores (ver global.css). */
export const GENERAL_COLOR = 'var(--rainbow)'

/**
 * Variables de color de una ficha: la línea con el color del creador, o el
 * arcoíris si está en el calendario general (data-general activa sus estilos).
 */
export function eventStyle(event: CalendarEvent): CSSProperties {
  return {
    '--owner-color': event.is_general ? 'var(--general-tint)' : event.owner.color,
    '--category-color': event.category.color,
  } as CSSProperties
}

/** Fondo de la marca de un recordatorio (punto o línea): el creador o el arcoíris. */
export function eventMark(event: CalendarEvent): string {
  return event.is_general ? GENERAL_COLOR : event.owner.color
}

/** Atributos que activan los estilos propios (calendario general o Outlook). */
export function eventKind(event: CalendarEvent): {
  'data-general'?: true
  'data-outlook'?: true
  'data-jira'?: true
  'data-plan'?: string
  'data-slip'?: true
} {
  if (event.outlook) return { 'data-outlook': true }
  if (event.slip) return { 'data-slip': true }
  if (event.jira) return { 'data-jira': true }
  if (event.plan) return { 'data-plan': event.plan.block.status }
  return event.is_general ? { 'data-general': true } : {}
}

/** "Reunión, calendario general, creado por Ana" (para lectores de pantalla y la ayuda al pasar el mouse). */
export function eventOrigin(event: CalendarEvent, separator = ', '): string {
  if (event.outlook) return `calendario de Outlook de ${event.owner.full_name}`
  if (event.jira) return `tarea de Jira de ${event.owner.full_name}`
  if (event.plan) return `plan de FLOCK de ${event.owner.full_name} (simulación)`
  if (event.slip) return `trabajo registrado en FLOCK por ${event.owner.full_name}`
  const creator = `creado por ${event.owner.full_name}`
  return event.is_general ? `${GENERAL_NAME.toLowerCase()}${separator}${creator}` : creator
}

/** "Creado por: Ana", "Calendario de: Ana" (Outlook) o "Tarea de Jira de: Ana". */
export function ownerLabel(event: CalendarEvent): string {
  const prefix = event.outlook
    ? 'Calendario de'
    : event.jira
      ? 'Tarea de Jira de'
      : event.plan
        ? 'Plan de FLOCK de'
        : event.slip
          ? 'Trabajo registrado por'
          : 'Creado por'
  return `${prefix}: ${event.owner.full_name}`
}
