import { describe, it, expect } from 'vitest'
import { triageSections, sectionOf } from './triage'

const today = { y: 2026, m: 12, day: 10 }
const at = { y: 2026, m: 12, today, isCurrent: true }
let n = 0
const row = (f) => ({
  id: `r${++n}`, name: f.name || `Row ${n}`, year: 2026, month: 12, type: 'Expense',
  amount: -100, paid: false, autopay: false, dueDay: 15, ...f,
})
const names = (xs) => xs.map((i) => i.name)

describe('the three parts of the By-date list', () => {
  const list = [
    row({ name: 'Late bill', dueDay: 5 }),                                  // overdue
    row({ name: 'Soon bill', dueDay: 12 }),                                 // due soon
    row({ name: 'Unconfirmed autopay', dueDay: 3, autopay: true }),         // autopay to confirm
    row({ name: 'Autopay in two days', dueDay: 12, autopay: true }),        // autopay-soon: happens by itself
    row({ name: 'Later bill', dueDay: 25 }),
    row({ name: 'Pay', type: 'Income', amount: 2000, dueDay: 8 }),          // expected income, before today
    row({ name: 'Undated bill', dueDay: null }),
    row({ name: 'Paid bill', dueDay: 2, paid: true }),
    row({ name: 'Got pay', type: 'Income', amount: 900, dueDay: 1, paid: true }),
    row({ name: 'Refund', amount: 40, isCredit: true, dueDay: 4 }),
    row({ name: 'Checking', type: 'Balance', amount: 5000, dueDay: null }),
    row({ name: 'No figure yet', amount: 0, dueDay: 20 }),
  ]
  const s = triageSections(list, at)

  it('puts overdue, due-soon and autopays to confirm first, by day', () => {
    expect(names(s.needs)).toEqual(['Unconfirmed autopay', 'Late bill', 'Soon bill'])
  })
  it('keeps the rest in date order around the TODAY line, undated ones apart', () => {
    expect(names(s.before)).toEqual(['Pay'])
    expect(names(s.after)).toEqual(['Autopay in two days', 'Later bill'])
    expect(names(s.undated)).toEqual(['Undated bill'])
  })
  it('folds paid, received and refund rows, by day', () => {
    expect(names(s.done)).toEqual(['Got pay', 'Paid bill', 'Refund'])
  })
  it('counts only paid bills in the done figure, never a refund or income', () => {
    expect(s.doneAmt).toBe(100)
  })
  it('leaves out balances and rows with no amount, as the date list always has', () => {
    const all = [...s.needs, ...s.before, ...s.after, ...s.undated, ...s.done]
    expect(names(all)).not.toContain('Checking')
    expect(names(all)).not.toContain('No figure yet')
    expect(s.empty).toBe(false)
  })
})

describe('a month other than the current one', () => {
  it('has no TODAY split: every open dated row is in date order', () => {
    const list = [row({ name: 'B', dueDay: 20, month: 1, year: 2027 }), row({ name: 'A', dueDay: 2, month: 1, year: 2027 })]
    const s = triageSections(list, { y: 2027, m: 1, today, isCurrent: false })
    expect(names(s.before)).toEqual(['A', 'B'])
    expect(s.after).toEqual([])
    expect(s.needs).toEqual([])
  })
  it('in a past month, an unpaid bill needs you and an unticked pay stays open', () => {
    const list = [row({ name: 'Old bill', month: 11 }), row({ name: 'Old pay', type: 'Income', amount: 50, month: 11 })]
    const s = triageSections(list, { y: 2026, m: 11, today, isCurrent: false })
    expect(names(s.needs)).toEqual(['Old bill'])
    expect(names(s.before)).toEqual(['Old pay'])
  })
})

describe('a row just tapped stays where it was', () => {
  const late = row({ name: 'Late', dueDay: 5 })
  it('a bill ticked out of Needs you stays there while pinned, and folds once the pin goes', () => {
    const ticked = { ...late, paid: true }
    expect(sectionOf(late, 2026, 12, today)).toBe('needs')
    const pinned = triageSections([ticked], { ...at, pinned: new Map([[late.id, 'needs']]) })
    expect(names(pinned.needs)).toEqual(['Late'])
    expect(pinned.done).toEqual([])
    const after = triageSections([ticked], at)
    expect(names(after.done)).toEqual(['Late'])
    expect(after.needs).toEqual([])
  })
  it('a row unticked inside the open fold stays in the fold while pinned', () => {
    const s = triageSections([late], { ...at, pinned: new Map([[late.id, 'done']]) })
    expect(names(s.done)).toEqual(['Late'])
    expect(s.needs).toEqual([])
    expect(s.doneAmt).toBe(0) // unpaid now, so not counted as paid
  })
  it('a pinned open row keeps its place in date order', () => {
    const later = row({ name: 'Later', dueDay: 20 })
    const s = triageSections([{ ...later, paid: true }], { ...at, pinned: new Map([[later.id, 'open']]) })
    expect(names(s.after)).toEqual(['Later'])
  })
})

describe('an empty month and a month with nothing needing you', () => {
  it('a month with no rows, or only balances, is empty', () => {
    expect(triageSections([], at).empty).toBe(true)
    expect(triageSections([row({ type: 'Balance', amount: 10 })], at).empty).toBe(true)
  })
  it('a month where everything is paid or still to come has no Needs you rows', () => {
    const s = triageSections([row({ dueDay: 1, paid: true }), row({ dueDay: 28 })], at)
    expect(s.needs).toEqual([])
    expect(s.empty).toBe(false)
  })
})

describe('the TODAY boundary (today is the 10th)', () => {
  const s = triageSections([
    row({ name: 'Bill due today', dueDay: 10 }),
    row({ name: 'Bill due yesterday', dueDay: 9 }),
    row({ name: 'Autopay due today', dueDay: 10, autopay: true }),
    row({ name: 'Autopay due yesterday', dueDay: 9, autopay: true }),
    row({ name: 'Pay due today', type: 'Income', amount: 1500, dueDay: 10 }),
    row({ name: 'Paid bill due today', dueDay: 10, paid: true }),
  ], at)
  it('a bill due today needs you now, as one due yesterday does', () => {
    expect(names(s.needs)).toEqual(['Autopay due yesterday', 'Bill due yesterday', 'Bill due today'])
  })
  it('an autopay or pay due today sits on the TODAY side of the line, not before it', () => {
    expect(names(s.after)).toEqual(['Autopay due today', 'Pay due today'])
    expect(names(s.before)).toEqual([])
  })
  it('a bill due today that is paid is done', () => {
    expect(names(s.done)).toEqual(['Paid bill due today'])
  })
  it('a bill due today, just ticked and pinned where it was, stays with what needs you', () => {
    const bill = row({ name: 'Ticked today', dueDay: 10, paid: true })
    expect(names(triageSections([bill], { ...at, pinned: new Map([[bill.id, 'needs']]) }).needs)).toEqual(['Ticked today'])
  })
  it('one tapped open and pinned there goes on the TODAY side, never before the line', () => {
    const bill = row({ name: 'Pinned open', dueDay: 10 })
    const p = triageSections([bill], { ...at, pinned: new Map([[bill.id, 'open']]) })
    expect([names(p.before), names(p.after)]).toEqual([[], ['Pinned open']])
  })
})
