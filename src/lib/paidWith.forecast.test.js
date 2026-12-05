// The forecast counts a bill paid with a card exactly once, whatever month its
// mark says it began, and when its card goes dormant. Every expected figure here
// was worked out by hand from the household below before the code was run; the
// working is in the comments. Synthetic data only.
import { describe, it, expect } from 'vitest'
import { withCards } from './paidWith'
import { buildHistory, planFigures, burnRate } from './projections'

const today = { y: 2026, m: 12, day: 20 }
const T = (key, name, category, type, amount, dueDay, extra = {}) =>
  ({ id: key, key, name, category, type, amount, dueDay, active: true, autopay: false, frequency: 'monthly', ...extra })
const base = [
  T('pay', 'Pay', 'Income', 'Income', 3000, 1), T('rent', 'Rent', 'Housing', 'Expense', -900, 1),
  T('gas', 'Gas', 'Utilities', 'Expense', -80, 5), T('visa', 'Visa A', 'Credit Card', 'Expense', -400, 25),
  T('s1', 'S1', 'Subscription', 'Expense', -12, 3), T('s2', 'S2', 'Subscription', 'Expense', -30, 10),
  T('chk', 'Chk', 'Balance', 'Balance', 1000, null), T('sav', 'Sav', 'Balance', 'Balance', 5000, null, { accountKind: 'savings' }),
]
// Nov 2025 to Dec 2026, every bill every month. The two balances rise 100 each a
// month, so 200 a month is what is truly left over.
const rows = []
for (let k = 0; k < 14; k++) {
  const i = 2025 * 12 + 10 + k, y = Math.floor(i / 12), m = (i % 12) + 1
  for (const t of base) {
    rows.push({ id: `${t.key}_${y}-${m}`, templateKey: t.key, name: t.name, category: t.category, type: t.type,
      year: y, month: m, amount: t.type === 'Balance' ? t.amount + k * 100 : t.amount, dueDay: t.dueDay, paid: k < 13 })
  }
}
const mark = (since, templates = base) => templates.map((t) => (['s1', 's2'].includes(t.key)
  ? { ...t, paidWith: since ? { card: 'visa', since } : { card: 'visa' } } : t))
const figures = (templates) => {
  const h = buildHistory({ templates, instances: withCards(rows, templates), today })
  return { h, f: planFigures(h) }
}

// The 12m window is Dec 2025 to Nov 2026; everyday spending reads the 11 months of
// flows Dec 2025 to Oct 2026 against the balances (+2,200 over them).
// The subscriptions are charged to Visa A and its 400 payment holds them, so the
// money that truly leaves the bank is 900 + 80 + 400 = 1,380 of bills and
// 3,000 − 1,380 − 200 = 1,420 of everyday spending. Capacity is 200.
describe('Capacity and At your leanest are 200 whatever the mark says', () => {
  it('nothing marked: the old split (bills 1,422, everyday 1,378), Capacity 200', () => {
    const { h, f } = figures(base)
    expect(f.bills).toBe(-1422)
    expect(f.everyday).toBe(1378)
    expect(f.capacity).toBe(200)
    expect(h.rates.maxPossible).toBe(200)
  })
  it('marked, since always: bills 1,380, everyday 1,420', () => {
    const { h, f } = figures(mark(null))
    expect(f.bills).toBe(-1380)
    expect(f.everyday).toBe(1420)
    expect(f.capacity).toBe(200)
    expect(h.rates.maxPossible).toBe(200)
    expect(f.onCards).toMatchObject({ count: 2, value: 42, kept: 0 })
  })
  // Since Jun 2026: of the 11 flow months, Dec to May (6) paid the subscriptions
  // from the bank and Jun to Oct (5) inside the card payment.
  //   everyday = 1,420 − 42 × 6/11 = 1,397.09
  //   bills    = 1,380 + 12 × 6/11 (6.55) + 30 × 6/11 (16.36) = 1,402.91
  //   capacity = 3,000 − 1,402.91 − 1,397.09 = 200
  // Each six-month stretch with b months before June spent 1,420 − 7b, and its
  // bills held 42 × b/6 = 7b of subscriptions: taken as Recurring bills counts
  // them it is 1,420 − 7b + 7b − 22.91 = 1,397.09 for every stretch, so At your
  // leanest is also 3,000 − 1,402.91 − 1,397.09 = 200.
  it('since a month inside the window (Jun 2026)', () => {
    const { h, f } = figures(mark({ year: 2026, month: 6 }))
    expect(f.everyday).toBe(1397.09)
    expect(f.bills).toBe(-1402.91)
    expect(f.capacity).toBe(200)
    expect(h.observedMinBurn.value).toBe(1397.09)
    expect(h.rates.maxPossible).toBe(200)
    const s1 = h.baselines.rows.find((r) => r.key === 's1')
    expect(s1).toMatchObject({ value: 12, inBills: 6.55, onCard: { key: 'visa' } })
    expect(f.onCards).toMatchObject({ count: 2, value: 19.09, kept: 22.91 })
  })
  it('the stretches are adjusted for the comparison, the range of spending is not', () => {
    const { h } = figures(mark({ year: 2026, month: 6 }))
    expect(h.observedMinBurn.adjusted).toBe(true)
    // A month before June spent 1,378, one from June 1,420. The stretches' flows
    // start Nov 2025 to May 2026: the first is all before June (1,378), the last
    // (May to Oct) has one month before it, 1,420 − 7 = 1,413. The range says
    // what was spent.
    expect(h.burnRange.min).toBe(1378)
    expect(h.burnRange.max).toBe(1413)
  })
  // Since this month or a later one: no flow month had the subscriptions inside a
  // card payment, so they are bills in full and everything is the unmarked split.
  for (const [label, since] of [['since this month (Dec 2026)', { year: 2026, month: 12 }], ['since a future month (Mar 2027)', { year: 2027, month: 3 }]]) {
    it(label, () => {
      const { h, f } = figures(mark(since))
      expect(f.bills).toBe(-1422)
      expect(f.everyday).toBe(1378)
      expect(f.capacity).toBe(200)
      expect(h.rates.maxPossible).toBe(200)
      expect(f.onCards.count).toBe(0)
    })
  }
  it('a mark that has not begun is not on a card in the forecast rows', () => {
    const { h } = figures(mark({ year: 2027, month: 3 }))
    expect(h.baselines.rows.find((r) => r.key === 's1').onCard).toBeUndefined()
    const { h: now } = figures(mark({ year: 2026, month: 12 }))
    expect(now.baselines.rows.find((r) => r.key === 's1')).toMatchObject({ onCard: { key: 'visa' }, inBills: 12 })
  })
})

