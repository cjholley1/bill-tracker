// A card going dormant does not rewrite the past, and closing it loses no
// charge. A card is paid in arrears: its payment in a month pays for what was
// charged the month before. So a bill marked as paid with it stays on the card
// through the month before the card's last payment, and counts as paid from the
// bank from the month of that last payment on. Only a payment counts: a refund
// or a row with no amount does not move it. A card deleted outright, or no longer
// a card, still sends every month back to the bank. Every expected figure was
// worked out by hand first (comments). Synthetic data.
import { describe, it, expect } from 'vitest'
import { paidWithOf, withCards, lastCardMonths, dormantText, dormantCardText, lapseText } from './paidWith.js'
import { monthTotals, missedBills, forMonth } from './calc.js'
import { displayStatus } from './status.js'

const visa = { key: 'visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true }
const tune = { key: 'tune', name: 'Tunewave Music', category: 'Subscription', type: 'Expense', active: true }
const pay = { key: 'pay', name: 'Paycheck', category: 'Income', type: 'Income', active: true }
const row = (t, y, m, amount, extra = {}) => ({ id: `${t.key}_${y}-${m}`, templateKey: t.key, name: t.name,
  category: t.category, type: t.type, year: y, month: m, amount, dueDay: 14, paid: true, ...extra })
const MONTHS = [[2026, 9], [2026, 10], [2026, 11], [2026, 12], [2027, 1]]
// The card's payments are Sep, Oct and Nov (300 each); going dormant in December
// took its December and January rows away. Tunewave 10.99 every month.
const ledger = (cardMonths = 3) => [
  ...MONTHS.map(([y, m]) => row(pay, y, m, 3000)),
  ...MONTHS.map(([y, m]) => row(tune, y, m, -10.99, { paid: y === 2026 && m < 12 })),
  ...MONTHS.slice(0, cardMonths).map(([y, m]) => row(visa, y, m, -300)),
]
const unmarked = [pay, visa, tune]
const live = [pay, visa, { ...tune, paidWith: { card: 'visa' } }]
const dormant = [pay, { ...visa, active: false }, { ...tune, paidWith: { card: 'visa' } }]
const onCardMonths = (rows) => rows.filter((i) => i.templateKey === 'tune' && i.onCard).map((i) => `${i.year}-${i.month}`)
const out = (rows, y, m) => monthTotals(forMonth(rows, y, m)).expense
const today = { y: 2026, m: 12, day: 20 }

describe('the changeover, by hand', () => {
  // Last payment: November. The bill is on the card through October (its charge
  // is in November's payment) and from the bank from November on.
  //   Oct (month before):  Out = card 300               = −300
  //   Nov (last month):    Out = card 300 + Tunewave 10.99 = −310.99
  //   Dec (month after):   Out = Tunewave 10.99         = −10.99
  // Every month's Tunewave is counted once: Sep's and Oct's in the Oct and Nov
  // payments, Nov's, Dec's and Jan's from the bank. None is in no total.
  it('on the card through the month before the last payment', () => {
    expect(onCardMonths(withCards(ledger(), dormant))).toEqual(['2026-9', '2026-10'])
    expect(onCardMonths(withCards(ledger(), live))).toEqual(['2026-9', '2026-10', '2026-11', '2026-12', '2027-1'])
  })
  it('Out of the month before, the last month and the month after', () => {
    const rows = withCards(ledger(), dormant)
    expect(out(rows, 2026, 10)).toBe(-300)
    expect(out(rows, 2026, 11)).toBe(-310.99)
    expect(out(rows, 2026, 12)).toBe(-10.99)
    expect(out(rows, 2027, 1)).toBe(-10.99)
  })
  it('a later final payment the owner records moves both on by a month', () => {
    // A December payment of 280 (kept with the owner's figure): on the card
    // through November; from the bank from December.
    const rows = withCards([...ledger(), row(visa, 2026, 12, -280, { userOverride: true })], dormant)
    expect(onCardMonths(rows)).toEqual(['2026-9', '2026-10', '2026-11'])
    expect(out(rows, 2026, 11)).toBe(-300)
    expect(out(rows, 2026, 12)).toBe(-290.99)
    // A one-off final payment counts the same.
    const payoff = withCards([...ledger(), row(visa, 2026, 12, -40, { id: 'visa_2026-12_x1', adhoc: true })], dormant)
    expect(onCardMonths(payoff)).toEqual(['2026-9', '2026-10', '2026-11'])
  })
  it('a refund or a row with no amount is not a payment: it moves nothing', () => {
    for (const extra of [row(visa, 2027, 1, 20, { id: 'visa-refund', isCredit: true }), row(visa, 2027, 1, 0), row(visa, 2027, 1, null)]) {
      const rows = withCards([...ledger(), extra], dormant)
      expect(onCardMonths(rows)).toEqual(['2026-9', '2026-10'])
      expect(out(rows, 2026, 11)).toBe(-310.99)
    }
  })
  it('each month on the card has the card\'s payment in the month after it', () => {
    const rows = withCards(ledger(), dormant)
    for (const k of onCardMonths(rows)) {
      const [y, m] = k.split('-').map(Number)
      expect(rows.some((i) => i.templateKey === 'visa' && i.amount && i.year * 12 + i.month === y * 12 + m + 1)).toBe(true)
    }
  })
  it('unmarking still gives back the very rows, and every figure', () => {
    const plain = ledger()
    expect(withCards(plain, unmarked)).toBe(plain)
    const reread = withCards(withCards(plain, dormant), unmarked)
    expect(reread.some((i) => 'onCard' in i)).toBe(false)
    expect(reread).toEqual(plain)
  })
})

describe('the mark against a dormant card', () => {
  it('a since after the last covered month leaves nothing on the card', () => {
    const late = [pay, { ...visa, active: false }, { ...tune, paidWith: { card: 'visa', since: { year: 2026, month: 11 } } }]
    expect(onCardMonths(withCards(ledger(), late))).toEqual([])
    expect(paidWithOf(late[2], new Map(late.map((t) => [t.key, t])), lastCardMonths(ledger(), ['visa'])))
      .toMatchObject({ state: 'lapsed', why: 'dormant' })
    const mid = [pay, { ...visa, active: false }, { ...tune, paidWith: { card: 'visa', since: { year: 2026, month: 10 } } }]
    expect(onCardMonths(withCards(ledger(), mid))).toEqual(['2026-10'])
  })
  it('a dormant card with no payment at all: the bank, and the sheet says why', () => {
    expect(onCardMonths(withCards(ledger(0), dormant))).toEqual([])
    const s = paidWithOf(dormant[2], new Map(dormant.map((t) => [t.key, t])), lastCardMonths(ledger(0), ['visa']))
    expect(s).toMatchObject({ state: 'lapsed', why: 'dormant' })
    expect(lapseText(s)).toBe('It was marked as paid with Skyline Visa, but that card is dormant and has no payment in your bills for a month the mark covers, so it counts as paid from the bank.')
    expect(dormantCardText(undefined)).toBe('While this card is dormant they count as paid from the bank: it has no payment in your bills.')
  })
  it('without rows to look at (the forecast, the bills list) a dormant card is the bank from here on', () => {
    const byKey = new Map(dormant.map((t) => [t.key, t]))
    expect(paidWithOf(dormant[2], byKey)).toMatchObject({ state: 'lapsed', why: 'dormant' })
    const s = paidWithOf(dormant[2], byKey, lastCardMonths(ledger(), ['visa']))
    expect(s).toMatchObject({ state: 'card', until: { year: 2026, month: 10 }, since: null })
    expect(dormantText(s)).toBe('Skyline Visa is dormant. Its last payment in your bills is in NOV 2026, and it pays for the month before. So through OCT 2026 this bill is counted once in its payments; from NOV 2026 on it counts as paid from the bank.')
    expect(dormantText(paidWithOf(live[2], new Map(live.map((t) => [t.key, t]))))).toBeNull()
  })
  it('the months roll over the year in the sentences', () => {
    const rows = [...ledger(), row(visa, 2027, 1, -280)]
    const s = paidWithOf(dormant[2], new Map(dormant.map((t) => [t.key, t])), lastCardMonths(rows, ['visa']))
    expect(dormantText(s)).toContain('Its last payment in your bills is in JAN 2027')
    expect(dormantText(s)).toContain('So through DEC 2026 this bill is counted once')
    expect(dormantCardText({ year: 2027, month: 1 })).toBe('While this card is dormant, they count on it through DEC 2026, the month its last payment (JAN 2027) pays for, and as paid from the bank from JAN 2027 on.')
  })
  it('rows read on their own (next month on the Month screen) look the card up in the whole ledger', () => {
    // A February card payment the owner had edited was kept; January's slice does not hold it.
    const all = [...ledger(), row(visa, 2027, 2, -280, { userOverride: true })]
    const next = forMonth(all, 2027, 1)
    expect(onCardMonths(withCards(next, dormant))).toEqual([])
    expect(onCardMonths(withCards(next, dormant, all))).toEqual(['2027-1'])
  })
})

describe('deleted, or no longer a card: every month is the bank again, as before', () => {
  it('a card deleted outright', () => {
    const gone = [pay, { ...tune, paidWith: { card: 'visa' } }]
    expect(onCardMonths(withCards(ledger(), gone))).toEqual([])
  })
  it('a card moved out of Credit Card', () => {
    const moved = [pay, { ...visa, category: 'Bill' }, { ...tune, paidWith: { card: 'visa' } }]
    expect(onCardMonths(withCards(ledger(), moved))).toEqual([])
  })
})

describe('the status rules after the card goes dormant', () => {
  it('a month on the card is never missed money; the last month and after are, as for any bill', () => {
    const rows = ledger().map((i) => (i.templateKey === 'tune' && (i.month === 10 || i.month === 11) ? { ...i, paid: false } : i))
    expect(missedBills(withCards(rows, dormant), today).map((i) => i.id)).toEqual(['tune_2026-11'])
    const before = withCards(rows, dormant).find((i) => i.templateKey === 'tune' && i.month === 10)
    expect(displayStatus(before, 2026, 10, today)).toBe('on-card')
    const after = withCards(ledger(), dormant).find((i) => i.templateKey === 'tune' && i.month === 12 && i.year === 2026)
    expect(displayStatus(after, 2026, 12, today)).toBe('overdue')
  })
})
