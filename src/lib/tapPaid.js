import { useCallback } from 'react'
import { useData } from './DataContext'
import { sidesOnPaid } from './offSchedule'

/**
 * Whether marking `inst` paid would change which of bill t's other entries are
 * counted (lib/offSchedule sidesOnPaid: the move of the bill's next due month
 * that paying writes). `rows` are the rows as read, kept and set aside alike.
 * An already paid row, or one with no bill, changes nothing by this.
 */
export function payChangesOthers(inst, t, rows) {
  if (!inst || inst.paid || !t) return false
  const { stop, start } = sidesOnPaid(inst, t, rows)
  return stop.length > 0 || start.length > 0
}

/**
 * The one-tap Paid (a card's circle, the Matrix's Mark paid). When paying the
 * row would change which other entries of its bill count, the tap opens the
 * row's sheet through `open`, which names them by month under its Paid switch,
 * and pays nothing: the change is made there, seen. Otherwise it pays, or
 * un-pays, exactly as setPaid does. Returns whether it wrote.
 */
export function useTapPaid(open) {
  const { setPaid, templateFor, instances, offSchedule } = useData()
  return useCallback((inst, paid) => {
    // An un-tick (a paid row) changes nothing by this, so it is never held.
    if (payChangesOthers(inst, templateFor?.(inst.templateKey), [...(instances ?? []), ...(offSchedule ?? [])])) {
      open(inst)
      return false
    }
    setPaid(inst, paid)
    return true
  }, [setPaid, templateFor, instances, offSchedule, open])
}