describe('everyday spending of a history month is what truly left the bank', () => {
  // A two-balance window has one month of flows.
  const one = (templates, y, m) => burnRate(withCards(rows, templates), templates,
    { months: [{ y, m }, { y, m: m + 1 }], excludeEpisodic: false }).value
  it('since Jun 2026: April paid the subscriptions as bills, July inside the card', () => {
    const t = mark({ year: 2026, month: 6 })
    expect(one(t, 2026, 4)).toBe(3000 - 1422 - 200)
    expect(one(t, 2026, 7)).toBe(3000 - 1380 - 200)
  })
})

// Visa A dormant, both subscriptions marked since always. A card is paid in
// arrears, so the subscriptions are on it through the month before its last
// payment. Its rows run to Dec 2026: on the card through Nov 2026, from the bank
// from Dec 2026. Every flow month (Dec 2025 to Oct 2026) had the subscriptions
// inside the card payment, so everyday spending is 1,420, as above. Ahead, a dormant card's payments stop
// (it is left out of the bills, marked or not) and the subscriptions are paid
// from the bank again: bills are 900 + 80 + 12 + 30 = 1,022.
//   capacity = 3,000 − 1,022 − 1,420 = 558, and every stretch is 1,420, so At
// your leanest is 558 too.
// 600 (7f5bd8b) read the card's history as bank money as well: 1,378 of everyday
// spending, short by the 42 that was in the card payment and in the bills, so the
// subscriptions were counted twice in the past. It equals the unmarked figure
// because the unmarked app makes that same double count.
describe('a dormant card', () => {
  const dormant = mark(null, base.map((t) => (t.key === 'visa' ? { ...t, active: false } : t)))
  it('Capacity and At your leanest are 558', () => {
    const { h, f } = figures(dormant)
    expect(f.bills).toBe(-1022)
    expect(f.everyday).toBe(1420)
    expect(f.capacity).toBe(558)
    expect(h.rates.maxPossible).toBe(558)
    expect(f.onCards.count).toBe(0)
  })
})

// Visa A dormant with its last payment in Jun 2026 (rows Nov 2025 to Jun 2026),
// both subscriptions marked since always: on the card through May, from the bank
// from June. The balances still rise 200 a month. Everyday spending per month,
// 3,000 − what left the bank as bills − 200:
//   Nov 2025 to May 2026  bills 900 + 80 + 400            = 1,380  everyday 1,420
//   Jun 2026 (last)       bills 900 + 80 + 400 + 12 + 30  = 1,422  everyday 1,378
//   Jul to Oct 2026       bills 900 + 80 + 12 + 30        = 1,022  everyday 1,778
// Flow months Dec 2025 to Oct 2026: (6 × 1,420 + 1,378 + 4 × 1,778) / 11
//   = 17,010 / 11 = 1,546.36. Bills ahead 1,022. Capacity 3,000 − 1,022 − 1,546.36 = 431.64.
// Six-month stretches: Nov–Apr 1,420; Dec–May 1,420; Jan–Jun (5 × 1,420 + 1,378)/6
// = 1,413; Feb–Jul 1,472.67; Mar–Aug 1,532.33; Apr–Sep 1,592; May–Oct 1,651.67.
// Their lower quartile (the 1.5th of seven sorted) is 1,420, so At your leanest is
// 3,000 − 1,022 − 1,420 = 558.
// On the card through June instead (the old rule), June's charge would be in no
// payment: June would read 1,420 and capacity 427.82.
describe('a card closed inside the history', () => {
  const closed = mark(null, base.map((t) => (t.key === 'visa' ? { ...t, active: false } : t)))
  const short = rows.filter((r) => r.templateKey !== 'visa' || r.year * 12 + r.month <= 2026 * 12 + 6)
  it('everyday spending, Capacity and At your leanest from the changeover, by hand', () => {
    const h = buildHistory({ templates: closed, instances: withCards(short, closed), today })
    const f = planFigures(h)
    expect(f.bills).toBe(-1022)
    expect(f.everyday).toBe(1546.36)
    expect(f.capacity).toBe(431.64)
    expect(h.observedMinBurn.windows.map((w) => w.value)).toEqual([1420, 1420, 1413, 1472.67, 1532.33, 1592, 1651.67])
    expect(h.rates.maxPossible).toBe(558)
  })
})
