// Scheduling engine.
//
// Design note: `nextDue` is the source of truth, not the frequency. Frequency
// only SUGGESTS how far to advance nextDue after a payment is recorded. That
// mirrors how the old spreadsheet worked (record a payment, fill forward to the
// next expected one) and it self-corrects: if a bill arrives late, you record it
// late and every future occurrence shifts with it. No drift, no annual re-setup.

import { pad2 } from './dates'

export const FREQUENCIES = [
  { id: 'monthly',     label: 'Monthly',         every: 1,  hint: 'Every month' },
  { id: 'biweekly',    label: 'Every 2 weeks',   every: 0,  hint: 'Every 14 days — some months get 3' },
  { id: 'semimonthly', label: 'Twice a month',   every: 0,  hint: 'Two fixed days each month' },
  { id: 'quarterly',   label: 'Quarterly',       every: 3,  hint: 'Every 3 months' },
  { id: 'semiannual',  label: 'Every 6 months',  every: 6,  hint: 'Twice a year' },
  { id: 'annual',      label: 'Annual',          every: 12, hint: 'Once a year' },
  { id: 'oneoff',      label: 'One-off',         every: 0,  hint: 'Never scheduled — you add it when it happens' },
  { id: 'manual',      label: 'When I say',      every: 0,  hint: 'Shows only in the month you point it at' },
]

export const freqLabel = (id) => (FREQUENCIES.find((f) => f.id === id) || FREQUENCIES[0]).label
export const freqEvery = (id) => (FREQUENCIES.find((f) => f.id === id) || FREQUENCIES[0]).every

// Frequencies whose occurrences are driven by nextDue rather than every month
export const isIntervalFreq = (id) => ['quarterly', 'semiannual', 'annual'].includes(id)

const monthIndex = (y, m) => y * 12 + (m - 1)
const fromIndex = (idx) => ({ y: Math.floor(idx / 12), m: (idx % 12) + 1 })
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate()
// Whole days since 1970 for a calendar date. Dates are counted in whole days, never
// in milliseconds from a local midnight, so a clock change cannot move one.
const dayNumber = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000

// Parse 'YYYY-MM-DD' without timezone drift (Date('2026-07-21') is UTC midnight,
// which lands on the 20th in US timezones).
export function parseISO(s) {
  if (!s || typeof s !== 'string') return null
  const [y, m, d] = s.split('-').map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d)
}
export const toISO = (dt) => `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`

const clampDay = (day, y, m) => Math.min(Math.max(day || 1, 1), daysInMonth(y, m))
// A bill with no due day has no day: it is not filed on the 1st.
const dayOrNull = (day, y, m) => (day ? clampDay(day, y, m) : null)

/**
 * Every occurrence of a template inside one month.
 * @returns [{ day, seq }] -- empty when the bill simply isn't due that month.
 */
export function occurrencesIn(t, y, m) {
  if (!t || t.active === false) return []
  const freq = t.frequency || 'monthly'

  if (freq === 'oneoff') return []

  if (freq === 'manual') {
    const nd = t.nextDue
    return nd && nd.year === y && nd.month === m ? [{ day: dayOrNull(t.dueDay, y, m), seq: 1 }] : []
  }

  if (freq === 'biweekly') {
    const anchor = parseISO(t.anchorDate)
    if (!anchor) return []
    const out = []
    const a = dayNumber(anchor.getFullYear(), anchor.getMonth() + 1, anchor.getDate())
    const first = dayNumber(y, m, 1)
    const last = dayNumber(y, m, daysInMonth(y, m))
    // 14 calendar days at a time, from the anchor's day to the first one inside the month
    let n = a + Math.ceil((first - a) / 14) * 14
    let seq = 1
    for (; n <= last; n += 14) out.push({ day: new Date(n * 86400000).getUTCDate(), seq: seq++ })
    return out
  }

  if (freq === 'semimonthly') {
    const a = clampDay(t.dueDay || 1, y, m)
    const b = clampDay(t.dueDay2 || 15, y, m)
    const [d1, d2] = a <= b ? [a, b] : [b, a]
    // Both days landing on one date (second day left blank, or 30 and 31 in
    // February) is one occurrence, never two rows on the same day.
    if (d1 === d2) return [{ day: d1, seq: 1 }]
    return [{ day: d1, seq: 1 }, { day: d2, seq: 2 }]
  }

  if (isIntervalFreq(freq)) {
    const every = freqEvery(freq)
    const nd = t.nextDue
    if (!nd) return [] // no schedule set yet -> never guess
    const diff = monthIndex(y, m) - monthIndex(nd.year, nd.month)
    return diff >= 0 && diff % every === 0 ? [{ day: dayOrNull(t.dueDay, y, m), seq: 1 }] : []
  }

  // monthly
  return [{ day: dayOrNull(t.dueDay, y, m), seq: 1 }]
}

