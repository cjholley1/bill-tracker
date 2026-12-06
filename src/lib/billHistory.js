// A bill's history, shown in the sheet where a month's figure is typed (B5):
// the last six figures recorded for it with their months, the usual (the middle
// of those six, once there are at least three), the same month last year, and
// the past twelve months as bars. Recorded means a person settled the figure:
// the row was ticked paid or its figure, day or mark was typed (userOverride).
// A row the app made and nobody touched is a forecast, missed or not, and is
// never history: its month is a gap.
// And the one warning while typing: an expense well above its usual, unless it
// is in line with the same month last year (so a winter power bill is not
// flagged every winter).
import { isAdhoc } from './frequency'
import { parseAmount } from './money'

const idx = (y, m) => y * 12 + (m - 1)
const ym = (i) => ({ y: Math.floor(i / 12), m: (i % 12) + 1 })
const cents = (n) => Math.round(Number(n) * 100)

// Fewer recorded figures than this give no usual: the block says so, and
// nothing is warned against.
export const USUAL_NEEDS = 3

/** Whether a row holds a figure a person settled: ticked paid, or typed. */
export const isRecorded = (r) => !!(r.paid || r.userOverride)

/**
 * The figures recorded for row `inst`'s bill in each month before its own, by
 * month index: the bill's rows in the same slot (seq), recorded (isRecorded),
 * with a figure, neither presumed (estimated), a credit, nor an extra entry. A
 * month holding two such rows (only ever by a slip) counts their sum.
 */
export function recordedByMonth(inst, rows) {
  const at = idx(inst.year, inst.month)
  const seq = inst.seq ?? 1
  const out = new Map()
  for (const r of rows) {
    if (r.templateKey !== inst.templateKey || (r.seq ?? 1) !== seq) continue
    if (!isRecorded(r) || !r.amount || r.estimated || r.isCredit || r.adhoc || isAdhoc(r.id)) continue
    const i = idx(r.year, r.month)
    if (!(i < at)) continue
    out.set(i, ((out.get(i) ?? 0) * 100 + cents(r.amount)) / 100)
  }
  return out
}

/** The middle of a list of figures: the mean of the two middle ones when even. */
export function middle(xs) {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const h = Math.floor(s.length / 2)
  return s.length % 2 ? s[h] : (cents(s[h - 1]) + cents(s[h])) / 200
}

/**
 * Row `inst`'s bill history, or null when it has nothing recorded before its
 * month (or is not a bill's own row: an extra entry or a credit).
 *   recent    up to six { y, m, amount }, newest first
 *   usual     the middle of `recent`, or null with fewer than USUAL_NEEDS of them
 *   lastYear  { y, m, amount } recorded the same month a year before, or null
 *   bars      the twelve months before inst's, oldest first: { y, m, amount|null, lastYear }
 */
export function billHistory(inst, rows) {
  if (!inst?.templateKey || inst.adhoc || inst.isCredit || isAdhoc(inst.id)) return null
  const byMonth = recordedByMonth(inst, rows)
  if (!byMonth.size) return null
  const at = idx(inst.year, inst.month)
  const recent = [...byMonth.keys()].sort((a, b) => b - a).slice(0, 6).map((i) => ({ ...ym(i), amount: byMonth.get(i) }))
  const ly = byMonth.get(at - 12)
  const bars = []
  for (let k = 12; k >= 1; k--) bars.push({ ...ym(at - k), amount: byMonth.get(at - k) ?? null, lastYear: k === 12 })
  return {
    recent,
    usual: recent.length < USUAL_NEEDS ? null : middle(recent.map((r) => r.amount)),
    lastYear: ly == null ? null : { ...ym(at - 12), amount: ly },
    bars,
  }
}

// "Well above" a figure: more than 25% above it and at least $10 above it, as
// sizes, worked in cents.
export function wellAbove(figure, base) {
  const f = Math.abs(cents(figure)), b = Math.abs(cents(base))
  return f * 4 > b * 5 && f - b >= 1000
}

/**
 * The warning while a figure is typed, or null. Only for an expense with a
 * usual; only for text that reads as a figure and differs from what the field
 * opened with. Not when the figure is in line with the same month last year by
 * the same test.
 */
export function amountWarning(inst, hist, text, openedWith) {
  if (inst?.type !== 'Expense' || inst.isCredit || !hist || hist.usual == null) return null
  if (text === openedWith) return null
  const typed = parseAmount(text)   // null for text that is not a figure: never well above
  if (!wellAbove(typed, hist.usual)) return null
  if (hist.lastYear && !wellAbove(typed, hist.lastYear.amount)) return null
  return { typed: Math.abs(typed), usual: Math.abs(hist.usual) }
}
