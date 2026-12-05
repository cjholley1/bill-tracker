// The by-category views with a subscription on a card: its cost is still
// visible, and the categories never count the same money twice. Synthetic data.
import { describe, it, expect } from 'vitest'
import { categoryTotals, cardSpend, cardShortfall } from './trends'
import { monthTotals } from './calc'
import { withCards } from './paidWith'

const isSpend = (i) => i.type === 'Expense' && i.category !== 'Transfer'
const visa = { key: 'visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true }
const tune = { key: 'tune', name: 'Tunewave', category: 'Subscription', type: 'Expense', active: true }
const row = (t, m, amount) => ({ id: `${t.key}${m}`, templateKey: t.key, name: t.name, category: t.category, type: 'Expense', year: 2026, month: m, amount })
const months = [1, 2, 3].map((m) => [row(visa, m, -300), row(tune, m, -11), row({ key: 'el', category: 'Bill' }, m, -100)])
const marked = (ls) => ls.map((l) => withCards(l, [visa, { ...tune, paidWith: { card: 'visa' } }]))
const total = (sums) => [...sums.values()].reduce((s, v) => s + v, 0)
const spend = (ls) => ls.reduce((s, l) => s + -monthTotals(l.filter(isSpend)).expense, 0)

describe('spend by category with a bill on a card', () => {
  it('nothing marked: as it always was', () => {
    const sums = categoryTotals(months, isSpend)
    expect(Object.fromEntries(sums)).toEqual({ 'Credit Card': 900, Subscription: 33, Bill: 300 })
    expect(cardSpend(months, isSpend)).toBe(0)
  })
  it("the subscription keeps its cost, Credit Card gives that money up, and the categories add up to the spend", () => {
    const ls = marked(months)
    const sums = categoryTotals(ls, isSpend)
    expect(Object.fromEntries(sums)).toEqual({ 'Credit Card': 867, Subscription: 33, Bill: 300 })
    expect(total(sums)).toBe(spend(ls))
    expect(spend(ls)).toBe(1200)
    expect(cardSpend(ls, isSpend)).toBe(33)
    expect(cardShortfall(ls, isSpend)).toBe(0)
  })
  it('more on cards than the card payments: Credit Card reads 0 and the shortfall says by how much', () => {
    // Card payments 3 x 20 = 60; the subscription on it 3 x 30 = 90; 30 is in no card payment.
    const ls = [1, 2, 3].map((m) => withCards([row(visa, m, -20), row(tune, m, -30)], [visa, { ...tune, paidWith: { card: 'visa' } }]))
    expect(Object.fromEntries(categoryTotals(ls, isSpend))).toEqual({ 'Credit Card': 0, Subscription: 90 })
    expect(cardShortfall(ls, isSpend)).toBe(30)
    expect(cardShortfall(months, isSpend)).toBe(0)
  })
})