export const isDueIn = (t, y, m) => occurrencesIn(t, y, m).length > 0

// Why a "Twice a month" bill cannot be saved with these two days, or null.
// Both days are needed and they must differ: a blank or equal second day used
// to put two rows, and two amounts, on one date.
export function twiceMonthlyProblem(d1, d2) {
  const ok = (x) => Number.isInteger(x) && x >= 1 && x <= 31
  if (!ok(d1) || !ok(d2)) return 'Twice a month needs two days, each from 1 to 31.'
  if (d1 === d2) return 'The two days must be different, or the bill lands twice on the same date.'
  return null
}

// Rows made while the engine filed a day-less bill on the 1st carry day 1 that
// nobody chose. Read such a row as undated. Only the stored document would be
// wrong to rewrite, so this is applied when rows are read, never written back.
// A day typed into the row by hand (dayByHand) is kept, also when it is the 1st.
// Every schedule whose rows take their day from the bill's one due day. A
// One-off bill is here for the rows it kept from before it was made One-off.
// Not here: every two weeks (days come from the anchor) and twice a month (a
// missing first day means the 1st, as its schedule has always read it).
const FOLLOWS_DUE_DAY = ['monthly', 'quarterly', 'semiannual', 'annual', 'manual', 'oneoff']
export function withReadDays(rows, templates) {
  const undated = new Set((templates || [])
    .filter((t) => !t.dueDay && FOLLOWS_DUE_DAY.includes(t.frequency || 'monthly')).map((t) => t.key))
  if (!undated.size) return rows
  return rows.map((r) => (r.dueDay === 1 && !r.dayByHand && undated.has(r.templateKey) && !r.adhoc && !isAdhoc(r.id)
    ? { ...r, dueDay: null } : r))
}

// Row ids a month keeps for a bill besides those of its dates. A twice-a-month
// bill keeps its second id even when both days land on one date (equal days, or
// the 30th and 31st in February): an older version made that row, and browsing
// a month must not remove it.
export function keptIds(t, y, m) {
  return (t.frequency || 'monthly') === 'semimonthly' ? [instanceId(t.key, y, m, 2)] : []
}

/**
 * Which stored row is each occurrence of a template in one month, and which ids
 * a new row may take. `rows` are the stored instances of that month.
 * Every id an occurrence already has is kept. Only an every-two-weeks bill
 * needs matching by day: its rows may sit a day early (dates once ran a day
 * early and missed an occurrence on the 1st), on a day the owner chose, on the
 * days of an anchor since changed, or on no day at all. A row on the
 * occurrence's day is that occurrence; every other stored row of the bill is
 * the nearest occurrence still without one. So a month never holds more rows
 * of a bill than it has dates: a new row is made only when the bill has fewer
 * rows than dates, and it takes the first id nobody holds, so it can never
 * overwrite a stored one.
 * @returns { slots: [{ occ, id, idSeq, row|null }], leftover: rows no occurrence claims }
 */
