import { describe, it, expect } from 'vitest'
import { monthTotals, billProgress, needsAmountList, propertyStats, gapMonths, nextMonthRows } from './calc.js'
import { displayStatus } from './status.js'

const bill = (name, amount, extra = {}) => ({ name, type: 'Expense', amount, paid: false, ...extra })

describe('money sums are exact to the cent', () => {
  it('three $10.40 bills total $31.20 left to pay', () => {
    const list = [bill('A', 10.4), bill('B', 10.4), bill('C', 10.4)]
    expect(billProgress(list).remainingAmt).toBe(31.2)
    expect(billProgress(list).totalAmt).toBe(31.2)
  })
  it('paid and remaining split cleanly', () => {
    const p = billProgress([bill('A', 10.1, { paid: true }), bill('B', 20.2), bill('C', 0.2)])
    expect(p).toMatchObject({ count: 3, paidCount: 1, paidAmt: 10.1, totalAmt: 30.5, remainingAmt: 20.4 })
  })
  it('placeholder $0 rows and credits do not count as bills', () => {
    const p = billProgress([bill('A', 0), bill('B', 5, { isCredit: true }), bill('C', 40)])
    expect(p.count).toBe(1)
    expect(p.remainingAmt).toBe(40)
  })
  it('monthTotals nets income, expenses and credits without drift', () => {
    const t = monthTotals([
      { type: 'Income', amount: 100.1 },
      bill('A', -50.2),
      bill('B', 10.3, { isCredit: true }),
      { type: 'Balance', amount: 999 },
    ])
    expect(t).toEqual({ income: 100.1, expense: -39.9, net: 60.2 })
  })
})

describe('needsAmountList: the "needs an amount" banner', () => {
  const nowYm = 2026 * 12 + 12
  const t = (key, extra = {}) => ({ key, name: key, active: true, type: 'Expense', amount: 0, ...extra })
  const none = () => 0
  const run = (templates, lastYm = () => undefined, effectiveAmount = none) =>
    needsAmountList(templates, { effectiveAmount, lastYm, nowYm }).map((x) => x.key)

  it('keeps a live bill with no amount', () => {
    expect(run([t('water')])).toEqual(['water'])
  })
  it('skips transfers, balances, inactive, flagged-episodic and one-off/manual', () => {
    expect(run([
      t('sweep', { type: 'Transfer' }),
      t('sweep2', { category: 'Transfer' }),
      t('acct', { type: 'Balance' }),
      t('gone', { active: false }),
      t('rare', { episodic: true }),
      t('once', { frequency: 'oneoff' }),
      t('asneeded', { frequency: 'manual' }),
      t('priced', { amount: 12 }),
    ])).toEqual([])
  })
  it('skips a bill whose last real amount is over 12 months old, keeps one at exactly 12', () => {
    const last = { stale: nowYm - 13, edge: nowYm - 12, fresh: nowYm - 5 }
    expect(run([t('stale'), t('edge'), t('fresh'), t('never')], (k) => last[k]))
      .toEqual(['edge', 'fresh', 'never'])
  })
  it('skips anything the app can already fill in from history', () => {
    expect(run([t('filled'), t('blank')], () => undefined, (x) => (x.key === 'filled' ? 30 : 0))).toEqual(['blank'])
  })
})

describe('property cash flow counts only rent ticked received', () => {
  // Synthetic: rent of 1500 and a mortgage of 1000 for each of the 12 closed
  // months before July 2026; only the first 5 rents were ticked received.
  const today = { y: 2026, m: 7, day: 10 }
  const months = Array.from({ length: 12 }, (_, k) => {
    const x = 2025 * 12 + 6 + k           // Jul 2025 .. Jun 2026
    return { y: Math.floor(x / 12), m: (x % 12) + 1 }
  })
  const rows = (ticked) => months.flatMap(({ y, m }, k) => [
    { type: 'Income', category: 'UNIT-D', name: 'UNIT-D RENT', amount: 1500, paid: k < ticked, year: y, month: m },
    { type: 'Expense', category: 'UNIT-D', name: 'UNIT-D MORTGAGE', amount: -1000, paid: true, year: y, month: m },
  ])

  it('rent entered but not ticked is not income', () => {
    const s = propertyStats(rows(5), 'UNIT-D', today)
    expect(s.income).toBe(5 * 1500)
    expect(s.cashflow).toBe(5 * 1500 - 12 * 1000)
    expect(s.rentMonths).toBe(5)
    expect(s.unreceivedMonths).toBe(7)
  })

  it('a fully ticked year is unchanged', () => {
    const s = propertyStats(rows(12), 'UNIT-D', today)
    expect(s.income).toBe(18000)
    expect(s.cashflow).toBe(6000)
    expect(s.unreceivedMonths).toBe(0)
  })

  it('a month that also took rent is not counted as unreceived', () => {
    const dup = [...rows(12), { type: 'Income', category: 'UNIT-D', name: 'UNIT-D RENT', amount: 1500, paid: false, year: 2026, month: 3 }]
    const s = propertyStats(dup, 'UNIT-D', today)
    expect(s.rentMonths).toBe(12)
    expect(s.unreceivedMonths).toBe(0)
  })

  it('a placeholder $0 row is not an unreceived rent', () => {
    const s = propertyStats([{ type: 'Income', category: 'UNIT-D', amount: 0, paid: false, year: 2026, month: 5 }], 'UNIT-D', today)
    expect(s.unreceivedMonths).toBe(0)
  })
})

