import { useEffect, useState } from 'react'
import { todayParts } from './dates'

const same = (a, b) => a.y === b.y && a.m === b.m && a.day === b.day

/**
 * Today's date, kept live. The old code captured the date once at render, so an
 * app left open overnight (or a PWA resumed days later) kept showing yesterday's
 * TODAY line, stale overdue flags, and never rolled into the new month.
 * Re-checks on an interval, on tab focus, and on resume.
 */
export function useToday() {
  const [today, setToday] = useState(todayParts)

  useEffect(() => {
    const check = () => setToday((prev) => {
      const now = todayParts()
      return same(prev, now) ? prev : now
    })
    const id = setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [])

  return today
}
