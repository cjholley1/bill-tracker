import { describe, it, expect } from 'vitest'
import {
  INTO_SAVINGS, towardSavings, directionOf, storedTransfer, isMarkedContribution, contributionKeys,
  hasContribution, transferKeys, carriedIntoSavings, isSavingsDue, asBill, asBills, nextMonthBills, toSavingsIn,
  savingsCarry,
} from './savings'
import { committedFrom, burnRate, buildHistory } from './projections'
import { billProgress, missedBills, nextMonthRows } from './calc'
import { displayStatus } from './status'
import { autoMarkable, autopayDue, oneOffRow } from './writeGuards'
import { triageSections, sectionOf } from './triage'
import { afterBills } from './afterBills'

// A made-up household. Money into savings is stored as a NEGATIVE transfer and
// money coming back out as a positive one.
const IN = (n) => -n, OUT = (n) => n
const line = { key: 'old-line', name: 'Old Line', type: 'Transfer', category: 'Transfer', active: true, amount: 0, frequency: 'monthly' }
const monthly = { key: 'monthly-save', name: 'Monthly Save', type: 'Transfer', category: 'Transfer', active: true, amount: IN(500), frequency: 'monthly', dueDay: 10, savingsContribution: true }
const bill = { key: 'power', name: 'Power', type: 'Expense', category: 'Bill', active: true, amount: -90, frequency: 'monthly' }
const row = (t, y, m, amount, extra = {}) => ({
  id: `${t.key}_${y}-${String(m).padStart(2, '0')}`, templateKey: t.key, year: y, month: m, name: t.name,
  category: t.category, type: t.type, amount, paid: false, dueDay: t.dueDay ?? null, autopay: !!t.autopay, ...extra,
})
const today = { y: 2030, m: 6, day: 12 }
const keys = contributionKeys([line, monthly, bill])
const none = contributionKeys([line, bill])

describe('direction', () => {
  it('reads a negative transfer as money into savings and a positive one as money back out', () => {
    expect(INTO_SAVINGS).toBe(-1)
    expect(towardSavings(-500)).toBe(500)
    expect(towardSavings(500)).toBe(-500)
    expect(directionOf(-500)).toBe('to')
    expect(directionOf(500)).toBe('from')
    expect(directionOf(0)).toBeNull()
    expect(directionOf(undefined)).toBeNull()
  })

  it('stores a size and a direction said in words with the sign of the convention', () => {
    expect(storedTransfer('to', 500)).toBe(-500)
    expect(storedTransfer('from', 500)).toBe(500)
    expect(storedTransfer('to', -500)).toBe(-500)       // a stray minus in the size does not flip it
    expect(storedTransfer('from', -40)).toBe(40)
    expect(Object.is(storedTransfer('to', 0), 0)).toBe(true)
    expect(Object.is(storedTransfer('from', ''), 0)).toBe(true)
    for (const d of ['to', 'from']) expect(directionOf(storedTransfer(d, 75))).toBe(d)
  })
})

