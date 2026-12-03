import { describe, it, expect } from 'vitest'
import { monthTotals, billProgress, needsAmountList } from './calc.js'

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
