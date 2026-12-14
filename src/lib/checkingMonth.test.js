import { describe, it, expect } from 'vitest'
import { checkingMonth, lineOf, reconcile, zoneOf, readingOf, zoneFloor, EARLY_DAYS } from './checkingMonth'
import { addMonths } from './dates'

// A made-up household. Transfers are stored the owner's way: negative is money INTO savings.
const templates = [
  { key: 'chk', name: 'Cedar Checking Balance', type: 'Balance' },
  { key: 'joint', name: 'Joint Balance', type: 'Balance' },
  { key: 'sav', name: 'Larkspur Savings Balance', type: 'Balance', accountKind: 'savings' },
  { key: 'pay', name: 'Mill Pay', type: 'Income', category: 'Income' },
  { key: 'power', name: 'Power', type: 'Expense', category: 'Bill' },
  { key: 'water', name: 'Water', type: 'Expense', category: 'Bill' },
  { key: 'stream', name: 'Film Club', type: 'Expense', category: 'Subscription' },
  { key: 'loan', name: 'Juniper Loan', type: 'Expense', category: 'Bill', debtPayment: true },
  { key: 'card', name: 'Harbor Card', type: 'Expense', category: 'Credit Card' },
  { key: 'store', name: 'Quay Card', type: 'Expense', category: 'Credit Card', debtPayment: true },   // a card being paid down
  { key: 'save', name: 'To savings', type: 'Transfer', category: 'Transfer' },
  { key: 'bonus', name: 'Windfalls', type: 'Income', category: 'Income', frequency: 'manual' },
  { key: 'repairs', name: 'Repairs', type: 'Expense', category: 'Bill', episodic: true },
  { key: 'gym', name: 'Old Gym', type: 'Expense', category: 'Subscription', active: false },
]
const T = new Map(templates.map((t) => [t.key, t]))
let n = 0
const row = (key, y, m, amount, f = {}) => {
  const t = T.get(key)
  return { id: `${key}_${y}-${m}_${++n}`, templateKey: key, name: t.name, type: t.type, category: t.category || t.type, year: y, month: m, amount, paid: true, ...f }
}
const Y = 2031, M = 3                       // March: 31 days
const P = addMonths(Y, M, -1), N = addMonths(Y, M, 1)
const balances = (y, m, chk = 4000, joint = 1000, f = {}) => [row('chk', y, m, chk, f), row('joint', y, m, joint, f), row('sav', y, m, 15000, f)]
const finished = { y: Y, m: M + 2, day: 9 }  // March is over
const during = (day) => ({ y: Y, m: M, day })
const read = (instances, today = finished, y = Y, m = M) => checkingMonth({ instances, templates, today, y, m })
const steps = (d) => d.events.map((e) => [e.day, e.delta, e.kind])

describe('the line (ISC-50)', () => {
  const rows = [...balances(Y, M), row('pay', Y, M, 3000, { dueDay: 5 }), row('power', Y, M, -1200, { dueDay: 10 }), row('water', Y, M, -80, { dueDay: 10 })]
  it('starts at the checking balances on the 1st, savings left out', () => {
    const d = read(rows)
    expect(d).toMatchObject({ ok: true, start: 5000, accounts: 2, days: 31, rel: -1, today: 31 })
  })
  it('steps up on income and down on bills on their days, and ends at month end', () => {
    const d = read(rows)
    expect(steps(d)).toEqual([[5, 3000, 'income'], [10, -80, 'bill'], [10, -1200, 'bill']])
    const { points, groups, end, split } = lineOf(d)
    expect(end).toBe(6720)
    expect(split).toBe(31)
    expect(points[0]).toEqual({ u: 0, top: 5000, card: 0 })
    expect(points.at(-1)).toEqual({ u: 31, top: 6720, card: 0 })
    expect(groups.map((g) => [g.u, g.after, g.events.length])).toEqual([[4.5, 8000, 1], [9.5, 6720, 2]])
  })
  it('in the month in progress, what is through is before today and what is not is after it', () => {
    const now = [...balances(Y, M), row('pay', Y, M, 3000, { dueDay: 5 }), row('power', Y, M, -1200, { dueDay: 20, paid: false }), row('water', Y, M, -80, { dueDay: 25 })]
    const d = read(now, during(12))
    expect(d).toMatchObject({ rel: 0, today: 12 })
    // paid ahead of its date: it is through, so it is drawn no later than today
    expect(d.events.map((e) => [e.name, e.day, e.future])).toEqual([['Mill Pay', 5, false], ['Water', 12, false], ['Power', 20, true]])
    const { groups, split } = lineOf(d)
    expect(split).toBe(12)
    expect(groups.every((g) => (g.future ? g.u > split : g.u < split))).toBe(true)
  })
  it('keeps every step inside the chart on the last day of the month', () => {
    const d = read([...balances(Y, M), row('power', Y, M, -1200, { dueDay: 20, paid: false })], during(31))
    const { groups, split } = lineOf(d)
    expect(split).toBeLessThan(31)
    expect(groups[0].u).toBeGreaterThan(split)
    expect(groups[0].u).toBeLessThan(31)
  })
})

