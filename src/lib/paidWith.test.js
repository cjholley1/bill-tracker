import { describe, it, expect } from 'vitest'
import {
  paidWithOf, withCards, cardChoices, onCardIn, cardBillsOf, paidWithValue, samePaidWith,
  sinceChoices, lapseText, canGoOnCard,
} from './paidWith.js'

// Made-up household: two cards, a subscription, a utility.
const visa = { key: 'skyline-visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true }
const orchard = { key: 'orchard-card', name: 'Orchard Rewards Card', category: 'Credit Card', type: 'Expense', active: true }
const stream = { key: 'streambox', name: 'StreamBox', category: 'Subscription', type: 'Expense', active: true }
const power = { key: 'electric', name: 'Electric Co-op', category: 'Bill', type: 'Expense', active: true }
const row = (t, y, m, extra = {}) => ({ id: `${t.key}_${y}-${m}`, templateKey: t.key, year: y, month: m,
  name: t.name, category: t.category, type: t.type, amount: -15.99, paid: false, ...extra })
const byKey = (...ts) => new Map(ts.map((t) => [t.key, t]))

describe('what a mark means', () => {
  it('no field is the bank', () => {
    expect(paidWithOf(stream, byKey(stream, visa))).toEqual({ state: 'bank' })
  })
  it('a live card holds, always or since a month', () => {
    const s = paidWithOf({ ...stream, paidWith: { card: visa.key } }, byKey(visa))
    expect(s).toMatchObject({ state: 'card', since: null })
    expect(s.card.key).toBe(visa.key)
    const t = paidWithOf({ ...stream, paidWith: { card: visa.key, since: { year: 2026, month: 3 } } }, byKey(visa))
    expect(t.since).toEqual({ year: 2026, month: 3 })
  })
  it.each([
    ['gone', { ...stream, paidWith: { card: 'no-such' } }, [visa]],
    ['dormant', { ...stream, paidWith: { card: visa.key } }, [{ ...visa, active: false }]],
    ['not-a-card', { ...stream, paidWith: { card: visa.key } }, [{ ...visa, category: 'Bill' }]],
    ['not-a-card', { ...stream, paidWith: { card: visa.key } }, [{ ...visa, type: 'Income' }]],
    ['is-a-card', { ...orchard, paidWith: { card: visa.key } }, [visa]],
    ['is-a-card', { ...stream, paidWith: { card: stream.key } }, [stream]],
    ['not-a-bill', { ...stream, type: 'Income', paidWith: { card: visa.key } }, [visa]],
  ])('lapses when %s, and the sheet says why', (why, bill, ts) => {
    const s = paidWithOf(bill, byKey(...ts))
    expect(s).toMatchObject({ state: 'lapsed', why })
    expect(lapseText(s)).toMatch(/counts as paid from the bank/)
  })
  it('only live cards other than the bill are offered', () => {
    const ts = [visa, { ...orchard, active: false }, stream, power]
    expect(cardChoices(ts, stream).map((t) => t.key)).toEqual([visa.key])
    expect(cardChoices(ts, visa).map((t) => t.key)).toEqual([])
    expect(canGoOnCard(stream)).toBe(true)
    expect(canGoOnCard(visa)).toBe(false)
    expect(canGoOnCard({ ...stream, type: 'Income' })).toBe(false)
  })
})

describe('reading rows through the marks', () => {
  const rows = [row(stream, 2026, 2), row(stream, 2026, 3), row(stream, 2026, 3, { id: 'cr', isCredit: true, amount: 5 }),
    row(power, 2026, 3, { amount: -120 })]

  it('with nothing marked the very same array comes back', () => {
    expect(withCards(rows, [visa, stream, power])).toBe(rows)
  })
  it('marks every expense row of the bill, credits too, and nothing else', () => {
    const out = withCards(rows, [visa, { ...stream, paidWith: { card: visa.key } }, power])
    expect(out.filter((i) => i.onCard).map((i) => i.id)).toEqual([rows[0].id, rows[1].id, 'cr'])
    expect(out[0].onCard).toEqual({ key: visa.key, name: 'Skyline Visa' })
    expect(out[3]).toBe(rows[3])
    expect(rows[0].onCard).toBeUndefined() // the rows given are untouched
  })
  it('since a month: earlier months stay bank money', () => {
    const out = withCards(rows, [visa, { ...stream, paidWith: { card: visa.key, since: { year: 2026, month: 3 } } }])
    expect(out[0].onCard).toBeUndefined()
    expect(out[1].onCard).toBeTruthy()
    expect(onCardIn({ state: 'card', since: { year: 2026, month: 3 } }, 2026, 2)).toBe(false)
    expect(onCardIn({ state: 'card', since: null }, 1999, 1)).toBe(true)
  })
  it('a lapsed mark marks nothing, and a stale read mark is taken off', () => {
    const lapsed = [{ ...visa, active: false }, { ...stream, paidWith: { card: visa.key } }]
    expect(withCards(rows, lapsed).some((i) => i.onCard)).toBe(false)
    const read = withCards(rows, [visa, { ...stream, paidWith: { card: visa.key } }])
    const again = withCards(read, lapsed)
    expect(again.some((i) => 'onCard' in i)).toBe(false)
  })
  it('an income row of the bill is never on a card', () => {
    const inc = [{ ...row(stream, 2026, 3), type: 'Income', amount: 10 }]
    expect(withCards(inc, [visa, { ...stream, paidWith: { card: visa.key } }])).toEqual(inc)
  })
  it('the month line counts charges and takes credits off', () => {
    const out = withCards(rows, [visa, { ...stream, paidWith: { card: visa.key } }])
    expect(cardBillsOf(out)).toEqual({ count: 2, amount: 26.98, loose: { count: 0, amount: 0 } })
    expect(cardBillsOf(rows)).toEqual({ count: 0, amount: 0, loose: { count: 0, amount: 0 } })
  })
})

describe('the sheet value', () => {
  it('bank is null; a card is stored without a since unless one is picked', () => {
    expect(paidWithValue('', null)).toBeNull()
    expect(paidWithValue('k', null)).toEqual({ card: 'k' })
    expect(paidWithValue('k', { year: 2026, month: 4, label: 'x' })).toEqual({ card: 'k', since: { year: 2026, month: 4 } })
  })
  it('compares what the marks say, not how they are written', () => {
    expect(samePaidWith(undefined, null)).toBe(true)
    expect(samePaidWith({ card: 'k' }, { card: 'k', since: null })).toBe(true)
    expect(samePaidWith({ since: { month: 4, year: 2026 }, card: 'k' }, { card: 'k', since: { year: 2026, month: 4 } })).toBe(true)
    expect(samePaidWith({ card: 'k' }, null)).toBe(false)
    expect(samePaidWith({ card: 'k' }, { card: 'j' })).toBe(false)
    expect(samePaidWith({ card: 'k', since: { year: 2026, month: 4 } }, { card: 'j', since: { year: 2026, month: 4 } })).toBe(false)
    expect(samePaidWith({ card: 'k' }, { card: 'k', since: { year: 2026, month: 4 } })).toBe(false)
  })
  it('since runs from next month back two years', () => {
    const c = sinceChoices({ y: 2026, m: 12, day: 4 })
    expect(c[0]).toMatchObject({ year: 2027, month: 1, label: 'JAN 2027' })
    expect(c[1]).toMatchObject({ year: 2026, month: 12 })
    expect(c.at(-1)).toMatchObject({ year: 2024, month: 12 })
  })
})
