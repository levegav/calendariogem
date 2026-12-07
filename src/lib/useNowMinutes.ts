import { useEffect, useState } from 'react'
import { toCostaRica, type DateKey } from './dates'

/** Día y minuto actuales en Costa Rica; se actualiza cada minuto. */
export function useNowMinutes(): { date: DateKey; minutes: number } {
  const [now, setNow] = useState(() => toCostaRica(new Date()))
  useEffect(() => {
    const timer = window.setInterval(() => setNow(toCostaRica(new Date())), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}