describe('no start to draw from (ISC-59)', () => {
  it('says a month with no checking balance has none', () => {
    expect(read([row('sav', Y, M, 15000), row('power', Y, M, -1200, { dueDay: 10 })])).toMatchObject({ ok: false, why: 'no-balance' })
  })
  it('says a month that has not begun has not begun', () => {
    expect(read(balances(Y, M), { y: Y, m: M - 1, day: 20 })).toMatchObject({ ok: false, why: 'not-begun' })
  })
  it('counts balances carried forward, not recorded', () => {
    expect(read(balances(Y, M, 4000, 1000, { estimated: true }), during(2)).carried).toBe(2)
  })
})

describe('card payments (ISC-52)', () => {
  const marked = (y, m, amount, f = {}) => row('stream', y, m, amount, { dueDay: 8, onCard: { key: 'card', name: 'Harbor Card' }, ...f })
  it('splits a payment into the bills it holds and everyday spending', () => {
    const d = read([...balances(Y, M), marked(P.y, P.m, -40), row('card', Y, M, -500, { dueDay: 14 })])
    expect(d.events[0]).toMatchObject({ kind: 'card', delta: -500, held: 40, everyday: 460 })
    expect(d).toMatchObject({ cardTotal: 500, cardEveryday: 460 })
    const { points, groups, end } = lineOf(d)
    expect(end).toBe(4960)                       // only the $40 of bills is a step on the line
    expect(points.at(-1).card).toBe(460)         // the rest is drawn under it
    expect(groups[0]).toMatchObject({ after: 4960, afterCard: 4500 })
  })
  it('a payment smaller than what the card holds is all bills', () => {
    const d = read([...balances(Y, M), marked(P.y, P.m, -40), row('card', Y, M, -30, { dueDay: 14 })])
    expect(d.events[0]).toMatchObject({ held: 30, everyday: 0 })
    expect(lineOf(d).end).toBe(4970)
  })
  it('a credit on the card last month comes off what the payment holds', () => {
    const d = read([...balances(Y, M), marked(P.y, P.m, -40), marked(P.y, P.m, 15, { isCredit: true }), row('card', Y, M, -500, { dueDay: 14 })])
    expect(d.events[0]).toMatchObject({ held: 25, everyday: 475 })
  })
  it('a bill marked as paid with a card is never a step on its own date', () => {
    const d = read([...balances(Y, M), marked(Y, M, -40), row('power', Y, M, -100, { dueDay: 10 })])
    expect(steps(d)).toEqual([[10, -100, 'bill']])
    expect(d.onCards).toBe(1)
  })
})

describe('savings (ISC-53)', () => {
  it('a transfer into savings steps down and one back out steps up', () => {
    const d = read([...balances(Y, M), row('save', Y, M, -430, { dueDay: 3 }), row('save', Y, M, 200, { dueDay: 20 })])
    expect(steps(d)).toEqual([[3, -430, 'savings'], [20, 200, 'savings']])
    expect(d.toSavings).toBe(430)
    expect(lineOf(d).end).toBe(4770)
  })
})

