// What marking a bill as paid with a card writes: the bill's own document, and
// nothing on any month row. Synthetic data only.
import { describe, it, expect } from 'vitest'
import { templateChanges, billRowPatch, staleScheduleRows, scheduleChanged } from './writeGuards'

const stream = { id: 'streambox', key: 'streambox', name: 'StreamBox', type: 'Expense', amount: -15.99,
  category: 'Subscription', active: true, autopay: true, dueDay: 8, dueLabel: '8TH', frequency: 'monthly' }
const formOf = (t, over = {}) => ({
  name: t.name, category: t.category, type: t.type, amount: Math.abs(t.amount), dueDay: t.dueDay,
  dueLabel: t.dueLabel, dueDay2: null, autopay: !!t.autopay, active: !!t.active, frequency: t.frequency,
  anchorDate: null, nextDue: null, episodic: false, currentOverride: null, ...over })
const row = { id: 'streambox_2026-12', templateKey: 'streambox', year: 2026, month: 12, amount: -15.99, paid: false }

describe('a mark is one field on the bill', () => {
  it('an unmarked bill saved with "bank" changes nothing', () => {
    expect(templateChanges(stream, formOf(stream, { paidWith: null }))).toEqual({})
  })
  it('marking writes only the mark', () => {
    expect(templateChanges(stream, formOf(stream, { paidWith: { card: 'skyline-visa' } })))
      .toEqual({ paidWith: { card: 'skyline-visa' } })
  })
  it('a since month is part of the mark', () => {
    const marked = { ...stream, paidWith: { card: 'skyline-visa' } }
    expect(templateChanges(marked, formOf(marked, { paidWith: { card: 'skyline-visa', since: { year: 2026, month: 6 } } })))
      .toEqual({ paidWith: { card: 'skyline-visa', since: { year: 2026, month: 6 } } })
  })
  it('a mark with no card is the bank: stored as null, never as given', () => {
    const marked = { ...stream, paidWith: { card: 'skyline-visa' } }
    expect(templateChanges(marked, formOf(marked, { paidWith: { card: '' } }))).toEqual({ paidWith: null })
    expect(templateChanges(marked, formOf(marked, { paidWith: { card: 'other-card' } }))).toEqual({ paidWith: { card: 'other-card' } })
  })
  it('the same mark written another way is not an edit', () => {
    const marked = { ...stream, paidWith: { since: { month: 6, year: 2026 }, card: 'skyline-visa' } }
    expect(templateChanges(marked, formOf(marked, { paidWith: { card: 'skyline-visa', since: { year: 2026, month: 6 } } })))
      .toEqual({})
  })
  it('back to the bank is null (the data layer turns it into a removed field)', () => {
    const marked = { ...stream, paidWith: { card: 'skyline-visa' } }
    expect(templateChanges(marked, formOf(marked, { paidWith: null }))).toEqual({ paidWith: null })
  })
  it('no month row takes anything from a mark, and it is not a change of schedule', () => {
    const changed = { paidWith: { card: 'skyline-visa' } }
    expect(billRowPatch(stream, changed, row, [-15.99])).toEqual({})
    expect(billRowPatch(stream, { paidWith: null }, row, [-15.99])).toEqual({})
    expect(scheduleChanged(stream, changed)).toBe(false)
    const future = { ...row, id: 'streambox_2027-01', year: 2027, month: 1 }
    expect(staleScheduleRows({ ...stream, ...changed }, [future], { y: 2026, m: 12, day: 4 }, () => [-15.99]).removable).toEqual([])
  })
})
