import { describe, it, expect } from 'vitest'
import { planOneOff, oneOffId, oneOffGroups, daysIn, addOneOffWith } from './oneOff'
import { fakeRowStore } from './rowStore.fake'
import { monthTotals, billProgress, missedBills, gapMonths, nextMonthRows, opensMonth, serverMonthUnopened } from './calc'
import { displayStatus } from './status'
import { isAdhoc, planMonth } from './frequency'
import { triageSections } from './triage'
import { afterBills } from './afterBills'
import { categoryTotals } from './trends'
import { burnRate, baselines } from './projections'
import { autoMarkable } from './writeGuards'

const form = (f = {}) => ({ kind: 'charge', name: 'Furnace repair', amount: '240', day: '9', category: 'Bill', paid: false, ...f })
const at = { y: 2026, m: 12 }

describe('what the Add sheet stores', () => {
  it('a charge: every field of a one-off row, no bill, the amount negative', () => {
    expect(planOneOff(form(), at)).toEqual({
      problems: {},
      data: {
        templateKey: null, year: 2026, month: 12, seq: 99,
        name: 'Furnace repair', category: 'Bill', type: 'Expense',
        dueDay: 9, dueLabel: '', amount: -240,
        autopay: false, paid: false, userOverride: true, adhoc: true,
        isCredit: false, notes: '',
      },
    })
  })
  it('a refund: stored positive and as a credit, like every refund, received or not as the sheet says', () => {
    const { data } = planOneOff(form({ kind: 'refund', name: 'Returned boots', amount: '89.99', paid: true }), at)
    expect(data).toMatchObject({ amount: 89.99, isCredit: true, paid: true, type: 'Expense', templateKey: null })
    expect(planOneOff(form({ kind: 'refund', name: 'Returned boots', amount: '89.99', paid: false }), at).data.paid).toBe(false)
  })
  it('the name is trimmed; a blank day is "sometime this month"; a sum is worked out', () => {
    const { data } = planOneOff(form({ name: '  Gutter guy ', day: ' ', amount: '=100+40.5' }), at)
    expect(data).toMatchObject({ name: 'Gutter guy', dueDay: null, amount: -140.5 })
  })
  it('an empty name is refused and says so, instead of doing nothing', () => {
    expect(planOneOff(form({ name: '   ' }), at)).toEqual({ problems: { name: 'Say what it was.' }, data: null })
  })
  it('a missing, zero, unreadable or minus amount is refused with its own message', () => {
    expect(planOneOff(form({ amount: '' }), at).problems).toEqual({ amount: 'Type an amount.' })
    expect(planOneOff(form({ amount: '0' }), at).problems).toEqual({ amount: 'Type an amount above zero.' })
    expect(planOneOff(form({ amount: '12abc' }), at).problems).toEqual({ amount: 'Not understood. Check the figure.' })
    expect(planOneOff(form({ amount: '-20' }), at).problems.amount).toMatch(/Refund/)
  })
  it('a day outside the month is refused, by the month\'s own length', () => {
    expect(planOneOff(form({ day: '31' }), { y: 2026, m: 11 }).problems).toEqual({ day: 'A day from 1 to 30, or leave it blank.' })
    expect(planOneOff(form({ day: '29' }), { y: 2027, m: 2 }).problems.day).toMatch(/1 to 28/)
    expect(planOneOff(form({ day: '29' }), { y: 2028, m: 2 }).data.dueDay).toBe(29)
    expect(planOneOff(form({ day: '0' }), at).problems.day).toBeTruthy()
    expect(planOneOff(form({ day: '2.5' }), at).problems.day).toBeTruthy()
  })
  it('only a real group is taken; balances, income and transfers are not groups for it', () => {
    expect(oneOffGroups()).not.toContain('Income')
    expect(oneOffGroups()).not.toContain('Balance')
    expect(oneOffGroups()).not.toContain('Transfer')
    expect(planOneOff(form({ category: 'Income' }), at).problems).toEqual({ group: 'Pick a group.' })
  })
  it('several problems are all reported at once, and nothing is stored', () => {
    const p = planOneOff(form({ name: '', amount: '', day: '40' }), at)
    expect(Object.keys(p.problems).sort()).toEqual(['amount', 'day', 'name'])
    expect(p.data).toBeNull()
  })
  it('its id is the one-off id form, which cleanup and generation already step over', () => {
    const id = oneOffId(2026, 3, '1765000000000123')
    expect(id).toBe('oneoff_2026-03_x1765000000000123')
    expect(isAdhoc(id)).toBe(true)
    expect(daysIn(2026, 2)).toBe(28)
  })
})