describe('debt payments due on the 1st (ISC-54)', () => {
  const own = row('loan', Y, M, -900, { dueDay: 1 })
  it('leaves this month\'s out and draws next month\'s before the month ends', () => {
    const d = read([...balances(Y, M), own, row('loan', N.y, N.m, -950, { dueDay: 1, paid: false })])
    expect(d.early).toEqual({ own: 900, count: 1, moved: 950, movedCount: 1, day: 31 - EARLY_DAYS, standIn: false, blank: 0 })
    expect(d.events).toHaveLength(1)
    expect(d.events[0]).toMatchObject({ day: 29, delta: -950, name: 'Juniper Loan', nextMonth: true, due: 1, future: false })
    expect(lineOf(d).end).toBe(4050)
  })
  it('uses this month\'s figure when next month has no rows yet', () => {
    const d = read([...balances(Y, M), own], during(10))
    expect(d.early).toMatchObject({ own: 900, moved: 900, standIn: true })
    expect(d.events[0]).toMatchObject({ day: 29, delta: -900, future: true, paid: false })
  })
  it('once next month\'s is ticked paid it is through, no later than today', () => {
    const d = read([...balances(Y, M), own, row('loan', N.y, N.m, -950, { dueDay: 1, paid: true })], during(27))
    expect(d.events[0]).toMatchObject({ day: 27, future: false, paid: true })
  })
  it('past its early day and not ticked, it is still to come', () => {
    const d = read([...balances(Y, M), own, row('loan', N.y, N.m, -950, { dueDay: 1, paid: false })], during(30))
    expect(d.events[0]).toMatchObject({ day: 31, future: true })
  })
  it('leaves a debt payment due any other day, and an unmarked bill due on the 1st, where they are', () => {
    const d = read([...balances(Y, M), row('loan', Y, M, -900, { dueDay: 15 }), row('power', Y, M, -100, { dueDay: 1 })])
    expect(steps(d)).toEqual([[1, -100, 'bill'], [15, -900, 'bill']])
    expect(d.early).toMatchObject({ count: 0, movedCount: 0 })
  })
})

describe('guesses (ISC-55)', () => {
  const history = (key, figures) => figures.map((a, k) => { const at = addMonths(Y, M, -(k + 1)); return row(key, at.y, at.m, a, { dueDay: 8 }) })
  const open = (key, f = {}) => row(key, Y, M, 0, { paid: false, dueDay: 8, ...f })
  it('draws a bill with no figure at the middle of its recorded figures and says so', () => {
    const d = read([...balances(Y, M), ...history('stream', [-14, -16, -15, -15, -90, -15]), open('stream', { dueDay: 20 })], during(12))
    expect(d.events[0]).toMatchObject({ delta: -15, guess: true, future: true, day: 20 })
    expect(d.notes).toEqual([{ name: 'Film Club', what: 'amount', figure: 15, of: 6 }])
    expect(d.noFigure).toBe(0)
  })
  it('draws income with no figure the same way, upward', () => {
    const d = read([...balances(Y, M), ...history('pay', [3000, 3100, 3200]), open('pay', { dueDay: 25 })], during(12))
    expect(d.events[0]).toMatchObject({ delta: 3100, guess: true, kind: 'income' })
  })
  it('does not guess from fewer than three figures: the row is left out and counted', () => {
    const d = read([...balances(Y, M), ...history('stream', [-14, -16]), open('stream')], during(12))
    expect(d.events).toEqual([])
    expect(d.noFigure).toBe(1)
  })
  it('never guesses a bill that comes when the owner says, or one switched off: their empty rows are no part of the line', () => {
    const d = read([...balances(Y, M), ...history('bonus', [4000, 4200, 9000]), open('bonus'), ...history('repairs', [-600, -700, -650]), open('repairs'),
      ...history('gym', [-30, -30, -30]), open('gym')], during(12))
    expect(d.events).toEqual([])
    expect(d.notes).toEqual([])
    expect(d.noFigure).toBe(0)
  })
  it('guesses nothing in a finished month', () => {
    const d = read([...balances(Y, M), ...history('stream', [-14, -16, -15]), open('stream')])
    expect(d.events).toEqual([])
    expect(d.notes).toEqual([])
  })
  it('draws an unpaid row with no date on the last day and one past its date just after today', () => {
    const d = read([...balances(Y, M), row('power', Y, M, -100, { paid: false }), row('water', Y, M, -80, { paid: false, dueDay: 4 })], during(12))
    expect(d.events.map((e) => [e.name, e.day, e.future])).toEqual([['Water', 13, true], ['Power', 31, true]])
    expect(d.notes).toEqual([{ name: 'Power', what: 'no-date' }, { name: 'Water', what: 'past-due', due: 4 }])
  })
  it('a row due today and not marked stays on today, still to come, with nothing to say about it', () => {
    const d = read([...balances(Y, M), row('water', Y, M, -80, { paid: false, dueDay: 12 })], during(12))
    expect(d.events[0]).toMatchObject({ day: 12, future: true })
    expect(d.notes).toEqual([])
    expect(lineOf(d).groups[0].u).toBeGreaterThan(lineOf(d).split)
  })
})