export function planMonth(t, y, m, rows) {
  const mine = rows.filter((r) => r.templateKey === t.key && r.year === y && r.month === m && !isAdhoc(r.id))
  // A row that holds only a change made while it was shown (isPartialRow) and
  // no day has nothing to be matched by. It is the occurrence it was shown as:
  // the one that takes its id when the month is planned without it. One whose
  // id no occurrence would take is left over (and filled in by its own seq). A
  // day typed into such a row is the owner's day and is matched like any other.
  const unplaced = (r) => isPartialRow(r) && !('dueDay' in r)
  if ((t.frequency || 'monthly') === 'biweekly' && mine.some(unplaced)) {
    const partial = mine.filter(unplaced)
    const base = planMonth(t, y, m, rows.filter((r) => !partial.includes(r)))
    const pinned = new Set()
    for (const sl of base.slots) {
      const p = partial.find((r) => r.id === sl.id)
      if (p) { sl.row = p; pinned.add(p.id) }
    }
    return { slots: base.slots, leftover: [...base.leftover, ...partial.filter((r) => !pinned.has(r.id))] }
  }
  const slots = occurrencesIn(t, y, m).map((occ) =>
    ({ occ, idSeq: occ.seq, id: instanceId(t.key, y, m, occ.seq), row: null }))
  const claimed = new Set()
  if ((t.frequency || 'monthly') !== 'biweekly') {
    for (const sl of slots) {
      sl.row = mine.find((r) => r.id === sl.id) || null
      if (sl.row) claimed.add(sl.row.id)
    }
    return { slots, leftover: mine.filter((r) => !claimed.has(r.id)) }
  }
  const take = (sl, pick) => {
    if (sl.row) return
    const r = mine.find((x) => !claimed.has(x.id) && pick(x))
    if (r) { sl.row = r; claimed.add(r.id) }
  }
  for (const sl of slots) take(sl, (r) => r.dueDay === sl.occ.day)
  // Nearest day first; a row with no day goes last, in id order.
  const pairs = []
  for (const sl of slots) {
    if (sl.row) continue
    for (const r of mine) {
      if (!claimed.has(r.id)) pairs.push({ sl, r, far: r.dueDay == null ? 99 : Math.abs(r.dueDay - sl.occ.day) })
    }
  }
  pairs.sort((a, b) => a.far - b.far || a.sl.occ.seq - b.sl.occ.seq || idSeqOf(a.r) - idSeqOf(b.r))
  for (const { sl, r } of pairs) {
    if (sl.row || claimed.has(r.id)) continue
    sl.row = r; claimed.add(r.id)
  }
  const taken = new Set(mine.map((r) => r.id))
  for (const sl of slots) {
    if (sl.row) { sl.id = sl.row.id; sl.idSeq = idSeqOf(sl.row); continue }
    let k = 1
    while (taken.has(instanceId(t.key, y, m, k))) k++
    sl.id = instanceId(t.key, y, m, k); sl.idSeq = k
    taken.add(sl.id)
  }
  return { slots, leftover: mine.filter((r) => !claimed.has(r.id)) }
}
const idSeqOf = (row) => { const mm = /_(\d+)$/.exec(row.id); return mm ? Number(mm[1]) : 1 }

// A row that exists only because a change was made to a row that was shown but
// not yet written: it holds its id fields and the changed fields, nothing else.
// Every row the app or the importer makes carries a name.
export const isPartialRow = (r) => !!r && !('name' in r) && !!r.templateKey

/**
 * The next month at or after (y,m) in which this template is due.
 * Powers the muted "next: Feb 2027" row -- the equivalent of the old
 * spreadsheet's green $0 fill-forward cells.
 */
export function nextDueAfter(t, y, m, lookahead = 24) {
  const start = monthIndex(y, m)
  for (let k = 0; k <= lookahead; k++) {
    const { y: yy, m: mm } = fromIndex(start + k)
    if (isDueIn(t, yy, mm)) return { year: yy, month: mm }
  }
  return null
}

/**
 * After recording a payment for (y,m), where should nextDue land?
 * Interval frequencies step forward by their interval; 'manual' deliberately
 * does not move (the user points it at the next month themselves).
 * nextDue only ever moves forward: paying an older month's row (a mis-tap, or
 * tidying history) leaves it where it is. Returns null when there is nothing to move.
 */
export function advanceNextDue(t, y, m) {
  const freq = t.frequency || 'monthly'
  if (!isIntervalFreq(freq)) return null
  const next = fromIndex(monthIndex(y, m) + freqEvery(freq))
  const nd = t.nextDue
  if (nd && nd.year != null && nd.month != null && monthIndex(nd.year, nd.month) >= monthIndex(next.y, next.m)) return null
  return { year: next.y, month: next.m }
}

// Instance doc ids. Seq 1 keeps the original `key_YYYY-MM` shape so every
// document written before multi-occurrence support still resolves.
export const instanceId = (templateKey, y, m, seq = 1) =>
  seq > 1 ? `${templateKey}_${y}-${pad2(m)}_${seq}` : `${templateKey}_${y}-${pad2(m)}`

// One-off entries the user adds by hand (an extra charge, a refund/credit).
// Suffixed so they can never collide with a scheduled occurrence.
export const adhocInstanceId = (templateKey, y, m, stamp) =>
  `${templateKey}_${y}-${pad2(m)}_x${stamp}`

// The stamp in a one-off's id. A form takes one when it opens and keeps it, so
// however often Add is tapped the entry has one id and is one document.
export const newAdhocStamp = (y, m) => `${y}${m}${Math.floor(Math.random() * 1e6)}`

export const isAdhoc = (id) => /_x\d+$/.test(id || '')