describe('the contribution is the transfer you mark', () => {
  it('only a Transfer with the mark is the contribution; a dormant one keeps its key', () => {
    expect(isMarkedContribution(monthly)).toBe(true)
    expect(isMarkedContribution(line)).toBe(false)
    expect(isMarkedContribution({ ...monthly, type: 'Expense' })).toBe(false)
    expect([...keys]).toEqual(['monthly-save'])
    expect(contributionKeys([{ ...monthly, active: false }])).toEqual(new Set(['monthly-save']))
    expect(hasContribution([line, monthly])).toBe(true)
    expect(hasContribution([line, { ...monthly, active: false }])).toBe(false)
    expect(hasContribution(undefined)).toBe(false)
    expect(transferKeys([line, monthly, bill])).toEqual(new Set(['old-line', 'monthly-save']))
  })

  it('with nothing marked Committed is missing (the dash and the prompt), whatever transfers exist', () => {
    const c = committedFrom([line, bill])
    expect(c.value).toBeNull()
    expect(c.rows).toEqual([])
    expect(c.reason).toMatch(/No transfer marked/)
    expect(committedFrom([line, { ...monthly, active: false }]).value).toBeNull()
  })

  it('a marked $500 contribution stored -500 commits $500 on every basis; an unmarked line is ignored', () => {
    const tpls = [line, monthly, bill]
    const rows = []
    for (let m = 1; m <= 12; m++) {
      rows.push(row(line, 2029, m, IN(400), { paid: true }), row(monthly, 2029, m, IN(500), { paid: true }))
    }
    const c = committedFrom(tpls)
    expect(c.value).toBe(500)
    expect(c.rows).toEqual([{ name: 'Monthly Save', value: 500, how: 'stated on the biller' }])
    for (const basis of ['all', 'all-', '12m', '6m', '3m']) {
      const h = buildHistory({ templates: tpls, instances: rows, today: { y: 2030, m: 1, day: 5 }, basis })
      expect(h.ok, basis).toBe(true)
      expect(h.rates.committed, basis).toBe(500)
    }
  })

  it('a planned withdrawal commits a minus; a typed current value or nothing at all are taken as said', () => {
    expect(committedFrom([{ ...monthly, amount: OUT(200) }]).value).toBe(-200)
    expect(committedFrom([{ ...monthly, frequency: 'biweekly', amount: IN(240) }]).value).toBe(520)
    expect(committedFrom([{ ...monthly, amount: 0, currentOverride: 350 }]).value).toBe(350)
    const empty = committedFrom([{ ...monthly, amount: 0 }])
    expect(empty.value).toBe(0)
    expect(empty.rows[0].how).toMatch(/no usual amount/)
  })
})

describe('the savings estimate follows every ticked transfer in its direction', () => {
  const both = transferKeys([line, monthly])

  it('a ticked withdrawal lowers it; unticked rows and other bills do not move it', () => {
    const rows = [
      row(line, 2030, 5, OUT(1200), { paid: true }),
      row(monthly, 2030, 5, IN(500), { paid: true }),
      row(monthly, 2030, 5, IN(250)),                     // not ticked
      row(bill, 2030, 5, -90, { paid: true }),
    ]
    expect(carriedIntoSavings(rows, both, 2030, 5)).toBe(-700)
    expect(carriedIntoSavings(rows, both, 2030, 4)).toBe(0)
    expect(carriedIntoSavings(null, both, 2030, 5)).toBe(0)
  })

  it('a ledger that only ever moved money in carries exactly what it always did', () => {
    const rows = [row(line, 2030, 5, IN(400), { paid: true }), row(monthly, 2030, 5, IN(500), { paid: true })]
    const bySize = rows.reduce((s, i) => s + Math.abs(i.amount), 0)   // the rule before direction
    expect(carriedIntoSavings(rows, both, 2030, 5)).toBe(bySize)
  })

  it('reads the transfers that fed a newly opened savings account in their direction', () => {
    // Savings first shows in month 4 (1,000) and grows to 5,000. Month 3 sends
    // the opening 1,000; months 4..6 send 1,000 each; month 7 takes 2,500 out.
    const tpls = [
      { key: 'pay', name: 'PAY', type: 'Income', active: true, category: 'Income', frequency: 'monthly', amount: 4000 },
      { key: 'chk', name: 'CHK', type: 'Balance', active: true, category: 'Balance', frequency: 'monthly', amount: 0, accountKind: 'checking' },
      { key: 'sav', name: 'SAV', type: 'Balance', active: true, category: 'Balance', frequency: 'monthly', amount: 0, accountKind: 'savings' },
      { ...line, key: 'save' },
    ]
    const ms = [1, 2, 3, 4, 5, 6, 7, 8].map((m) => ({ y: 2030, m }))
    const rows = []
    for (const { y, m } of ms) {
      rows.push({ id: `pay${m}`, templateKey: 'pay', year: y, month: m, type: 'Income', amount: 4000, paid: true })
      rows.push({ id: `chk${m}`, templateKey: 'chk', year: y, month: m, type: 'Balance', amount: 10000 })
      if (m >= 4) rows.push({ id: `sav${m}`, templateKey: 'sav', year: y, month: m, type: 'Balance', amount: 1000 * (m - 3) })
      const sent = m === 3 || (m >= 4 && m <= 6) ? IN(1000) : m === 7 ? OUT(2500) : 0
      if (sent) rows.push({ id: `save${m}`, templateKey: 'save', year: y, month: m, type: 'Transfer', amount: sent, paid: true })
    }
    // 1,000 opening + (3,000 in − 2,500 out); by size it was 1,000 + 4,000
    expect(burnRate(rows, tpls, { months: ms, excludeEpisodic: false }).movedToNewAccounts).toBe(1500)
  })
})