describe('the green zone (ISC-56)', () => {
  const figures = { remainder: 2500, committed: 500, cardPayments: 900, onCards: { value: 100, unpaid: { value: 0 } } }
  const envelopes = [{ id: 'a', pct: 50 }, { id: 'b', pct: 30 }]
  it('is the envelopes\' share of what a typical month leaves, cards\' everyday spending not a bill', () => {
    // left after bills and savings 2,000; the cards carry 800 of everyday spending; 80% of 2,800
    expect(zoneOf(figures, envelopes)).toEqual({ ok: true, zone: 2240, left: 2800, pct: 80, cardEveryday: 800 })
  })
  it('bills on a card with no payment are not in any card payment', () => {
    expect(zoneOf({ ...figures, onCards: { value: 100, unpaid: { value: 100 } } }, envelopes).cardEveryday).toBe(900)
  })
  it('never goes below nothing when bills and savings exceed income', () => {
    expect(zoneOf({ remainder: 200, committed: 500, cardPayments: 0, onCards: { value: 0 } }, envelopes)).toMatchObject({ zone: 0, left: 0 })
  })
  it('has no zone without a typical month', () => {
    expect(zoneOf(null, envelopes)).toEqual({ ok: false })
  })
})

describe('the reading (ISC-57)', () => {
  const month = (landing, f = {}) => [...balances(Y, M), row('pay', Y, M, 3000, { dueDay: 5 }), row('power', Y, M, -1000, { dueDay: 10 }),
    ...(landing == null ? [] : [row('chk', N.y, N.m, landing, f), row('joint', N.y, N.m, 0, f)])]
  // the line ends at 7,000; with a zone of 2,000 the floor is 5,000
  it('in the zone', () => {
    expect(readingOf(read(month(5600)), 2000)).toEqual({ verdict: 'ok', state: 'in-zone', landed: 5600, spent: 1400, zone: 2000 })
  })
  it('below the zone, by how much', () => {
    expect(readingOf(read(month(4700)), 2000)).toEqual({ verdict: 'act', state: 'below', landed: 4700, by: 300, spent: 2300, zone: 2000 })
  })
  it('above the line: money came in that is not on record', () => {
    expect(readingOf(read(month(7250)), 2000)).toEqual({ verdict: 'act', state: 'above', landed: 7250, by: 250 })
  })
  it('a carried balance is not a landing', () => {
    const d = read(month(5600, { estimated: true }))
    expect(d.landed).toBeNull()
    expect(readingOf(d, 2000)).toEqual({ verdict: null, state: 'open' })
  })
  it('with no zone it still says where checking landed', () => {
    expect(readingOf(read(month(5600)), null)).toEqual({ verdict: null, state: 'landed', landed: 5600, spent: 1400 })
  })
  const withCard = (paid) => [...balances(Y, M), row('card', Y, M, -paid, { dueDay: 6 }), row('card', Y, M, -900, { dueDay: 25, paid: false })]
  it('on pace while the card payments so far are inside the zone\'s depth today', () => {
    // day 15 of 31, zone 2,000: 967.74 allowed so far
    expect(readingOf(read(withCard(600), during(15)), 2000)).toEqual({ verdict: 'ok', state: 'on-pace', soFar: 600, allowed: 967.74, day: 15 })
  })
  it('ahead of pace once they pass it, counting only what is through', () => {
    expect(readingOf(read(withCard(1000), during(15)), 2000)).toMatchObject({ verdict: 'watch', state: 'ahead', soFar: 1000 })
  })
  it('in progress with no card payment through', () => {
    expect(readingOf(read(month(null), during(15)), 2000)).toEqual({ verdict: null, state: 'open' })
  })
})