// The one-off row through every reader. ------------------------------------
const charge = { id: oneOffId(2026, 12, '1'), ...planOneOff(form({ amount: '240' }), at).data }
const refund = { id: oneOffId(2026, 12, '2'), ...planOneOff(form({ kind: 'refund', name: 'Returned boots', amount: '40' }), at).data }
const bill = { id: 'phone_2026-12', templateKey: 'phone', year: 2026, month: 12, name: 'Mobile Phone', category: 'Bill', type: 'Expense', amount: -85, dueDay: 11, paid: false }
const pay = { id: 'pay_2026-12', templateKey: 'pay', year: 2026, month: 12, name: 'Paycheck', category: 'Income', type: 'Income', amount: 2000, dueDay: 4, paid: false }
const today = { y: 2026, m: 12, day: 4 }

describe('a one-off with no bill, through every reader', () => {
  it('does not show that its month was opened; a bill\'s row, or a one-off against a bill, does', () => {
    expect(opensMonth(charge)).toBe(false)
    expect(opensMonth(bill)).toBe(true)
    expect(opensMonth({ ...bill, id: 'phone_2026-12_x5', adhoc: true })).toBe(true)
  })
  it('month totals: a charge counts out, a refund counts back, as any credit does', () => {
    expect(monthTotals([bill, pay])).toEqual({ income: 2000, expense: -85, net: 1915 })
    expect(monthTotals([bill, pay, charge, refund])).toEqual({ income: 2000, expense: -285, net: 1715 })
  })
  it('the left-to-pay progress counts the charge as a bill to pay, never the refund', () => {
    const p = billProgress([bill, charge, refund])
    expect([p.count, p.totalAmt, p.remainingAmt]).toEqual([2, 325, 325])
    expect(billProgress([bill, { ...charge, paid: true }]).remainingAmt).toBe(85)
  })
  it('the missed-bills banner lists an unpaid charge from an earlier month, never a refund', () => {
    const later = { y: 2027, m: 1, day: 10 }
    expect(missedBills([bill, charge, refund], later).map((i) => i.id)).toEqual([charge.id, bill.id])   // by day
    expect(missedBills([{ ...charge, paid: true }], later)).toEqual([])
  })
  it('the Month list: dated rows by date, an undated one under Anytime', () => {
    const s = triageSections([bill, charge, { ...charge, id: 'oneoff_2026-12_x9', dueDay: null }],
      { y: 2026, m: 12, today, isCurrent: true })
    expect(s.after.map((i) => i.id)).toEqual([charge.id, bill.id])
    expect(s.undated.map((i) => i.id)).toEqual(['oneoff_2026-12_x9'])
  })
  it('a refund not received yet is still to come, as expected money; received, it is done; a tick moves it', () => {
    const sections = (r) => triageSections([bill, r], { y: 2026, m: 12, today, isCurrent: true })
    const waiting = sections(refund)
    expect([waiting.after.map((i) => i.id), waiting.done]).toEqual([[refund.id, bill.id], []])
    expect(displayStatus(refund, 2026, 12, today)).toBe('expected')
    const got = sections({ ...refund, paid: true })
    expect([got.after.map((i) => i.id), got.done.map((i) => i.id)]).toEqual([[bill.id], [refund.id]])
    expect(displayStatus({ ...refund, paid: true }, 2026, 12, today)).toBe('received')
    expect(got.doneAmt).toBe(0)   // the done fold's total is bills paid, never a refund
  })
  it('a refund never needs you, even in a past month', () => {
    const past = triageSections([{ ...refund, month: 10, dueDay: 1 }], { y: 2026, m: 10, today, isCurrent: false })
    expect([past.needs, past.before.map((i) => i.name)]).toEqual([[], ['Returned boots']])
  })
  it('After bills takes the charge off and puts the refund back', () => {
    const balance = { id: 'chk_2026-12', templateKey: 'chk', name: 'Checking Balance', type: 'Balance', category: 'Balance', amount: 1000, year: 2026, month: 12 }
    const kindOf = () => 'checking'
    expect(afterBills([balance, bill, pay], { kindOf, rel: 0 }).value).toBe(2915)
    expect(afterBills([balance, bill, pay, charge, refund], { kindOf, rel: 0 }).value).toBe(2715)
  })
  it('Trends: spend by group counts the charge in its group, less the refund', () => {
    const t = categoryTotals([[bill, charge, refund]], (i) => i.type === 'Expense')
    expect(t.get('Bill')).toBe(285)
  })
  it('a bill\'s schedule never claims it, so schedule cleanup and month generation leave it be', () => {
    const t = { key: 'phone', name: 'Mobile Phone', type: 'Expense', frequency: 'monthly', dueDay: 11, active: true, amount: 85 }
    const plan = planMonth(t, 2026, 12, [bill, charge, refund])
    expect(plan.slots.map((s) => s.row?.id)).toEqual([bill.id])
    expect(plan.leftover || []).not.toContainEqual(charge)
    // Next month's stand-in rows come from the bills alone; a one-off is never carried forward.
    const next = nextMonthRows([charge, refund], [t], today, () => 85)
    expect(next.map((i) => i.id)).toEqual(['phone_2027-01'])
  })
  it('is never marked paid by itself', () => {
    expect(autoMarkable({ ...charge, autopay: true, dueDay: 1 }, today, new Set())).toBe(false)
    expect(autoMarkable(charge, today, new Set())).toBe(false)
  })
  it('back-fill, server check: a month whose rows are only no-bill one-offs is filled like an empty month', () => {
    const answer = (rows, fromCache = false) => ({ metadata: { fromCache }, docs: rows.map((r) => ({ data: () => r })) })
    expect(serverMonthUnopened(answer([charge, refund]))).toBe(true)
    expect(serverMonthUnopened(answer([]))).toBe(true)
    expect(serverMonthUnopened(answer([charge, bill]))).toBe(false)
    expect(serverMonthUnopened(answer([{ ...bill, id: 'phone_2026-12_x5', adhoc: true }]))).toBe(false)   // a one-off against a bill
    expect(serverMonthUnopened(answer([], true))).toBe(false)    // the phone's cache is never taken as the server's word
    expect(serverMonthUnopened({ docs: [] })).toBe(true)
  })
  it('back-fill, which months: a month holding only a one-off with no bill still counts as never opened', () => {
    const rows = [{ ...bill, year: 2026, month: 8, id: 'phone_2026-08' }, { ...charge, year: 2026, month: 10 }]
    expect(gapMonths(rows, today)).toEqual([{ y: 2026, m: 9 }, { y: 2026, m: 10 }, { y: 2026, m: 11 }])
    // A one-off against a bill (it has its bill's key) still counts, as before.
    expect(gapMonths([...rows, { ...bill, id: 'phone_2026-10_x5', year: 2026, month: 10, adhoc: true }], today))
      .toEqual([{ y: 2026, m: 11 }])
  })
})

