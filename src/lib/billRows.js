// What a saved change to a bill does to its rows, worked out without writing.
//
// A bill edit judges each row: does it still hold only what the app filled in
// (then it follows the bill, or goes when the bill goes dormant or its schedule
// no longer wants it), or did someone put something of their own in it (then
// it stays as it is). That judgement is only as good as the view it is made
// from, so the caller makes it from a view the server has confirmed.
import { cmpMonth } from './dates'
import { isAdhoc, isPartialRow } from './frequency'
import { signed, earlierFigures, dormantRemovable, staleScheduleRows, scheduleChanged, billRowPatch } from './writeGuards'

/**
 * t: the bill as it was before the change; changed: the fields saved (as
 * templateChanges gives them); stored: the rows as stored.
 * Returns {
 *   dormant: whether the change makes the bill dormant,
 *   removed: rows to delete, kept: rows that stay because they hold the owner's own,
 *   patched: [[row, patch]] rows that follow the bill's new figure or day,
 *   appFigures: (row) => every figure the app itself could have put in that row,
 * }
 */
export function planBillRows(t, changed, stored, today, effectiveAmount) {
  // Rows made by a change to a row that was only shown are left to be filled in
  // from the bill as it now is.
  const affected = stored.filter((i) =>
    i.templateKey === t.key && !i.paid && !isAdhoc(i.id) && !isPartialRow(i) &&
    cmpMonth(i.year, i.month, today.y, today.m) >= 0)
  // The figures the app itself could have put in a row of this bill: the
  // template's own, its history-based one, and (only when the template has no
  // figure, so rows were filled from history) any earlier month's actual.
  const pastRows = t.amount ? [] : stored.filter((i) =>
    i.templateKey === t.key && cmpMonth(i.year, i.month, today.y, today.m) <= 0)
  const appFigures = (i) => [signed(t.type, t.amount), signed(t.type, effectiveAmount(t)), ...earlierFigures(i, pastRows)]
  const withNewFigure = (i) => ('amount' in changed ? [...appFigures(i), changed.amount] : appFigures(i))

  if (changed.active === false) {
    // Going dormant: clear the unpaid FUTURE rows the app itself would put
    // back, leave the current month alone, and keep any row that carries
    // something the user entered.
    const removed = []
    let kept = 0
    for (const i of affected) {
      if (cmpMonth(i.year, i.month, today.y, today.m) <= 0) continue
      if (dormantRemovable(i, withNewFigure(i))) removed.push(i)
      else kept++
    }
    return { dormant: true, removed, kept, patched: [], appFigures }
  }

  // A schedule change takes away the future rows the new schedule no longer
  // wants, but only those the app filled in itself (same rule as going
  // dormant). The current month is never touched.
  const stale = scheduleChanged(t, changed)
    ? staleScheduleRows({ ...t, ...changed }, stored, today, withNewFigure)
    : { removable: [], kept: 0 }
  const gone = new Set(stale.removable.map((i) => i.id))
  const patched = []
  for (const i of affected) {
    if (gone.has(i.id)) continue
    const patch = billRowPatch(t, changed, i, appFigures(i))
    if (Object.keys(patch).length) patched.push([i, patch])
  }
  return { dormant: false, removed: stale.removable, kept: stale.kept, patched, appFigures }
}

// Whether a change to a bill can remove rows (and so offers an Undo for them).
export const billChangeRemovesRows = (t, changed) => changed.active === false || scheduleChanged(t, changed)

// ------------------------------------------- bill edits made from a stale view
//
// A bill edit saved while the view is not confirmed by the server cannot judge
// its rows yet. It saves the bill at once and records on the bill, in the same
// write, what the bill was before (`rowsFrom`): the fields the edit changed, as
// they were. A later edit before the rows are judged adds the fields it changes
// that are not recorded yet, so the record always holds the bill as its rows
// last saw it. Once a confirmed view shows a bill with a record, its rows are
// judged once, from that state to the bill as it now is, and the record is
// removed in the same batch. Being on the bill, the record survives a restart
// and is seen by any device; a bill without one is never re-judged, so a ledger
// with nothing pending is never written to.

/**
 * A stored record as { fields, absent }, or null when it has any other shape:
 * fields a plain object, absent a list of field names (either may be missing).
 */
export function recordOf(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null
  const fields = r.fields ?? {}
  const absent = r.absent ?? []
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return null
  if (!Array.isArray(absent) || absent.some((k) => typeof k !== 'string')) return null
  return { fields, absent }
}

/**
 * The record to save with a bill edit made from an unconfirmed view: t is the
 * bill as this device holds it (with any record already on it), changed is
 * templateChanges(t, ...). { fields: { key: value before }, absent: [keys] }.
 */
export function rowsFromRecord(t, changed) {
  const was = recordOf(t.rowsFrom) || { fields: {}, absent: [] }
  const fields = { ...was.fields }
  const absent = [...was.absent]
  for (const k of Object.keys(changed)) {
    if (k in fields || absent.includes(k)) continue
    if (t[k] === undefined) absent.push(k)
    else fields[k] = t[k]
  }
  return { fields, absent }
}

/**
 * The bill as its rows last saw it, and what has changed since, from a bill
 * that carries a record: { before, changed }, or null for a bill without one.
 * `changed` holds only the fields whose value differs now (null for a field
 * the bill no longer has).
 */
export function pendingBillEdit(t) {
  if (!t || !('rowsFrom' in t) || t.rowsFrom === undefined) return null
  const { rowsFrom: _record, ...now } = t
  // A record of any other shape (only a hand-edited document has one) says
  // nothing usable: no row is judged from it, and it is removed.
  const rec = recordOf(t.rowsFrom)
  if (!rec) return { before: now, changed: {} }
  const before = { ...now, ...rec.fields }
  for (const k of rec.absent) delete before[k]
  const changed = {}
  for (const k of [...Object.keys(rec.fields), ...rec.absent]) {
    if (JSON.stringify(before[k] ?? null) !== JSON.stringify(now[k] ?? null)) changed[k] = now[k] ?? null
  }
  return { before, changed }
}

/**
 * The rows of every bill that carries a record, judged from `stored` (a view
 * the server has confirmed): [{ t, before, changed, plan }]. plan is null when
 * the edits cancelled out (only the record is to be removed).
 */
export function pendingBillRows(templates, stored, today, effectiveAmount) {
  const out = []
  for (const t of templates) {
    const p = pendingBillEdit(t)
    if (!p) continue
    const plan = Object.keys(p.changed).length ? planBillRows(p.before, p.changed, stored, today, effectiveAmount) : null
    out.push({ t, ...p, plan })
  }
  return out
}
