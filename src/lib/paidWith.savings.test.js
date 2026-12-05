// A bill paid with a card and the marked savings contribution each keep their
// own rule and never meet: a transfer is never on a card (even with a mark left
// on it), and a bill on a card is never a savings row. Synthetic data only.
import { describe, it, expect } from 'vitest'
import { withCards, paidWithOf } from './paidWith'
import { contributionKeys, asBill, asBills, nextMonthBills, isSavingsDue } from './savings'
import { billProgress } from './calc'
import { triageSections } from './triage'
import { matrixRows } from '../views/Matrix.jsx'

const visa = { key: 'visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true, amount: -300, dueDay: 25, frequency: 'monthly' }
const tune = { key: 'tune', name: 'Tunewave Music', category: 'Subscription', type: 'Expense', active: true, amount: -10.99, dueDay: 3, frequency: 'monthly', paidWith: { card: 'visa' } }
// The contribution, with a card mark left on it from when it was typed as an expense.
const save = { key: 'save', name: 'To savings', category: 'Transfer', type: 'Transfer', active: true, amount: -200, dueDay: 5, frequency: 'monthly', savingsContribution: true, paidWith: { card: 'visa' } }
const templates = [visa, tune, save]
const row = (t, extra = {}) => ({ id: `${t.key}_2026-12`, templateKey: t.key, name: t.name, category: t.category, type: t.type,
  year: 2026, month: 12, amount: t.amount, dueDay: t.dueDay, paid: false, ...extra })
const today = { y: 2026, m: 12, day: 20 }
const keys = contributionKeys(templates)

describe('a card-paid bill and the savings contribution never meet', () => {
  it('a transfer is never on a card, whatever mark it carries', () => {
    expect(paidWithOf(save, new Map(templates.map((t) => [t.key, t])))).toMatchObject({ state: 'lapsed', why: 'not-a-bill' })
    const read = withCards([row(visa), row(tune), row(save)], templates)
    expect(read.find((i) => i.templateKey === 'save').onCard).toBeUndefined()
    expect(read.find((i) => i.templateKey === 'tune').onCard).toEqual({ key: 'visa', name: 'Skyline Visa' })
    // ...and read as a bill it is still not on a card.
    expect(asBill(read.find((i) => i.templateKey === 'save'), keys)).toMatchObject({ type: 'Expense', amount: -200 })
    expect(asBill(read.find((i) => i.templateKey === 'save'), keys).onCard).toBeUndefined()
  })
  it('a bill on a card is never a savings row', () => {
    expect([...keys]).toEqual(['save'])
    const t = withCards([row(tune)], templates)[0]
    expect(isSavingsDue(t, keys)).toBe(false)
    expect(asBill(t, keys)).toBe(t)
  })
  it('the Month count and Done amounts: the contribution as a bill from the bank, the card bill apart', () => {
    // Visa 300 and the contribution 200 are bank bills; Tunewave 10.99 is on the card.
    const read = withCards([row(visa, { paid: true }), row(tune, { paid: true }), row(save, { paid: true })], templates)
    expect(billProgress(asBills(read, keys))).toMatchObject({ count: 2, paidCount: 2, totalAmt: 500, remainingAmt: 0 })
    const s = triageSections(read, { y: 2026, m: 12, today, isCurrent: true, contributionKeys: keys })
    expect(s.doneAmt).toBe(500)
    expect(s.doneCardAmt).toBe(10.99)
  })
  it("next month's stand-ins: the contribution is due from the bank, the card bill is on the card", () => {
    const rows = withCards(nextMonthBills([row(visa), row(tune), row(save)], templates, today, (t) => t.amount, keys), templates)
    const jan = (k) => rows.find((i) => i.templateKey === k && i.month === 1)
    expect(jan('save')).toMatchObject({ type: 'Expense', amount: -200 })
    expect(jan('save').onCard).toBeUndefined()
    expect(jan('tune').onCard).toEqual({ key: 'visa', name: 'Skyline Visa' })
  })
  it('the Matrix: one row each, the card only on the card bill', () => {
    const read = withCards([row(visa), row(tune), row(save)], templates)
    const rows = matrixRows(read, 2026, false, keys, (k) => (k === 'tune' ? 'Skyline Visa' : null))
    expect(rows.map((r) => [r.key, r.card])).toEqual([['tune', 'Skyline Visa'], ['save', null], ['visa', null]])
    expect(rows.find((r) => r.key === 'save').cells[12].rows[0].bill).toMatchObject({ type: 'Expense', amount: -200 })
  })
})