describe('a one-off with no bill, in the Plan and Projections figures', () => {
  const months = [1, 2, 3, 4].map((m) => ({ y: 2026, m }))
  const templates = [
    { key: 'pay', name: 'PAY', type: 'Income', active: true, category: 'Income', frequency: 'monthly', amount: 0 },
    { key: 'rentx', name: 'RENTX', type: 'Expense', active: true, category: 'Bill', frequency: 'monthly', amount: 0 },
    { key: 'bal', name: 'BAL', type: 'Balance', active: true, category: 'Balance', frequency: 'monthly', amount: 0 },
  ]
  const ledger = months.flatMap(({ y, m }, k) => [
    { id: `pay_${y}-${m}`, templateKey: 'pay', year: y, month: m, type: 'Income', amount: 4000, paid: true },
    { id: `rentx_${y}-${m}`, templateKey: 'rentx', year: y, month: m, type: 'Expense', amount: -2500, paid: true },
    { id: `bal_${y}-${m}`, templateKey: 'bal', year: y, month: m, type: 'Balance', amount: 1000 + k * 100 },
  ])
  const one = { ...charge, id: oneOffId(2026, 2, '7'), year: 2026, month: 2, paid: true, amount: -600 }

  it('everyday spending: counted like any row in the full basis, left out with the irregular items in All−', () => {
    const base = burnRate(ledger, templates, { months })
    const all = burnRate([...ledger, one], templates, { months })
    const minus = burnRate([...ledger, one], templates, { months, excludeEpisodic: true })
    expect(all.bills).toBe(base.bills - 600)            // a real flow in the full basis
    expect(all.untracked).toBe(base.untracked - 600)    // tracked now, so not everyday spending
    expect(minus.episodicBills).toBe(-600)              // irregular: reported as such
    expect(minus.untracked).toBe(base.untracked)        // and left to everyday spending in All−
  })
  it('the per-bill baselines that Plan and Projections start from never see it', () => {
    const a = baselines(templates, ledger, months, months)
    const b = baselines(templates, [...ledger, one], months, months)
    expect(b).toEqual(a)
  })
})