describe('the line is the Month screen\'s arithmetic (ISC-51)', () => {
  // A small seeded generator: households with every kind of row in last month, this month and next.
  const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
  const household = (seed) => {
    const r = rng(seed), pick = (xs) => xs[Math.floor(r() * xs.length)], cents = (lo, hi) => Math.round((lo + r() * (hi - lo)) * 100) / 100
    const rows = []
    for (const at of [addMonths(Y, M, -4), addMonths(Y, M, -3), addMonths(Y, M, -2), P, { y: Y, m: M }, N]) {
      const here = at.y === Y && at.m === M
      const maybe = (p) => r() < p
      const f = () => ({ paid: maybe(0.6), ...(maybe(0.85) ? { dueDay: 1 + Math.floor(r() * 31) } : {}) })
      if (!(at.y === N.y && at.m === N.m) || maybe(0.6)) rows.push(row('chk', at.y, at.m, cents(-200, 9000), { estimated: maybe(0.1) }), row('sav', at.y, at.m, cents(0, 20000)))
      if (maybe(0.7)) rows.push(row('joint', at.y, at.m, cents(0, 3000)))
      for (let k = 0; k < 2; k++) if (maybe(0.9)) rows.push(row('pay', at.y, at.m, cents(500, 4000), f()))
      for (const key of ['power', 'water']) if (maybe(0.9)) rows.push(row(key, at.y, at.m, -cents(20, 600), f()))
      if (maybe(0.3)) rows.push(row('water', at.y, at.m, cents(5, 60), { ...f(), isCredit: true }))
      if (maybe(0.8)) rows.push(row('stream', at.y, at.m, here && maybe(0.4) ? 0 : -cents(5, 40), { ...f(), ...(here ? { paid: false } : { paid: true }), ...(maybe(0.5) ? { onCard: { key: 'card' } } : {}) }))
      if (maybe(0.8)) rows.push(row('loan', at.y, at.m, maybe(0.15) ? 0 : -cents(300, 2000), { ...f(), dueDay: pick([1, 1, 15]) }))
      for (let k = 0; k < 2; k++) if (maybe(k ? 0.3 : 0.8)) rows.push(row('card', at.y, at.m, -cents(10, 2500), f()))
      if (maybe(0.7)) rows.push(row('save', at.y, at.m, pick([-1, -1, 1]) * cents(50, 1000), f()))
      if (maybe(0.4)) rows.push(row('store', at.y, at.m, -cents(50, 900), { ...f(), dueDay: pick([1, 1, 12]) }))
    }
    return rows
  }
  const cents100 = (xs) => xs.reduce((s, x) => s + Math.round((x || 0) * 100), 0) / 100
  it('reads back as After bills to the cent, finished or in progress, over 400 households', () => {
    let drawn = 0
    for (let seed = 1; seed <= 400; seed++) {
      const rows = household(seed)
      for (const today of [finished, during(1), during(1 + (seed % 31))]) {
        const d = read(rows, today)
        if (!d.ok) continue
        drawn++
        expect(reconcile(d), `seed ${seed}, day ${today.day}`).toBe(d.afterBills)
        // What reconcile cannot see, worked out here from the rows themselves.
        // The card's bills of last month are held once across its payments, and each payment is all accounted for.
        const holds = Math.max(0, cents100(rows.filter((i) => i.onCard && i.year === P.y && i.month === P.m && i.amount).map((i) => (i.isCredit ? -1 : 1) * Math.abs(i.amount))))
        const cards = d.events.filter((e) => e.kind === 'card')
        const harbor = cents100(cards.filter((e) => e.name === 'Harbor Card').map((e) => -e.delta)), paidOut = cents100(cards.map((e) => -e.delta))
        expect(cents100(cards.map((e) => e.held)), `seed ${seed}: held`).toBe(Math.min(harbor, holds))
        expect(cards.every((e) => cents100([e.held, e.everyday]) === -e.delta)).toBe(true)
        expect(d.cardEveryday).toBe(cents100([paidOut, -Math.min(harbor, holds)]))
        // every card payment of this month with a figure is one card step, a card being paid down included, and none is moved
        expect(d.cardTotal, `seed ${seed}: card total`).toBe(cents100(rows.filter((i) => (i.templateKey === 'card' || i.templateKey === 'store') && i.year === Y && i.month === M && i.amount).map((i) => -i.amount)))
        expect(d.events.some((e) => e.nextMonth && e.name === 'Quay Card')).toBe(false)
        // Next month's debt payments due on the 1st, at their own figures; this month's only while next month has no rows.
        const loans = (y, m) => rows.filter((i) => i.templateKey === 'loan' && i.year === y && i.month === m && i.dueDay === 1 && i.amount)
        const nextHasRows = rows.some((i) => i.year === N.y && i.month === N.m)
        const ownLoans = loans(Y, M)
        expect(d.early.own, `seed ${seed}: own`).toBe(cents100(ownLoans.map((i) => -i.amount)))
        expect(d.early.moved, `seed ${seed}: moved`).toBe(cents100((nextHasRows ? loans(N.y, N.m) : ownLoans).map((i) => -i.amount)))
        expect(d.events.some((e) => e.guess && e.name === 'Juniper Loan' && e.due === 1)).toBe(false)
        const { points, split } = lineOf(d)
        expect(points.every((p, k) => k === 0 || p.u >= points[k - 1].u), `seed ${seed}: the line never runs backwards`).toBe(true)
        expect(points.every((p) => p.u >= 0 && p.u <= d.days)).toBe(true)
        expect(split).toBeLessThanOrEqual(d.days)
      }
    }
    expect(drawn).toBeGreaterThan(1000)
  })
})

