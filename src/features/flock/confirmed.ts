/**
 * Bloques que estaban "no cumplido" (inactivos) y luego se confirmaron con
 * "Sí se cumplió". Se recuerdan en este dispositivo para no volver a mostrarles
 * Cumplido / No cumplido, sino Recalcular (para liberar el otro bloque de la tarea).
 */
const KEY = 'flock-confirmados'
const MAX = 200

function read(userId: string): number[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(`${KEY}:${userId}`) ?? '[]')
    return Array.isArray(saved) ? saved.filter((id): id is number => Number.isInteger(id)) : []
  } catch {
    return []
  }
}

export function readConfirmed(userId: string): Set<number> {
  return new Set(read(userId))
}

export function addConfirmed(userId: string, blockId: number): Set<number> {
  const ids = [...read(userId).filter((id) => id !== blockId), blockId].slice(-MAX)
  try {
    localStorage.setItem(`${KEY}:${userId}`, JSON.stringify(ids))
  } catch {
    // sin almacenamiento local: solo dura mientras la página esté abierta
  }
  return new Set(ids)
}