describe('adding a one-off, handed to the database', () => {
  const data = planOneOff(form({ name: 'Gutter repair', amount: '150', paid: true }), at).data
  const id = oneOffId(2026, 12, '179639952897464')

  it('writes exactly the planned row under the sheet\'s id, and Undo deletes it', async () => {
    const store = fakeRowStore({ 'phone_2026-12': bill })
    const { write, action } = addOneOffWith(store, new Map(), id, data)
    await write
    expect(store.calls).toEqual([['set', id, data]])
    expect(store.rows.get(id)).toEqual(data)
    expect(action.label).toBe('Added: Gutter repair')
    await action.undo()
    expect([...store.rows.keys()]).toEqual(['phone_2026-12'])
  })
  it('a second submission of the same opening yields one document', async () => {
    const store = fakeRowStore()
    const byId = new Map()   // the snapshot has not caught up with the first write
    await addOneOffWith(store, byId, id, data).write
    await addOneOffWith(store, byId, id, data).write
    expect(store.rows.size).toBe(1)
    expect(store.rows.get(id)).toEqual(data)
  })
  it('an id already stored is refused before anything is written', () => {
    const store = fakeRowStore()
    expect(() => addOneOffWith(store, new Map([[id, { id, ...data }]]), id, data)).toThrow(/already stored/)
    expect(store.calls).toEqual([])
  })
  it('anything that is not a no-bill one-off is refused before anything is written', () => {
    const store = fakeRowStore()
    expect(() => addOneOffWith(store, new Map(), 'phone_2026-12', data)).toThrow(/not a one-off/)
    expect(() => addOneOffWith(store, new Map(), id, { ...data, templateKey: 'phone' })).toThrow(/not a one-off/)
    expect(() => addOneOffWith(store, new Map(), id, { ...data, adhoc: false })).toThrow(/not a one-off/)
    expect(store.calls).toEqual([])
  })
  it('a refused write stores nothing and its promise says so', async () => {
    const store = fakeRowStore()
    store.refuseNext()
    await expect(addOneOffWith(store, new Map(), id, data).write).rejects.toThrow(/refused/)
    expect(store.rows.size).toBe(0)
  })
})