describe('review round 1', () => {
  it('a debt paid off this month draws no payment for next month once next month has rows (ISC-54)', () => {
    const rows = [...balances(Y, M), row('loan', Y, M, -900, { dueDay: 1 }), ...balances(N.y, N.m, 3700, 1000), row('pay', N.y, N.m, 3000, { dueDay: 5 })]
    const d = read(rows)
    expect(d.early).toMatchObject({ own: 900, count: 1, moved: 0, movedCount: 0, standIn: false })
    expect(d.events).toEqual([])
    expect(lineOf(d).end).toBe(5000)
    expect(readingOf(d, 1000)).toMatchObject({ state: 'in-zone' })
  })
  it('next month\'s row with no figure yet is not drawn at this month\'s (ISC-54)', () => {
    const rows = [...balances(Y, M), row('loan', Y, M, -900, { dueDay: 1 }), row('loan', N.y, N.m, 0, { dueDay: 1, paid: false }), row('pay', N.y, N.m, 3000, { dueDay: 5 })]
    expect(read(rows).early).toMatchObject({ moved: 0, movedCount: 0, standIn: false })
  })
  it('two payments to one card hold its bills once between them, the earlier first (ISC-52)', () => {
    const rows = [...balances(Y, M), row('power', P.y, P.m, -600, { dueDay: 9, onCard: { key: 'card' } }),
      row('card', Y, M, -500, { dueDay: 20 }), row('card', Y, M, -500, { dueDay: 6 }), ...balances(N.y, N.m, 2700, 1000)]
    const d = read(rows)
    expect(d.events.map((e) => [e.day, e.held, e.everyday])).toEqual([[6, 500, 0], [20, 100, 400]])
    expect(d).toMatchObject({ cardTotal: 1000, cardEveryday: 400 })
    expect(lineOf(d).end).toBe(4400)
    expect(readingOf(d, 500)).toMatchObject({ state: 'below' })
  })
  it('a debt payment due on the 1st with no figure is never guessed: it reads back as After bills (ISC-51, ISC-55)', () => {
    const past = [1, 2, 3].map((k) => { const a = addMonths(Y, M, -k); return row('loan', a.y, a.m, -900, { dueDay: 1 }) })
    const rows = [...past, ...balances(Y, M), row('loan', Y, M, 0, { dueDay: 1, paid: false }), row('pay', Y, M, 3000, { dueDay: 5 })]
    const d = read(rows, during(1))
    expect(d.early).toMatchObject({ own: 0, count: 0, moved: 0 })
    expect(d.notes).toEqual([])
    expect(reconcile(d)).toBe(d.afterBills)
  })
  it('a refund on a card is not counted as a bill on a card', () => {
    const rows = [...balances(Y, M), row('power', Y, M, -60, { dueDay: 9, onCard: { key: 'card' } }), row('water', Y, M, 20, { dueDay: 9, onCard: { key: 'card' }, isCredit: true })]
    expect(read(rows).onCards).toBe(1)
  })
  it('next month\'s debt payment in a finished month says whether its own row was ticked', () => {
    const rows = [...balances(Y, M), row('loan', N.y, N.m, -950, { dueDay: 1, paid: false })]
    expect(read(rows).events[0]).toMatchObject({ nextMonth: true, paid: true, ticked: false, future: false })
    const ticked = [...balances(Y, M), row('loan', N.y, N.m, -950, { dueDay: 1 })]
    expect(read(ticked).events[0]).toMatchObject({ ticked: true })
  })
})

