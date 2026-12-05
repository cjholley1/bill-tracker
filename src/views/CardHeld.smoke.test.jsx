// Every sentence about where a card bill's money is counted uses one test
// (lib/paidWith cardHoldsRow): the row's sheet, the Month line and After bills.
// A live card whose payment rows were removed for Sep, Oct and Nov holds no
// subscription charged in Sep or Oct, so all three say it is in no card payment;
// Aug, Nov and Dec are held (a payment that month or the next). Money unchanged.
// Rendered to markup. Synthetic data only.
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current, DEFAULT_ENVELOPES: [] }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 4 }) }))
// The After bills note opens on a tap; what the Month screen hands it is read here.
vi.mock('../components/AfterBills', async (orig) => ({ ...(await orig()), AfterBillsNote: ({ ab }) => <i data-ab={JSON.stringify(ab)} /> }))
const { Month } = await import('./Month.jsx')
const { cardsSentence } = await import('../components/AfterBills.jsx')
const { cardRowText } = await import('../components/EditInstanceSheet.jsx')
const { withCards, cardHoldsRow, cardBillsOf } = await import('../lib/paidWith.js')
const { afterBills } = await import('../lib/afterBills.js')
const { forMonth, monthTotals } = await import('../lib/calc.js')

globalThis.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} }

const visa = { id: 'visa', key: 'visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true, amount: -300, dueDay: 25, frequency: 'monthly' }
const tune = { id: 'tune', key: 'tune', name: 'Tunewave Music', category: 'Subscription', type: 'Expense', active: true, amount: -15.99, dueDay: 3, frequency: 'monthly' }
const news = { id: 'news', key: 'news', name: 'Daily Ledger News', category: 'Subscription', type: 'Expense', active: true, amount: -8, dueDay: 9, frequency: 'monthly' }
const amex = { id: 'amex', key: 'amex', name: 'Orchard Rewards Card', category: 'Credit Card', type: 'Expense', active: true, amount: -120, dueDay: 20, frequency: 'monthly' }
const chk = { id: 'chk', key: 'chk', name: 'Cedar Checking', category: 'Balance', type: 'Balance', active: true, amount: 2000, dueDay: null, frequency: 'monthly' }
const row = (t, m, extra = {}) => ({ id: `${t.key}_2026-${m}`, templateKey: t.key, name: t.name, category: t.category, type: t.type,
  year: 2026, month: m, amount: t.amount, dueDay: t.dueDay, paid: m < 12, ...extra })
// Jun to Dec 2026. Skyline Visa has no row in Sep, Oct or Nov; Orchard pays every month.
const ledger = () => {
  const rows = []
  for (let m = 6; m <= 12; m++) {
    rows.push(row(tune, m), row(news, m), row(amex, m), row(chk, m))
    if (m < 9 || m > 11) rows.push(row(visa, m))
  }
  return rows
}
const one = [visa, amex, chk, { ...tune, paidWith: { card: 'visa' } }, news]
const two = [visa, amex, chk, { ...tune, paidWith: { card: 'visa' } }, { ...news, paidWith: { card: 'amex' } }]
const byKey = (ts) => new Map(ts.map((t) => [t.key, t]))
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/<!-- -->/g, '').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')
const month = (ts, m) => {
  ctx.current = { templates: ts, instances: withCards(ledger(), ts), setPaid: () => {}, updateInstance: () => {}, needsReview: [],
    effectiveAmount: (t) => t.amount, missions: [], prefs: {}, plan: null, contributionKeys: new Set(), templateFor: (k) => byKey(ts).get(k) }
  return text(renderToStaticMarkup(<Month ym={{ y: 2026, m }} setYm={() => {}} />))
}

