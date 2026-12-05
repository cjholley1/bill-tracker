// Which rows paying ahead may write: only those opening the month would write,
// for this month up to 18 months on, never a balance, never over a stored id.
import { describe, it, expect } from 'vitest'
import { canOpen, unopenedSlots, payAheadPlan, newRow, AHEAD_MONTHS } from './payAhead'

const TODAY = { y: 2026, m: 12, day: 5 }
const t = { key: 'power', name: 'Power', type: 'Expense', category: 'Bill', active: true, autopay: true, dueDay: 20, frequency: 'monthly', dueLabel: 'online' }
const none = () => false

describe('which months may be opened', () => {
  it('this month to 18 months on', () => {
    expect(AHEAD_MONTHS).toBe(18)
    expect([[2026, 11], [2026, 12], [2028, 6], [2028, 7]].map(([y, m]) => canOpen(y, m, TODAY))).toEqual([false, true, true, false])
  })
})

describe('the rows opening a month would add', () => {
  it('one per occurrence with no row, as newRow writes it', () => {
    const [slot] = unopenedSlots(t, 2027, 2, [], none, TODAY)
    expect(slot).toMatchObject({ id: 'power_2027-02', idSeq: 1, occ: { day: 20, seq: 1 } })
    expect(newRow(t, 2027, 2, slot.occ, slot.idSeq, 90, false)).toEqual({
      templateKey: 'power', year: 2027, month: 2, seq: 1, name: 'Power', category: 'Bill', type: 'Expense',
      dueDay: 20, dueLabel: 'online', amount: -90, autopay: true, paid: false, userOverride: false, notes: '', estimated: false,
    })
  })
  it('none where the row is stored, where its id is taken, for a balance, a stopped bill or a closed month', () => {
    const stored = [{ id: 'power_2027-02', templateKey: 'power', year: 2027, month: 2 }]
    expect(unopenedSlots(t, 2027, 2, stored, none, TODAY)).toEqual([])
    expect(unopenedSlots(t, 2027, 2, [], (id) => id === 'power_2027-02', TODAY)).toEqual([])
    expect(unopenedSlots({ ...t, type: 'Balance' }, 2027, 2, [], none, TODAY)).toEqual([])
    expect(unopenedSlots({ ...t, active: false }, 2027, 2, [], none, TODAY)).toEqual([])
    expect(unopenedSlots({ ...t, active: undefined }, 2027, 2, [], none, TODAY)).toEqual([])   // as opening the month skips it
    expect(unopenedSlots(t, 2026, 11, [], none, TODAY)).toEqual([])
  })
})

describe('the plan for paying ahead', () => {
  it('each row ticked as a tap ticks it, months in order, nothing twice', () => {
    const plan = payAheadPlan(t, [{ y: 2027, m: 3 }, { y: 2027, m: 2 }, { y: 2027, m: 3 }], [], 90, TODAY)
    expect(plan.rows.map((r) => [r.id, r.data.paid, r.data.userOverride, r.data.amount])).toEqual([
      ['power_2027-02', true, true, -90], ['power_2027-03', true, true, -90]])
    expect(plan.nextDue).toBeNull()
  })
  it('a quarterly bill: each tick moves the next due date on, the last one is kept', () => {
    const q = { ...t, key: 'cover', frequency: 'quarterly', nextDue: { year: 2027, month: 1 } }
    const plan = payAheadPlan(q, [{ y: 2027, m: 1 }, { y: 2027, m: 2 }, { y: 2027, m: 4 }], [], 300, TODAY)
    expect(plan.rows.map((r) => [r.id, r.nextDue])).toEqual([
      ['cover_2027-01', { year: 2027, month: 4 }], ['cover_2027-04', { year: 2027, month: 7 }]])
    expect(plan.nextDue).toEqual({ year: 2027, month: 7 })
  })
})
