// A bill on a card is counted once: in the card payment. These are the Month
// figures and the status rules shared with the daily reminder. Synthetic data only.
import { describe, it, expect } from 'vitest'
import { withCards } from './paidWith'
import { instanceStatus, displayStatus, STATUS_STYLE } from './status'
import { monthTotals, billProgress, missedBills } from './calc'
import { missedGroups, unpaidCount } from './missed'
import { afterBills } from './afterBills'
import { triageSections, sectionOf } from './triage'

const today = { y: 2026, m: 12, day: 20 }
const visa = { key: 'skyline-visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true }
const stream = { key: 'streambox', name: 'StreamBox', category: 'Subscription', type: 'Expense', active: true }
const marked = { ...stream, paidWith: { card: visa.key } }
const r = (key, name, category, type, amount, extra = {}) => ({ id: `${key}_${extra.year ?? 2026}-${extra.month ?? 12}`,
  templateKey: key, name, category, type, amount, year: 2026, month: 12, paid: false, ...extra })

// December: pay in, rent bill, the card payment, the subscription on the card.
const dec = [
  r('pay', 'Paycheck', 'Income', 'Income', 3000, { paid: true, dueDay: 1 }),
  r('checking', 'Cedar Checking Balance', 'Balance', 'Balance', 2000),
  r('rent', 'Rent', 'Bill', 'Expense', -1200, { dueDay: 3, paid: true }),
  r(visa.key, visa.name, 'Credit Card', 'Expense', -400, { dueDay: 25 }),
  r(stream.key, stream.name, 'Subscription', 'Expense', -15.99, { dueDay: 8 }),
]
const unmarkedTs = [visa, stream]
const markedTs = [visa, marked]

describe('the Month figures count a bill on a card once', () => {
  it('nothing marked: the figures are what they always were', () => {
    const read = withCards(dec, unmarkedTs)
    expect(read).toBe(dec)
    expect(monthTotals(read)).toEqual({ income: 3000, expense: -1615.99, net: 1384.01 })
    expect(billProgress(read)).toMatchObject({ count: 3, paidCount: 1, remainingAmt: 415.99 })
  })
  it('marked: Out, the net, Left to pay and N/M leave it out', () => {
    const read = withCards(dec, markedTs)
    expect(monthTotals(read)).toEqual({ income: 3000, expense: -1600, net: 1400 })
    expect(billProgress(read)).toMatchObject({ count: 2, paidCount: 1, remainingAmt: 400, totalAmt: 1600 })
  })
  it('ticking it moves neither the paid count nor the money', () => {
    const read = withCards(dec, markedTs).map((i) => (i.templateKey === stream.key ? { ...i, paid: true } : i))
    expect(billProgress(read)).toMatchObject({ count: 2, paidCount: 1, remainingAmt: 400, paidAmt: 1200 })
  })
  it('a property group can still count its own bill on a card', () => {
    const read = withCards(dec, markedTs)
    expect(monthTotals(read, { withCards: true })).toEqual(monthTotals(dec))
  })
  it('a credit against a bill on a card goes back on the card, not the bank', () => {
    const refund = r(stream.key, stream.name, 'Subscription', 'Expense', 5, { id: 'cr', isCredit: true })
    expect(monthTotals(withCards([...dec, refund], markedTs))).toEqual({ income: 3000, expense: -1600, net: 1400 })
  })
  it('After bills leaves it out, and does not call it a bill with no amount', () => {
    const kindOf = () => 'checking'
    const before = afterBills(dec, { kindOf, rel: 0 })
    const after = afterBills(withCards(dec, markedTs), { kindOf, rel: 0 })
    expect(after.value - before.value).toBeCloseTo(15.99, 2)
    const blank = dec.map((i) => (i.templateKey === stream.key ? { ...i, amount: 0 } : i))
    expect(afterBills(blank, { kindOf, rel: 0 }).noAmount).toBe(1)
    expect(afterBills(withCards(blank, markedTs), { kindOf, rel: 0 }).noAmount).toBe(0)
  })
  it('unmarking puts every figure back exactly', () => {
    const back = withCards(withCards(dec, markedTs), unmarkedTs)
    expect(monthTotals(back)).toEqual(monthTotals(dec))
    expect(billProgress(back)).toEqual(billProgress(dec))
  })
})

describe('the status rules (shared with the daily reminder)', () => {
  const late = r(stream.key, stream.name, 'Subscription', 'Expense', -15.99, { dueDay: 8 })
  it('a bill not on a card reads exactly as before', () => {
    expect(instanceStatus(late, 2026, 12, today)).toBe('overdue')
    expect(displayStatus(late, 2026, 12, today)).toBe('overdue')
  })
  it('read through its mark, a bill on a card unticked past its day is on-card, never overdue', () => {
    const [read] = withCards([late], markedTs)
    expect(instanceStatus(read, 2026, 12, today)).toBe('on-card')
    expect(displayStatus(read, 2026, 12, today)).toBe('on-card')
    expect(STATUS_STYLE['on-card'].label).toBe('ON CARD')
  })
  it('never due soon, never an autopay debit, paid once ticked', () => {
    const [soon] = withCards([{ ...late, dueDay: 22 }], markedTs)
    expect(displayStatus(soon, 2026, 12, today)).toBe('on-card')
    const [auto] = withCards([{ ...late, dueDay: 22, autopay: true }], markedTs)
    expect(displayStatus(auto, 2026, 12, today)).toBe('on-card')
    const [nextMonth] = withCards([{ ...late, month: 1, year: 2027, dueDay: 1 }], markedTs)
    expect(displayStatus(nextMonth, 2027, 1, { ...today, day: 30 })).toBe('on-card')
    const [ticked] = withCards([{ ...late, paid: true }], markedTs)
    expect(displayStatus(ticked, 2026, 12, today)).toBe('paid')
  })
  it('a bill on a card with no amount still asks for one', () => {
    const [blank] = withCards([{ ...late, amount: 0 }], markedTs)
    expect(displayStatus(blank, 2026, 12, today)).toBe('needs-amount')
  })
  it('a past month: missed bills and their total leave it out', () => {
    const nov = r(stream.key, stream.name, 'Subscription', 'Expense', -15.99, { month: 11, dueDay: 8 })
    const novCard = r(visa.key, visa.name, 'Credit Card', 'Expense', -390, { month: 11, dueDay: 25 })
    expect(missedBills([nov, novCard], today).map((i) => i.templateKey)).toEqual([stream.key, visa.key])
    const read = withCards([nov, novCard], markedTs)
    expect(missedBills(read, today).map((i) => i.templateKey)).toEqual([visa.key])
    // A sheet opened before the mark: its total and count leave the row out.
    const groups = missedGroups([nov.id, novCard.id], read)
    expect(groups[0].due).toBe(390)
    expect(unpaidCount(groups)).toBe(1)
  })
  it('since a month: a missed bill from before the switch is still bank money', () => {
    const oct = r(stream.key, stream.name, 'Subscription', 'Expense', -15.99, { month: 10, dueDay: 8 })
    const ts = [visa, { ...stream, paidWith: { card: visa.key, since: { year: 2026, month: 11 } } }]
    expect(missedBills(withCards([oct], ts), today)).toHaveLength(1)
  })
})

describe('where it sits in the By-date list', () => {
  const read = withCards(dec, markedTs)
  it('in-line: with the open rows in date order, never under Needs you', () => {
    const s = triageSections(read, { y: 2026, m: 12, today, isCurrent: true })
    expect(s.needs.map((i) => i.templateKey)).toEqual([])
    expect(Object.keys(s)).not.toContain('cards')
    const ticked = read.map((i) => (i.templateKey === stream.key ? { ...i, paid: true } : i))
    expect(sectionOf(ticked.find((i) => i.templateKey === stream.key), 2026, 12, today)).toBe('done')
  })
  it('Done says what was paid from the bank apart from what went on cards', () => {
    const ticked = read.map((i) => (i.templateKey === stream.key ? { ...i, paid: true } : i))
    const s = triageSections(ticked, { y: 2026, m: 12, today, isCurrent: true })
    expect(s.doneAmt).toBe(1200)
    expect(s.doneCardAmt).toBe(15.99)
    const plain = triageSections(dec.map((i) => (i.templateKey === stream.key ? { ...i, paid: true } : i)),
      { y: 2026, m: 12, today, isCurrent: true })
    expect(plain.doneAmt).toBe(1215.99)
    expect(plain.doneCardAmt).toBe(0)
  })
})
