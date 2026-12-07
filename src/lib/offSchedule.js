// Rows a bill's schedule does not name.
//
// A bill due every few months (quarterly, every 6 months, annual) is due in the
// months its next due month names, stepped by its interval (lib/frequency
// occurrencesIn). Opening a month only ever makes rows for those months. But a
// row may be stored in another month: history imported with a row for every
// bill in every month, or a row made before the bill's schedule changed. Such a
// row is read here as off its bill's schedule. Nothing about it is stored, and
// nothing here writes: the row reads with an `offSchedule` mark, and one nobody
// has recorded anything on is set aside from every list that counts what is
// due, paid, owed or spent.
//
// What counts as recorded: a paid mark (a payment is a fact, wherever it falls),
// a figure, day or mark someone decided (userOverride), or a note. Those rows
// are counted exactly as before; the mark only lets the screens say they are off
// the schedule.
import { isIntervalFreq, freqEvery, nextDueAfter, advanceNextDue, isAdhoc, isPartialRow } from './frequency'
import { MONTHS, MONTHS_FULL } from './dates'

const monthIndex = (y, m) => y * 12 + (m - 1)

// The bill's cycle, or null when it has none to judge by: not due every few
// months, dormant (a dormant bill's rows have their own rule), or no next due
// month set (the schedule is never guessed).
function cycleOf(t) {
  if (!t || t.active === false || !isIntervalFreq(t.frequency)) return null
  const nd = t.nextDue
  if (!nd || !Number.isInteger(nd.year) || !Number.isInteger(nd.month)) return null
  return { at: monthIndex(nd.year, nd.month), every: freqEvery(t.frequency) }
}

/**
 * Whether bill t's schedule names month y/m: its next due month stepped by its
 * interval, forward or back, so a past month the bill was due in still reads as
 * due. null when the bill has no such schedule.
 */
export function onSchedule(t, y, m) {
  const c = cycleOf(t)
  if (!c) return null
  const diff = monthIndex(y, m) - c.at
  return ((diff % c.every) + c.every) % c.every === 0
}

// The bill's next due month as stored, when it is earlier than month y/m and
// nothing of the bill is marked paid in it: the bill is still owed there, and
// the month to name, not the next one on the cycle after y/m. `paidMonths` holds
// "key:year-month" for every paid row (withSchedule builds it); without it
// nothing is said.
function owedBefore(t, y, m, paidMonths) {
  if (!paidMonths) return null // unknown without the rows
  const nd = t.nextDue
  if (monthIndex(nd.year, nd.month) >= monthIndex(y, m)) return null
  if (paidMonths?.has(`${t.key}:${nd.year}-${nd.month}`)) return null
  return { year: nd.year, month: nd.month }
}

/**
 * The mark of a row that is off its bill's schedule: { next } with the first
 * month at or after the row's that the bill is due in ({ year, month }, or null
 * when none falls in the next two years), and { due } when the bill's stored
 * next due month is earlier than the row's and nothing is marked paid in it
 * (see owedBefore); or null when the row is not off schedule. Only an unpaid
 * scheduled row of a bill (not a balance, a one-off entry or a credit) can be.
 */
export function offScheduleOf(row, t, paidMonths = null) {
  if (!row || !t || row.templateKey !== t.key || row.paid) return null
  if (row.type === 'Balance' || row.isCredit || row.adhoc || isAdhoc(row.id) || isPartialRow(row)) return null
  if (onSchedule(t, row.year, row.month) !== false) return null
  const next = nextDueAfter(t, row.year, row.month)
  const due = owedBefore(t, row.year, row.month, paidMonths)
  return due ? { next, due } : { next }
}

/** Whether a row off its bill's schedule holds nothing anybody recorded. */
export const isSetAside = (row) => !!row?.offSchedule && !row.userOverride && !row.notes

const sameMonth = (a, b) => (a?.year ?? null) === (b?.year ?? null) && (a?.month ?? null) === (b?.month ?? null)
const sameMark = (a, b) => !!a && !!b && sameMonth(a.next, b.next) && sameMonth(a.due, b.due)

/**
 * The rows read through the schedule: { rows, aside }. `rows` are every row
 * but the set-aside ones, each off-schedule row carrying its mark; `aside` are
 * the set-aside rows, marked. A household with no row off schedule gets its
 * own array back and an empty `aside`.
 */
export function withSchedule(rows, templates) {
  if (!rows || !templates) return { rows, aside: [] }
  const cycles = new Map()
  for (const t of templates) if (cycleOf(t)) cycles.set(t.key, t)
  const paidMonths = new Set()
  if (cycles.size) for (const r of rows) if (r.paid && cycles.has(r.templateKey)) paidMonths.add(`${r.templateKey}:${r.year}-${r.month}`)
  const kept = []
  const aside = []
  let changed = false
  for (const r of rows) {
    const t = cycles.get(r.templateKey)
    const mark = t ? offScheduleOf(r, t, paidMonths) : null
    let read = r
    if (mark) read = sameMark(r.offSchedule, mark) ? r : { ...r, offSchedule: mark }
    else if (r.offSchedule) { const { offSchedule, ...rest } = r; read = rest } // eslint-disable-line no-unused-vars
    if (read !== r) changed = true
    if (mark && isSetAside(read)) { aside.push(read); changed = true } else kept.push(read)
  }
  return { rows: changed ? kept : rows, aside }
}

