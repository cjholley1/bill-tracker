import { describe, it, expect } from 'vitest'
import { spendOf, categoryTotals, axisMoney, checkingBalance, monthsBackToFirst } from './trends'

const exp = (category, amount, extra = {}) => ({ type: 'Expense', category, amount, ...extra })
const isSpend = (i) => i.type === 'Expense' && i.category !== 'Transfer'

describe('categoryTotals (S14)', () => {
  it('takes a refund off the category instead of adding to it', () => {
    const month = [exp('Groceries', -300), exp('Groceries', 50, { isCredit: true })]
    expect(spendOf(month[1])).toBe(-50)
    expect(categoryTotals([month], isSpend).get('Groceries')).toBe(250)
  })
  it('clamps a category refunded more than it charged at 0', () => {
    const month = [exp('Garden', -40), exp('Garden', 90, { isCredit: true })]
    expect(categoryTotals([month], isSpend).get('Garden')).toBe(0)
  })
  it('keeps Transfer out and sums across months', () => {
    const a = [exp('Groceries', -100), exp('Transfer', -999)]
    const b = [exp('Groceries', -120)]
    const t = categoryTotals([a, b, undefined], isSpend)
    expect(t.get('Groceries')).toBe(220)
    expect(t.has('Transfer')).toBe(false)
  })
})

describe('axisMoney (S57)', () => {
  it('keeps small ticks distinct and readable', () => {
    expect([0, 250, 500, 750, 1000].map(axisMoney)).toEqual(['$0', '$250', '$500', '$750', '$1k'])
  })
  it('uses decimals under 10k and keeps the sign', () => {
    expect(axisMoney(1500)).toBe('$1.5k')
    expect(axisMoney(1250)).toBe('$1.25k')
    expect(axisMoney(-250)).toBe('-$250')
    expect(axisMoney(-1500)).toBe('-$1.5k')
    expect(axisMoney(12500)).toBe('$12.5k')
    expect(axisMoney(20000)).toBe('$20k')
  })
  it('does not print a minus on zero', () => {
    expect(axisMoney(-0)).toBe('$0')
  })
})

describe('checkingBalance (S58)', () => {
  const templates = new Map([
    ['chk', { key: 'chk', name: 'MAIN CHECKING BALANCE' }],
    ['cash', { key: 'cash', name: 'HARBOR FLAT BALANCE' }], // no word "checking" -> still checking
    ['sav', { key: 'sav', name: 'RAINY DAY SAVINGS' }],
  ])
  const bal = (templateKey, amount, extra = {}) => ({ type: 'Balance', templateKey, name: templateKey, amount, ...extra })

  it('returns null when a month has no checking balance row', () => {
    expect(checkingBalance([exp('Groceries', -10), bal('sav', 5000)], templates)).toBeNull()
    expect(checkingBalance([], templates)).toBeNull()
  })
  it('ignores a zero-amount placeholder row', () => {
    expect(checkingBalance([bal('chk', 0)], templates)).toBeNull()
  })
  it('sums checking accounts by template kind, not by name regex', () => {
    const r = checkingBalance([bal('chk', 2000), bal('cash', 500), bal('sav', 9000)], templates)
    expect(r).toEqual({ value: 2500, estimated: false })
  })
  it('flags a month built from a carried-forward estimate', () => {
    expect(checkingBalance([bal('chk', 2000, { estimated: true })], templates).estimated).toBe(true)
  })
  it('falls back to the row name when the template is gone', () => {
    expect(checkingBalance([bal('gone', 700, { name: 'OLD SAVINGS BALANCE' })], templates)).toBeNull()
    expect(checkingBalance([bal('gone', 700, { name: 'OLD CHECKING BALANCE' })], templates).value).toBe(700)
  })
})

describe('monthsBackToFirst (S56)', () => {
  it('reaches the first month of data however old it is', () => {
    expect(monthsBackToFirst(['2018-01', '2025-06'], { y: 2028, m: 3 })).toBe(122)
  })
  it('never goes below the minimum', () => {
    expect(monthsBackToFirst(['2026-10'], { y: 2026, m: 12 })).toBe(12)
    expect(monthsBackToFirst([], { y: 2026, m: 12 })).toBe(12)
  })
})
