import { useEffect, useState } from 'react'

// How long a screen waits for the server's copy (DataContext viewConfirmed) before
// it stops saying the wait ends by itself and says what clears it instead.
export const LONG_WAIT_MS = 15000

/**
 * Whether `waiting` has been true for LONG_WAIT_MS without a break, counted from
 * when the calling component first saw it true: from when the wait began if the
 * component was mounted then (the Past months sheet, mounted while closed), else
 * from when it mounted (the pay-ahead panel, mounted on opening). False again the
 * moment the wait ends, and the timer is cleared, so a later wait starts young again.
 * Reads nothing and writes nothing: only a timer of this screen.
 */
export function useLongWait(waiting, ms = LONG_WAIT_MS) {
  const [long, setLong] = useState(false)
  useEffect(() => {
    setLong(false)
    if (!waiting) return undefined
    const timer = setTimeout(() => setLong(true), ms)
    return () => clearTimeout(timer)
  }, [waiting, ms])
  return waiting && long
}