describe('the zone opens evenly (ISC-56)', () => {
  it('is nothing at the start of the 1st, half its depth at mid-month and all of it at month end', () => {
    expect(zoneFloor({ u: 0, top: 5000 }, 1200, 30)).toBe(5000)
    expect(zoneFloor({ u: 15, top: 5000 }, 1200, 30)).toBe(4400)
    expect(zoneFloor({ u: 30, top: 6100 }, 1200, 30)).toBe(4900)
  })
})

describe('review round 2', () => {
  it('a card being paid down and due on the 1st is a card payment once, in its own month (ISC-52, ISC-54)', () => {
    const rows = [...balances(Y, M), row('store', Y, M, -400, { dueDay: 1 }), ...balances(N.y, N.m, 3600, 1000), row('store', N.y, N.m, -400, { dueDay: 1 })]
    const d = read(rows)
    expect(d.events.map((e) => [e.day, e.delta, e.kind, e.everyday])).toEqual([[1, -400, 'card', 400]])
    expect(d.early).toMatchObject({ own: 0, count: 0, moved: 0, movedCount: 0 })
    expect(lineOf(d).end).toBe(5000)
  })
  it('next month\'s debt payment with no figure yet is counted, so the card can say it is not drawn', () => {
    const rows = [...balances(Y, M), row('loan', Y, M, -900, { dueDay: 1 }), row('loan', N.y, N.m, 0, { dueDay: 1, paid: false })]
    expect(read(rows).early).toMatchObject({ moved: 0, movedCount: 0, blank: 1 })
    expect(read([...balances(Y, M), row('loan', N.y, N.m, -950, { dueDay: 1 })]).early.blank).toBe(0)
  })
})
