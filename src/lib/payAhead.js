// Paying a bill ahead, for a month nobody has opened yet.
//
// Opening a month (lib/materialize planMonthWrites) writes one row per occurrence
// of each active bill that has no row yet. Paying ahead writes exactly that row,
// ticked, and nothing else: same id, same fields, then paid and userOverride as
// a tick sets them. Opening the month later finds the row there and leaves it.
import { advanceNextDue, isDueIn, isAdhoc } from './frequency'
import { newRow, newSlots } from './materialize'

// The occurrences of bill t in month y/m that opening the month would add a row
// for (lib/materialize newSlots: the bill is active, the month may be opened, no
// stored row is that occurrence and no document has its id), each { occ, id,
// idSeq }. `monthRows` are the stored rows of that month; `hasId` asks the whole
// store. Balances are never paid, so they have none.
export function unopenedSlots(t, y, m, monthRows, hasId, today) {
  if (t?.type === 'Balance') return []
  return newSlots(t, y, m, monthRows, hasId, today).map(({ occ, id, idSeq }) => ({ occ, id, idSeq }))
}

// The writes that pay bill t ahead for the chosen months (each {y, m}), with
// `amount` the figure a new row of this bill takes (DataContext effectiveAmount).
// Months are taken in order. A tick on a bill with a schedule every few months
// moves its next due date on (as setPaid does); taken in order, a moved date
// never drops a later month (the months it is due in stay the same), so the
// result is what opening each month and ticking its rows one by one would leave.
// Returns { rows: [{ id, data, nextDue }], nextDue }: each row with the next due
// date its tick left (null when the tick moves nothing), and the bill's final
// next due date, or null when nothing moves.
export function payAheadPlan(t, months, stored, amount, today) {
  const ids = new Set(stored.map((r) => r.id))
  const made = []
  let moved = null
  const order = [...months].sort((a, b) => a.y * 12 + a.m - (b.y * 12 + b.m))
  for (const { y, m } of order) {
    // Rows made for an earlier pick count as stored: a month picked twice is written once.
    const monthRows = [...stored, ...made.map((r) => ({ id: r.id, ...r.data }))]
      .filter((r) => r.year === y && r.month === m)
    for (const slot of unopenedSlots(t, y, m, monthRows, (id) => ids.has(id), today)) {
      const data = { ...newRow(t, y, m, slot.occ, slot.idSeq, amount, false), paid: true, userOverride: true }
      const to = advanceNextDue(t, y, m)
      if (to) moved = to
      made.push({ id: slot.id, data, nextDue: to })
    }
  }
  return { rows: made, nextDue: moved }
}

// Whether paying bill t ahead for `picks` (each {y, m}) moves its next due date:
// a tick on a bill due every few months moves it on, as in payAheadPlan. Such a
// payment is only made from a view the server has confirmed (DataContext
// payAhead), so the Matrix does not offer it from any other.
export const movesNextDue = (t, picks) => picks.some(({ y, m }) => advanceNextDue(t, y, m) != null)

// The months bill t is still due in that paying `picks` ahead (each {y, m})
// would carry its next due date past while they stay unpaid. A bill due every
// few months: each tick moves the date on, as a tick on the Month screen does,
// and once the date is past a month nobody has opened, that month no longer
// comes due, so it could not be paid later. Wherever such a month falls (listed
// in the sheet or not, this year or an earlier one), the sheet names it before
// anything is paid; what is written does not change.
// A month counts while it is still to pay: its stored rows of the bill include
// an unpaid scheduled one, or it has none and opening it would still add one
// (unopenedSlots: not in the past, not past the opening limit). A month with
// only paid rows, or a past month never opened, is not named.
// Returns [{ y, m }] in date order.
export function skippedDue(t, picks, stored, today) {
  const nd = t?.nextDue
  if (!nd || nd.year == null || nd.month == null) return []
  let to = null
  for (const { y, m } of [...picks].sort((a, b) => a.y * 12 + a.m - (b.y * 12 + b.m))) to = advanceNextDue(t, y, m) ?? to
  if (!to) return []
  const ids = new Set(stored.map((r) => r.id))
  const out = []
  for (let i = nd.year * 12 + nd.month - 1; i < to.year * 12 + to.month - 1; i++) {
    const y = Math.floor(i / 12), m = (i % 12) + 1
    if (!isDueIn(t, y, m) || picks.some((p) => p.y === y && p.m === m)) continue
    const monthRows = stored.filter((r) => r.year === y && r.month === m)
    const scheduled = monthRows.filter((r) => r.templateKey === t.key && !isAdhoc(r.id))
    const owed = scheduled.length
      ? scheduled.some((r) => !r.paid)
      : unopenedSlots(t, y, m, monthRows, (id) => ids.has(id), today).length > 0
    if (owed) out.push({ y, m })
  }
  return out
}
