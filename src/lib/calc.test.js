import { describe, it, expect } from 'vitest'
import { monthTotals, billProgress, needsAmountList, propertyStats } from './calc.js'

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
