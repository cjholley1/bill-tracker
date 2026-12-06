// Which rows paying ahead may write: only those opening the month would write,
// for this month up to 18 months on, never a balance, never over a stored id.
import { describe, it, expect } from 'vitest'
import { unopenedSlots, payAheadPlan, movesNextDue } from './payAhead'
import { canOpen, newRow, AHEAD_MONTHS, planMonthWrites } from './materialize'
import { matrixRows } from '../views/Matrix.jsx'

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

// One rule for which rows a month nobody has opened gets: the Matrix's dashed
// cells, the rows paying ahead writes and the rows opening the month writes are
// all lib/materialize's (newSlots, newRow), so they cannot drift apart.
describe('what a month nobody has opened offers is what opening it writes', () => {
  const bills = [
    t,
    { ...t, key: 'cover', name: 'House cover', frequency: 'quarterly', nextDue: { year: 2027, month: 2 }, dueDay: 9 },
    { ...t, key: 'yard', name: 'Yard help', frequency: 'biweekly', anchorDate: '2026-12-04', dueDay: null, amount: -40 },
    { ...t, key: 'phone', name: 'Phone', frequency: 'semimonthly', dueDay: 1, dueDay2: 16, amount: -25 },
    { ...t, key: 'wage', name: 'Pay', type: 'Income', category: 'Income', amount: 2000, dueDay: 1 },
    { ...t, key: 'old', name: 'Old club', active: false },
    { ...t, key: 'chk', name: 'Everyday account', type: 'Balance', category: 'Balance', amount: 0, dueDay: 1 },
  ]
  const amountOf = (b) => b.amount ?? 0
  const stored = [
    // February opened for the phone bill only; a yard row sat a day early; a row holding only a tick.
    { id: 'phone_2027-02', ...newRow(bills[3], 2027, 2, { day: 1 }, 1, -25, false) },
    { id: 'yard_2027-03', ...newRow(bills[2], 2027, 3, { day: 11 }, 1, -40, false) },
    { id: 'power_2027-04', templateKey: 'power', year: 2027, month: 4, seq: 1, paid: true, userOverride: true },
  ]
  const ctx = { templates: bills, stored, byId: new Map(stored.map((r) => [r.id, r])), today: TODAY, effectiveAmount: amountOf, paidContribution: () => 0 }
  const months = []
  for (let k = -1; k <= AHEAD_MONTHS + 1; k++) { const i = TODAY.y * 12 + TODAY.m - 1 + k; months.push({ y: Math.floor(i / 12), m: (i % 12) + 1 }) }

  it('every month from last month to one past the limit: the same ids and the same rows', () => {
    let seen = 0
    for (const { y, m } of months) {
      const opening = planMonthWrites(y, m, ctx).creates.filter((c) => c.data.type !== 'Balance')
      const monthRows = stored.filter((r) => r.year === y && r.month === m)
      const ahead = bills.flatMap((b) => unopenedSlots(b, y, m, monthRows, (id) => ctx.byId.has(id), TODAY)
        .map((s) => ({ id: s.id, data: newRow(b, y, m, s.occ, s.idSeq, amountOf(b), false) })))
      expect(ahead).toEqual(opening)
      seen += ahead.length
    }
    expect(seen).toBeGreaterThan(80)
  })

  it('the Matrix draws exactly those as dashed cells', () => {
    for (const year of [2026, 2027, 2028]) {
      const rows = matrixRows(stored, year, true, new Set(), () => null, { templates: bills, today: TODAY, amountOf })
      const drawn = rows.flatMap((r) => Object.entries(r.cells).flatMap(([m, c]) => c.ahead.map((e) => [e.slot.id, Number(m), e.bill.amount])))
      const opening = months.filter((x) => x.y === year).flatMap(({ y, m }) => planMonthWrites(y, m, ctx).creates
        // A row with no figure is not drawn (nothing to pay); every other one is.
        .filter((c) => c.data.type !== 'Balance' && c.data.amount !== 0).map((c) => [c.id, m, c.data.amount]))
      expect({ year, drawn: drawn.sort() }).toEqual({ year, drawn: opening.sort() })
    }
  })
})

describe('whether paying ahead moves the next due date', () => {
  const q = { ...t, key: 'cover', frequency: 'quarterly', nextDue: { year: 2027, month: 4 } }
  it('it does when any picked month moves it, even if others do not', () => {
    // January would move the date to April, where it already is; April moves it to July.
    expect(movesNextDue(q, [{ y: 2027, m: 1 }])).toBe(false)
    expect(movesNextDue(q, [{ y: 2027, m: 4 }])).toBe(true)
    expect(movesNextDue(q, [{ y: 2027, m: 1 }, { y: 2027, m: 4 }])).toBe(true)
  })
  it('nothing picked, or a bill with no date to move: it does not', () => {
    expect(movesNextDue(q, [])).toBe(false)
    expect(movesNextDue(t, [{ y: 2027, m: 2 }, { y: 2027, m: 3 }])).toBe(false)
  })
})