describe('a payment into savings on the marked bill behaves like a bill', () => {
  const at3 = (extra) => row(monthly, today.y, today.m, IN(500), { dueDay: 3, ...extra })
  const at = (day, extra) => row(monthly, today.y, today.m, IN(500), { dueDay: day, ...extra })
  const status = (i) => displayStatus(asBill(i, keys), today.y, today.m, today)

  it('is upcoming, due soon, overdue, paid or waiting to be confirmed like any bill', () => {
    expect(status(at(20))).toBe('upcoming')
    expect(status(at(14))).toBe('due-soon')
    expect(status(at(3))).toBe('overdue')
    expect(status(at(3, { paid: true }))).toBe('paid')
    expect(status(at(3, { autopay: true }))).toBe('autopay-late')
  })

  it('money back out, a $0 row, a credit and every unmarked transfer are no bill at all', () => {
    const out = row(monthly, today.y, today.m, OUT(700), { dueDay: 3 })
    const zero = row(monthly, today.y, today.m, 0, { dueDay: 3 })
    const credit = at(3, { isCredit: true })
    const other = row(line, today.y, today.m, IN(400), { dueDay: 3 })
    for (const i of [out, zero, credit, other]) {
      expect(isSavingsDue(i, keys)).toBe(false)
      expect(asBill(i, keys)).toBe(i)
      expect(status(i)).toBe(displayStatus(i, today.y, today.m, today))
    }
    expect(billProgress(asBills([out, zero, credit, other], keys)).count).toBe(0)
  })

  it('counts in bills paid and left to pay', () => {
    const list = [row(bill, today.y, today.m, -90, { paid: true }), at(20)]
    expect(billProgress(list)).toMatchObject({ count: 1, paidCount: 1, remainingAmt: 0 })
    expect(billProgress(asBills(list, keys))).toMatchObject({ count: 2, paidCount: 1, totalAmt: 590, remainingAmt: 500 })
  })

  it('sits in the Month list where a bill would: Needs you, Still to come or Done', () => {
    const at = { y: today.y, m: today.m, today, isCurrent: true, contributionKeys: keys }
    const s = triageSections([at3(), at3({ id: 'late', dueDay: 13 }), at3({ id: 'later', dueDay: 25 }),
      at3({ id: 'done', paid: true }), row(monthly, today.y, today.m, OUT(700), { id: 'back', dueDay: 3 })], at)
    expect(s.needs.map((i) => i.id)).toEqual([at3().id, 'late'])    // overdue, due within 3 days
    expect(s.after.map((i) => i.id)).toEqual(['later'])
    expect(s.done.map((i) => i.id)).toEqual(['done'])
    expect(s.doneAmt).toBe(500)
    expect(s.before.map((i) => i.id)).toEqual(['back'])          // money back is no bill: it is never overdue
    expect(s.needs[0].type).toBe('Transfer')                     // the stored row, so a tap writes to it
    expect(sectionOf(at3(), today.y, today.m, today, keys)).toBe('needs')
    // with nothing marked the list is placed exactly as before
    const raw = [at3(), at3({ id: 'done', paid: true })]
    expect(triageSections(raw, { ...at, contributionKeys: none })).toEqual(triageSections(raw, { ...at, contributionKeys: undefined }))
  })

  it('joins the missed-bills banner when an earlier month was not ticked, never as a withdrawal', () => {
    expect(missedBills(asBills([row(monthly, 2030, 4, IN(500))], keys), today)).toHaveLength(1)
    expect(missedBills(asBills([row(monthly, 2030, 4, OUT(500))], keys), today)).toHaveLength(0)
    expect(missedBills(asBills([row(line, 2030, 4, IN(500))], keys), today)).toHaveLength(0)
  })

  it('is ticked by the autopay sweep once its day has passed, and only then', () => {
    const t = (i) => autoMarkable(asBill(i, keys), today, new Set())
    expect(t(at(3, { autopay: true }))).toBe(true)
    expect(t(at(20, { autopay: true }))).toBe(false)
    expect(t(at(3))).toBe(false)                                                        // not on autopay
    expect(t(row(monthly, today.y, today.m, OUT(500), { dueDay: 3, autopay: true }))).toBe(false)
    expect(t(row(line, today.y, today.m, IN(500), { dueDay: 3, autopay: true }))).toBe(false)
    expect(t(row(monthly, 2030, 5, IN(500), { dueDay: 28, autopay: true }))).toBe(true)  // last month's
  })

  it("counts next month's first contribution in the last days of this one", () => {
    const endOfMonth = { y: 2030, m: 6, day: 29 }
    const early = { ...monthly, dueDay: 1 }
    const amountOf = (t) => t.amount
    const ahead = nextMonthBills([], [early, line], endOfMonth, amountOf, keys)
    expect(ahead).toHaveLength(1)
    expect(ahead[0]).toMatchObject({ templateKey: early.key, type: 'Expense', amount: -500, dueDay: 1 })
    expect(displayStatus(ahead[0], 2030, 7, endOfMonth)).toBe('due-soon')
    const written = row(early, 2030, 7, IN(500), { dueDay: 1 })
    expect(nextMonthBills([written], [early], endOfMonth, amountOf, keys)[0]).toMatchObject({ type: 'Expense', amount: -500 })
    expect(nextMonthBills([], [{ ...early, amount: OUT(500) }], endOfMonth, amountOf, keys)).toHaveLength(0)
  })
})

