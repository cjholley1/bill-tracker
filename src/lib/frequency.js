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
const daysInMonth = (y, m) => new Date(y, m, 0).getDate()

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
    return nd && nd.year === y && nd.month === m ? [{ day: clampDay(t.dueDay, y, m), seq: 1 }] : []
  }

  if (freq === 'biweekly') {
    const anchor = parseISO(t.anchorDate)
    if (!anchor) return []
    const out = []
    const first = new Date(y, m - 1, 1)
    const last = new Date(y, m, 0)
    // step backwards/forwards from the anchor in 14-day strides to the month start
    const MS = 14 * 24 * 60 * 60 * 1000
    const strides = Math.floor((first - anchor) / MS)
    let d = new Date(anchor.getTime() + strides * MS)
    while (d < first) d = new Date(d.getTime() + MS)
    let seq = 1
    while (d <= last) {
      out.push({ day: d.getDate(), seq: seq++ })
      d = new Date(d.getTime() + MS)
    }
    return out
  }

  if (freq === 'semimonthly') {
    const a = clampDay(t.dueDay || 1, y, m)
    const b = clampDay(t.dueDay2 || 15, y, m)
    const [d1, d2] = a <= b ? [a, b] : [b, a]
    return [{ day: d1, seq: 1 }, { day: d2, seq: 2 }]
  }

  if (isIntervalFreq(freq)) {
    const every = freqEvery(freq)
    const nd = t.nextDue
    if (!nd) return [] // no schedule set yet -> never guess
    const diff = monthIndex(y, m) - monthIndex(nd.year, nd.month)
    return diff >= 0 && diff % every === 0 ? [{ day: clampDay(t.dueDay, y, m), seq: 1 }] : []
  }

  // monthly
  return [{ day: clampDay(t.dueDay, y, m), seq: 1 }]
}

export const isDueIn = (t, y, m) => occurrencesIn(t, y, m).length > 0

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
 */
export function advanceNextDue(t, y, m) {
  const freq = t.frequency || 'monthly'
  if (!isIntervalFreq(freq)) return null
  const { y: ny, m: nm } = fromIndex(monthIndex(y, m) + freqEvery(freq))
  return { year: ny, month: nm }
}

// Instance doc ids. Seq 1 keeps the original `key_YYYY-MM` shape so every
// document written before multi-occurrence support still resolves.
export const instanceId = (templateKey, y, m, seq = 1) =>
  seq > 1 ? `${templateKey}_${y}-${pad2(m)}_${seq}` : `${templateKey}_${y}-${pad2(m)}`

// One-off entries the user adds by hand (an extra charge, a refund/credit).
// Suffixed so they can never collide with a scheduled occurrence.
export const adhocInstanceId = (templateKey, y, m, stamp) =>
  `${templateKey}_${y}-${pad2(m)}_x${stamp}`

export const isAdhoc = (id) => /_x\d+$/.test(id || '')
