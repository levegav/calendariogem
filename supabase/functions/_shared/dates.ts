/**
 * Fechas en hora de Costa Rica (UTC−6 todo el año, sin horario de verano).
 * Las usan la app (src/lib/dates.ts las reexporta) y las Edge Functions, para
 * que el plan del día se calcule igual en los dos lados.
 *
 * Un día es texto "AAAA-MM-DD" (DateKey) y la hora, minutos desde la medianoche.
 */

const OFFSET_MINUTES = -6 * 60

export type DateKey = string

export const MINUTES_PER_DAY = 24 * 60

function keyToUtc(key: DateKey): Date {
  return new Date(`${key}T00:00:00Z`)
}

function utcToKey(date: Date): DateKey {
  return date.toISOString().slice(0, 10)
}

/** Día y minutos en Costa Rica de un instante. */
export function toCostaRica(instant: string | Date): { date: DateKey; minutes: number } {
  const time = typeof instant === 'string' ? new Date(instant).getTime() : instant.getTime()
  const shifted = new Date(time + OFFSET_MINUTES * 60_000)
  return {
    date: utcToKey(shifted),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  }
}

/** Instante (ISO, UTC) de un día y hora de Costa Rica. */
export function fromCostaRica(date: DateKey, minutes = 0): string {
  return new Date(keyToUtc(date).getTime() + (minutes - OFFSET_MINUTES) * 60_000).toISOString()
}

export function todayKey(now: Date = new Date()): DateKey {
  return toCostaRica(now).date
}

export function addDays(key: DateKey, days: number): DateKey {
  const date = keyToUtc(key)
  date.setUTCDate(date.getUTCDate() + days)
  return utcToKey(date)
}

/** Día de la semana con el lunes primero: 0 = lunes … 6 = domingo. */
export function weekday(key: DateKey): number {
  return (keyToUtc(key).getUTCDay() + 6) % 7
}

/** Diferencia en días (b − a). */
export function daysBetween(a: DateKey, b: DateKey): number {
  return Math.round((keyToUtc(b).getTime() - keyToUtc(a).getTime()) / 86_400_000)
}