describe('with nothing marked the bill rules are exactly the old ones', () => {
  it('every row, ahead rows included, comes back as it went in', () => {
    const list = [row(line, today.y, today.m, IN(400), { dueDay: 3, autopay: true }), row(bill, today.y, today.m, -90, { dueDay: 3 })]
    expect(asBills(list, none)).toEqual(list)
    asBills(list, none).forEach((i, k) => expect(i).toBe(list[k]))
    const endOfMonth = { y: 2030, m: 6, day: 29 }
    const tpls = [{ ...line, dueDay: 1, amount: IN(400) }, { ...bill, dueDay: 1 }]
    expect(nextMonthBills([], tpls, endOfMonth, (t) => t.amount, none)).toEqual(nextMonthRows([], tpls, endOfMonth, (t) => t.amount))
  })
})

describe('what the contribution moves in a month', () => {
  it('counts the marked rows, ticked or not, nets money taken back out, and leaves credits and other transfers alone', () => {
    const list = [
      row(monthly, 2030, 6, IN(500)),
      row(monthly, 2030, 6, OUT(120), { id: 'x1' }),
      row(monthly, 2030, 6, 75, { id: 'x2', isCredit: true }),
      row(line, 2030, 6, IN(1000)),
      row(bill, 2030, 6, -90),
    ]
    expect(toSavingsIn(list, keys)).toBe(380)
    expect(toSavingsIn(list, none)).toBe(0)
  })
})

