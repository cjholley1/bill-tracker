import { displayStatus } from './status'
import { asBill } from './savings'
import { sumCents } from './money'

// The By-date list of the Month screen, in three parts: what needs the owner
// now, what is still to come in date order, and what is done, folded away.
// Display only: nothing here writes.

// Statuses that are finished with: paid, received, or money coming back.
export const DONE = new Set(['paid', 'received', 'credit'])
// Statuses that need a person: a bill past its date, one due within 3 days,
// and an autopay whose date passed without being confirmed.
export const NEEDS_YOU = new Set(['overdue', 'due-soon', 'autopay-late'])

// How long a row the owner just tapped stays where it was before it moves to
// its new part of the list, so it never jumps out from under a thumb.
export const PIN_MS = 5000

const byDay = (a, b) => (a.dueDay ?? 99) - (b.dueDay ?? 99) || a.name.localeCompare(b.name)

const NONE = new Set()

/**
 * Which part of the list a row belongs in now: 'needs', 'open' or 'done'. A bill
 * on a card (lib/paidWith.js) is never under Needs you: its status is 'on-card'
 * until it is ticked, so it sits in date order with the open rows. `keys` are the
 * bills marked as the savings contribution (lib/savings): a payment into savings
 * on one of them is placed as the bill it is.
 */
export function sectionOf(i, y, m, today, keys = NONE) {
  const st = displayStatus(asBill(i, keys), y, m, today)
  if (DONE.has(st)) return 'done'
  if (NEEDS_YOU.has(st)) return 'needs'
  return 'open'
}

/**
 * The month's rows, sectioned. Balance rows and rows with no amount are left
 * out, as the date list always has. `pinned` maps a row id to the part it was
 * in when it was tapped; such a row stays there whatever its status now.
 * Returns { needs, before, after, undated, done, doneAmt, doneCardAmt, empty }:
 *   needs    rows that need the owner, by day (undated last), then name
 *   before   the rest of the open rows dated before today (all dated ones when
 *            the month is not the current one), by day
 *   after    open rows dated today or later (current month only)
 *   undated  open rows with no day, by name
 *   done     paid, received and credit rows, by day
 *   doneAmt  what the done bills came to: paid expenses from the bank, refunds
 *            not counted
 *   doneCardAmt  what the done bills on cards came to (counted in the card payments)
 * `contributionKeys` (optional) are the bills marked as the savings
 * contribution: their payments into savings are placed and counted as bills.
 */
export function triageSections(list, { y, m, today, isCurrent, pinned = new Map(), contributionKeys = NONE }) {
  const rows = list.filter((i) => i.type !== 'Balance' && i.amount !== 0)
  const parts = { needs: [], open: [], done: [] }
  for (const i of rows) parts[pinned.get(i.id) || sectionOf(i, y, m, today, contributionKeys)].push(i)
  const dated = parts.open.filter((i) => i.dueDay != null).sort(byDay)
  const done = parts.done.sort(byDay)
  return {
    needs: parts.needs.sort(byDay),
    before: isCurrent ? dated.filter((i) => i.dueDay < today.day) : dated,
    after: isCurrent ? dated.filter((i) => i.dueDay >= today.day) : [],
    undated: parts.open.filter((i) => i.dueDay == null).sort((a, b) => a.name.localeCompare(b.name)),
    done,
    doneAmt: sumCents(done.map((i) => asBill(i, contributionKeys))
      .filter((i) => i.type === 'Expense' && !i.isCredit && !i.onCard && i.paid).map((i) => Math.abs(i.amount))),
    doneCardAmt: sumCents(done.filter((i) => i.type === 'Expense' && !i.isCredit && i.onCard && i.paid).map((i) => Math.abs(i.amount))),
    empty: rows.length === 0,
  }
}