/**
 * Whether a row off schedule may be removed by hand from its sheet: unpaid and
 * still off schedule, in any month. Nothing makes a row in a month the schedule
 * does not name, so a removed one stays removed; a past one (un-paid by hand,
 * say, and now counted as missed) is not left with no way out. Undo puts it back.
 */
export const removableOffSchedule = (row) => !!row?.offSchedule && !row.paid

// Whether a row is counted under bill t's schedule: not set aside (see the top).
const countedUnder = (r, t) => !(offScheduleOf(r, t) && !r.userOverride && !r.notes)

/**
 * What marking `row` paid does to the bill's other entries. Paying moves the
 * bill's next due month (advanceNextDue, as setPaid writes it), and the
 * schedule is that month stepped both ways, so other unpaid rows of the bill
 * can change sides: { to, stop, start } with the month it moves to (or null:
 * it stays, and nothing changes), the rows counted now that would stop being
 * counted, and the rows set aside now that would start, each by month. `rows`
 * are the rows as read, kept and set aside alike. A $0 row that nobody touched
 * is left out of both: it is in no list or figure either way.
 */
export function sidesOnPaid(row, t, rows) {
  const to = row && t ? advanceNextDue(t, row.year, row.month) : null
  if (!to) return { to, stop: [], start: [] }
  const after = { ...t, nextDue: to }
  const stop = [], start = []
  for (const r of rows || []) {
    // Another bill's row, a paid one and one of a bill with no cycle read as
    // counted either way (offScheduleOf), so they are never named.
    if (r.id === row.id) continue
    if (r.amount === 0 && !r.userOverride && !r.notes) continue
    const now = countedUnder(r, t), then = countedUnder(r, after)
    if (now && !then) stop.push(r)
    else if (!now && then) start.push(r)
  }
  const byMonth = (a, b) => monthIndex(a.year, a.month) - monthIndex(b.year, b.month)
  return { to, stop: stop.sort(byMonth), start: start.sort(byMonth) }
}

// ------------------------------------------------------------------ words

const EVERY_WORDS = { quarterly: 'every 3 months', semiannual: 'every 6 months', annual: 'once a year' }
const short = MONTHS.map((s) => s[0] + s.slice(1).toLowerCase())
const monthYear = (d, names) => `${names[d.month - 1]} ${d.year}`

/**
 * The line a row off schedule carries on its card: "Not on this bill's schedule
 * · next due Apr 2027", or the stored next due month when the bill is still
 * owed there ("· Nov 2026 due, not paid"). A kept row (`kept`) also says why
 * it is counted.
 */
export const offScheduleLine = (mark, { kept = false } = {}) =>
  `Not on this bill's schedule${mark?.due ? ` · ${monthYear(mark.due, short)} due, not paid` : mark?.next ? ` · next due ${monthYear(mark.next, short)}` : ''}` +
  (kept ? ' · counted because you entered something' : '')

/**
 * What the sheet of a row off schedule says, from the row as read and its bill:
 * the schedule, whether the row is counted, and what marking it paid does to
 * the next due month (advanceNextDue: moved on by the interval from this month,
 * or left where it is when it is already as far or further). When the bill is
 * still owed in an earlier month (the mark's `due`), that month is named, and
 * whether it has passed (`today` is { y, m }); nothing is said to be owed on
 * nothing, and no later month is named as the next one.
 */
export function offScheduleText(row, t, today) {
  const when = `${MONTHS_FULL[row.month - 1]} ${row.year}`
  const { next, due } = row.offSchedule || {}
  const passed = due && today && monthIndex(due.year, due.month) < monthIndex(today.y, today.m)
  const head = due
    ? `${t.name} is due ${EVERY_WORDS[t.frequency]}. ${when} is not on its schedule. Its next due month on record, ${monthYear(due, MONTHS_FULL)}, ${passed ? 'has passed with nothing marked paid' : 'is not marked paid yet'}.`
    : `${t.name} is due ${EVERY_WORDS[t.frequency]}${next ? `, next in ${monthYear(next, MONTHS_FULL)}` : ''}. ${when} is not on its schedule.`
  if (!isSetAside(row)) return `${head} This entry holds a figure, mark or note you entered, so it is counted like any other entry.`
  const to = advanceNextDue(t, row.year, row.month)
  const paid = to
    ? `If you did pay it, turn on Paid: it is then counted, and the next due month moves to ${monthYear(to, MONTHS_FULL)}.`
    : `If you did pay it, turn on Paid: it is then counted, and the next due month stays ${monthYear(t.nextDue, MONTHS_FULL)}.`
  const counted = due ? 'This entry is not counted' : 'Nothing is owed on it, so it is not counted'
  return `${head} ${counted}: not due, late or missed, and not in Out or Left to pay. ${paid}`
}

const monthNames = (rows) => {
  const names = [...new Set(rows.map((r) => `${MONTHS_FULL[r.month - 1]} ${r.year}`))]
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/**
 * What the row's sheet says, before Paid is pressed, about the bill's other
 * entries (sidesOnPaid): each that would change sides, by month, or that none
 * would.
 */
export function sidesText({ stop, start }) {
  if (!stop.length && !start.length) return 'Turning on Paid changes no other entry of this bill: each stays counted or not, as now.'
  const parts = []
  if (stop.length) parts.push(`${monthNames(stop)} would stop being counted`)
  if (start.length) parts.push(`${monthNames(start)} would start being counted`)
  return `Turning on Paid also changes which of this bill's other entries count: ${parts.join('; ')}.`
}