describe('the wiring the app uses', () => {
  it('the savings estimate carries every ticked transfer, marked or not', () => {
    const rows = [row(line, 2030, 5, OUT(1200), { paid: true }), row(monthly, 2030, 5, IN(500), { paid: true })]
    expect(savingsCarry(rows, [line, monthly, bill])(2030, 5)).toBe(-700)
    expect(savingsCarry(rows, [line, bill])(2030, 5)).toBe(-1200)    // nothing marked: the old line still carries
  })

  it('the autopay sweep ticks a marked payment into savings after its day, and no other transfer', () => {
    const due = row(monthly, today.y, today.m, IN(500), { dueDay: 3, autopay: true })
    const out = row(monthly, today.y, today.m, OUT(500), { dueDay: 3, autopay: true, id: 'out' })
    const other = row(line, today.y, today.m, IN(400), { dueDay: 3, autopay: true })
    const power = row(bill, today.y, today.m, -90, { dueDay: 3, autopay: true })
    expect(autopayDue([due, out, other, power], [line, monthly, bill], keys, today).map((i) => i.id))
      .toEqual([due.id, power.id])
    // the row it returns is the stored one, so the tick writes to the transfer as it is
    expect(autopayDue([due], [line, monthly, bill], keys, today)[0]).toBe(due)
    expect(autopayDue([due], [line, { ...monthly, active: false }, bill], keys, today)).toHaveLength(0)  // dormant
  })
})

describe('an extra transfer the owner records', () => {
  const entry = (amount, paid) => oneOffRow(monthly, today.y, today.m, { amount, dueDay: null, notes: '', isCredit: false, paid })

  it('is stored as paid when the form says so, and as still to do when it does not', () => {
    expect(entry(IN(75), true)).toMatchObject({ type: 'Transfer', amount: -75, paid: true, adhoc: true, isCredit: false })
    expect(entry(OUT(40), true)).toMatchObject({ amount: 40, paid: true })
    expect(entry(IN(75), false)).toMatchObject({ paid: false })
    // any other extra entry starts unpaid, as before
    expect(oneOffRow(bill, 2030, 6, { amount: 20, dueDay: 5, notes: '', isCredit: false })).toMatchObject({ paid: false, amount: -20 })
  })

  it('once paid, it is never overdue, missed or left to pay', () => {
    const done = { ...entry(IN(75), true), id: 'x1', dueDay: 3 }
    const lastMonth = { ...done, id: 'x2', month: 5, dueDay: null }
    expect(displayStatus(asBill(done, keys), today.y, today.m, today)).toBe('paid')
    expect(missedBills(asBills([lastMonth], keys), today)).toHaveLength(0)
    expect(billProgress(asBills([done], keys))).toMatchObject({ remainingAmt: 0 })
  })

  it('still to do, it behaves as the contribution does', () => {
    const todo = { ...entry(IN(75), false), id: 'x3', dueDay: 3 }
    const lastMonth = { ...todo, id: 'x4', month: 5, dueDay: null }
    expect(displayStatus(asBill(todo, keys), today.y, today.m, today)).toBe('overdue')
    expect(missedBills(asBills([lastMonth], keys), today)).toHaveLength(1)
    expect(billProgress(asBills([todo], keys))).toMatchObject({ remainingAmt: 75 })
  })
})

describe('After bills on the Month summary reads transfers by the same rule', () => {
  const chk = { id: 'chk', templateKey: 'chk', type: 'Balance', year: 2030, month: 6, amount: 4000 }
  const rows = [chk, row(bill, 2030, 6, -90),
    row(monthly, 2030, 6, IN(500)), row(line, 2030, 6, OUT(1200), { id: 'back' }),
    row(line, 2030, 6, IN(100), { id: 'in', paid: true })]
  const ab = afterBills(rows, { kindOf: () => 'checking', rel: 0 })

  it('takes off what goes into savings and adds what comes back, each read by towardSavings', () => {
    const t = rows.filter((i) => i.type === 'Transfer').map((i) => towardSavings(i.amount))
    expect(ab.intoSavings).toBe(t.filter((v) => v > 0).reduce((a, b) => a + b, 0))   // 600
    expect(ab.fromSavings).toBe(-t.filter((v) => v < 0).reduce((a, b) => a + b, 0))  // 1200
    expect(ab.toCome).toBe(1200)                       // money back not ticked as in yet
    // the marked contribution is counted once: as money into savings, not also as a bill
    expect(ab.net).toBe(-90)
    expect(ab.value).toBe(4000 - 90 - 600 + 1200)
  })
})