describe('one test for where a card bill is counted', () => {
  const read = withCards(ledger(), one)
  const at = (m) => read.find((i) => i.templateKey === 'tune' && i.month === m)
  it('held in Aug, Nov and Dec; in no card payment in Sep and Oct', () => {
    expect([6, 7, 8, 9, 10, 11, 12].map((m) => cardHoldsRow(at(m), read, visa)))
      .toEqual([true, true, true, false, false, true, true])
  })
  it("October: the row's sheet, the Month line and After bills say the same", () => {
    expect(cardRowText(at(10), read, visa)).toBe("It is not in this month's Out or Left to pay, because it goes on Skyline Visa. But Skyline Visa has no payment in your bills in OCT or NOV, so neither month's figures count this money.")
    const s = month(one, 10)
    expect(s).toContain('💳 $15.99 on a card (1 bill): its card has no payment in your bills in OCT or NOV, so it is in no card payment')
    expect(s).not.toContain('counted in the card payments')
    const holds = (i) => cardHoldsRow(i, read, byKey(one).get(i.onCard.key))
    const ab = afterBills(forMonth(read, 2026, 10), { kindOf: () => 'checking', rel: -1, cardHolds: holds })
    expect(ab).toMatchObject({ onCards: 1, onCardsLoose: 1 })
    expect(cardsSentence(ab, 10)).toBe('A bill on a card is not in it either, and its card has no payment in your bills in OCT or NOV, so it is in no card payment.')
    // ...and the Month screen hands After bills that same reading.
    ctx.current = null
    const html = (() => { month(one, 10); return renderToStaticMarkup(<Month ym={{ y: 2026, m: 10 }} setYm={() => {}} />) })()
    const handed = JSON.parse(html.match(/data-ab="([^"]*)"/)[1].replace(/&quot;/g, '"'))
    expect(handed).toMatchObject({ onCards: 1, onCardsLoose: 1 })
  })
  it('December, held: all three say it is counted in the card payments', () => {
    expect(cardRowText(at(12), read, visa)).toContain("Its money is counted once, in Skyline Visa's payments")
    expect(month(one, 12)).toContain('💳 $15.99 on a card (1 bill): counted in the card payments')
    const holds = (i) => cardHoldsRow(i, read, byKey(one).get(i.onCard.key))
    const ab = afterBills(forMonth(read, 2026, 12), { kindOf: () => 'checking', rel: 0, cardHolds: holds })
    expect(cardsSentence(ab, 12)).toBe('A bill on a card is not in it either: it is counted in the card payments.')
  })
  it('two cards, one paid: the line and After bills split the money', () => {
    // Oct: Tunewave 15.99 on Skyline (no payment) and the News 8 on Orchard (paid every month).
    const s = month(two, 10)
    expect(s).toContain('💳 $23.99 on cards (2 bills): $8 counted in the card payments; $15.99 in none, as its card has no payment in your bills in OCT or NOV')
    const r2 = withCards(ledger(), two)
    const holds = (i) => cardHoldsRow(i, r2, byKey(two).get(i.onCard.key))
    expect(cardBillsOf(forMonth(r2, 2026, 10), holds)).toEqual({ count: 2, amount: 23.99, loose: { count: 1, amount: 15.99 } })
    const ab = afterBills(forMonth(r2, 2026, 10), { kindOf: () => 'checking', rel: -1, cardHolds: holds })
    expect(cardsSentence(ab, 10)).toBe('2 bills on cards are not in it either: 1 is counted in the card payments, and 1 is in none, as its card has no payment in your bills in OCT or NOV.')
  })
  it('the money does not move: October Out is the same whatever the words say', () => {
    // Out = Orchard 120 + News 8 (bank); Tunewave is on the card. No Skyline payment.
    expect(monthTotals(forMonth(read, 2026, 10)).expense).toBe(-128)
  })
  it('only a payment holds a bill: a refund or a row with no amount on the card does not', () => {
    // October's subscription, Skyline Visa otherwise empty in Oct and Nov.
    for (const extra of [row(visa, 10, { id: 'visa-refund', amount: 25, isCredit: true }), row(visa, 10, { amount: 0 }), row(visa, 11, { amount: null })]) {
      const r = withCards([...ledger(), extra], one)
      expect(cardHoldsRow(r.find((i) => i.templateKey === 'tune' && i.month === 10), r, visa)).toBe(false)
    }
  })
  it('a payment the next month holds it, as one that month does', () => {
    // Only a November payment: October's charge is in it, September's is not.
    const r = withCards([...ledger(), row(visa, 11)], one)
    const at = (m) => r.find((i) => i.templateKey === 'tune' && i.month === m)
    expect(cardHoldsRow(at(10), r, visa)).toBe(true)
    expect(cardHoldsRow(at(9), r, visa)).toBe(false)
    expect(cardRowText(at(10), r, visa)).toContain("Its money is counted once, in Skyline Visa's payments")
  })
  it('December runs into a January not opened yet: the card is live with an amount, so it holds', () => {
    const r = withCards(ledger().filter((i) => !(i.templateKey === 'visa' && i.month === 12)), one)
    const dec = r.find((i) => i.templateKey === 'tune' && i.month === 12)
    expect(cardHoldsRow(dec, r, visa)).toBe(true)
    expect(cardHoldsRow(dec, r, { ...visa, active: false })).toBe(false)
    expect(cardHoldsRow(dec, r, { ...visa, amount: 0 })).toBe(false)
  })
})