describe('S17: the last days of a month see the first days of the next', () => {
  const today = { y: 2026, m: 12, day: 30 }
  const tpl = (key, o = {}) => ({ key, name: key, active: true, type: 'Expense', frequency: 'monthly', ...o })
  const amountOf = (t) => t.amount || 0
  // what the current month's chips count: statuses of the next month's rows
  const soon = (rows) => rows.map((i) => [i.templateKey, displayStatus(i, 2027, 1, today)])
    .filter(([, s]) => s === 'due-soon' || s === 'autopay-soon')

  it('bills due within 3 days count even though January has no rows yet (Dec 30: the 1st and 2nd)', () => {
    const templates = [
      tpl('mortgage', { dueDay: 1, autopay: true, amount: 1200 }),
      tpl('water', { dueDay: 2, amount: 60 }),
      tpl('phone', { dueDay: 3, autopay: true, amount: 80 }), // four days out: not yet
      tpl('cable', { dueDay: 4, amount: 90 }),
      tpl('gym', { dueDay: null, amount: 30 }),     // no day: never
      tpl('empty', { dueDay: 1, amount: 0 }),       // no figure: nothing to count
      tpl('old', { dueDay: 1, amount: 50, active: false }),
    ]
    expect(soon(nextMonthRows([], templates, today, amountOf)).sort())
      .toEqual([['mortgage', 'autopay-soon'], ['water', 'due-soon']].sort())
  })
  it('rows that already exist are used as stored, and a bill with a row is not counted twice', () => {
    const templates = [tpl('mortgage', { dueDay: 1, autopay: true, amount: 1200 })]
    const stored = [{ id: 'mortgage_2027-01', templateKey: 'mortgage', year: 2027, month: 1, type: 'Expense',
      dueDay: 2, amount: -1250, autopay: true, paid: false }]
    const rows = nextMonthRows(stored, templates, today, amountOf)
    expect(rows).toHaveLength(1)
    expect(rows[0].amount).toBe(-1250)
    expect(soon(rows)).toEqual([['mortgage', 'autopay-soon']])
  })
  it('a paid row is not an alert, and a day-30 bill is not near on the 1st of the month before', () => {
    const paid = [{ id: 'a_2027-01', templateKey: 'a', year: 2027, month: 1, type: 'Expense', dueDay: 1, amount: -5, paid: true }]
    expect(soon(nextMonthRows(paid, [], today, amountOf))).toEqual([])
    expect(soon(nextMonthRows([], [tpl('late', { dueDay: 30, amount: 9 })], { y: 2026, m: 12, day: 1 }, amountOf))).toEqual([])
  })
  it('crosses the year end and handles a short month', () => {
    const feb = { y: 2027, m: 1, day: 31 }
    const rows = nextMonthRows([], [tpl('rent', { dueDay: 1, amount: 900 }), tpl('late', { dueDay: 31, amount: 9 })], feb, amountOf)
    expect(rows.map((r) => [r.templateKey, r.month, r.dueDay])).toEqual([['rent', 2, 1], ['late', 2, 28]])
    expect(rows.map((r) => displayStatus(r, 2027, 2, feb))).toEqual(['due-soon', 'upcoming'])
  })
})

describe('C1: months the app was never opened in', () => {
  const today = { y: 2027, m: 2, day: 2 }
  const rowsIn = (...ym) => ym.map(([y, m], k) => ({ id: `r${k}`, year: y, month: m }))
  it('a skipped month between the latest earlier month with rows and now is listed', () => {
    expect(gapMonths(rowsIn([2026, 11], [2026, 12]), today)).toEqual([{ y: 2027, m: 1 }])
  })
  it('no gap, no list: the last month has rows, or the current month already does', () => {
    expect(gapMonths(rowsIn([2026, 12], [2027, 1]), today)).toEqual([])
    expect(gapMonths(rowsIn([2026, 12], [2027, 1], [2027, 2]), today)).toEqual([])
    expect(gapMonths([], today)).toEqual([])
  })
  it('a month with any row, even a single one-off, is not listed; months before the first record are not either', () => {
    expect(gapMonths(rowsIn([2026, 9], [2026, 12]), { y: 2027, m: 3, day: 1 })).toEqual([{ y: 2027, m: 1 }, { y: 2027, m: 2 }])
    expect(gapMonths(rowsIn([2026, 12]), { y: 2027, m: 1, day: 5 })).toEqual([])
  })
  it('rows already stored beyond today do not hide the gap before it', () => {
    expect(gapMonths(rowsIn([2026, 12], [2027, 4]), today)).toEqual([{ y: 2027, m: 1 }])
  })
  it('at most twelve, the ones nearest today, oldest first', () => {
    const g = gapMonths(rowsIn([2024, 1]), { y: 2027, m: 2, day: 2 })
    expect(g).toHaveLength(12)
    expect(g[0]).toEqual({ y: 2026, m: 2 })
    expect(g[11]).toEqual({ y: 2027, m: 1 })
  })
  it('crosses the year end', () => {
    expect(gapMonths(rowsIn([2026, 10]), { y: 2027, m: 1, day: 9 })).toEqual([{ y: 2026, m: 11 }, { y: 2026, m: 12 }])
  })
})
