import { describe, it, expect, afterEach } from 'vitest'
import * as status from './status.js'
import { isRental } from './projections.js'

const { resolveGroups, configureCategories, DEFAULT_GROUP_EMOJI } = status

// Synthetic names only. A household's real groups are data in its own database.
const config = { groups: [
  { name: 'Harbor Flat', emoji: '⚓', rental: true },
  { name: 'Elm Street', emoji: '🏡', rental: true },
  { name: 'Home', emoji: '🎄', rental: false },
] }
const properties = [
  { name: 'Elm Street', isRental: true },
  { name: 'Home', isRental: false },
  { name: 'Lake Cabin', isRental: true },
]

afterEach(() => { configureCategories({}) })

describe('category groups come from stored data, not from code', () => {
  it('ships with only the generic categories', () => {
    configureCategories({})
    expect(status.GROUP_CATEGORIES).toEqual([])
    expect(status.PROPERTY_CATEGORIES).toEqual([])
    expect(status.CATEGORY_ORDER).toEqual(
      ['Balance', 'Income', 'Transfer', 'Large Purchase', 'Subscription', 'Credit Card', 'Bill'])
  })

  it('uses the stored groups as written: order, icon and rental flag', () => {
    configureCategories({ config, properties })
    expect(status.GROUP_CATEGORIES).toEqual(['Harbor Flat', 'Elm Street', 'Home', 'Lake Cabin'])
    expect(status.PROPERTY_CATEGORIES).toEqual(['Harbor Flat', 'Elm Street', 'Lake Cabin'])
    expect(status.CATEGORY_ORDER).toEqual(['Balance', 'Income', 'Transfer',
      'Harbor Flat', 'Elm Street', 'Home', 'Lake Cabin',
      'Large Purchase', 'Subscription', 'Credit Card', 'Bill'])
    expect(status.CATEGORY_EMOJI['Harbor Flat']).toBe('⚓')
    expect(status.CATEGORY_EMOJI.Home).toBe('🎄')
    expect(status.CATEGORY_EMOJI.Bill).toBe('🧾')
  })

  it('a group with no property record keeps its stored rental flag', () => {
    // e.g. a rental that was sold: its history still counts as rental income.
    const g = resolveGroups({ config, properties }).find((x) => x.name === 'Harbor Flat')
    expect(g).toEqual({ name: 'Harbor Flat', emoji: '⚓', rental: true })
  })

  it("a property's own toggle decides over the stored flag, either way", () => {
    const groups = resolveGroups({
      config: { groups: [{ name: 'Home', rental: true }, { name: 'Elm Street', rental: false }, { name: 'Lake Cabin' }] },
      properties: [{ name: 'Home', isRental: false }, { name: 'Elm Street', isRental: true }, { name: 'Lake Cabin', isRental: false }],
    })
    expect(groups.find((g) => g.name === 'Home').rental).toBe(false)
    expect(groups.find((g) => g.name === 'Elm Street').rental).toBe(true)
    expect(groups.find((g) => g.name === 'Lake Cabin').rental).toBe(false)
  })

  it('the stored list still sets the order and the icon of a group its property decides', () => {
    const groups = resolveGroups({
      config: { groups: [{ name: 'Home', emoji: '🎄', rental: true }, { name: 'Elm Street', emoji: '🏡' }] },
      properties: [{ name: 'Elm Street', isRental: true }, { name: 'Home', isRental: false }],
    })
    expect(groups).toEqual([
      { name: 'Home', emoji: '🎄', rental: false },
      { name: 'Elm Street', emoji: '🏡', rental: true },
    ])
  })

  it('the stored flag still decides where the record holds no toggle, or there is no record', () => {
    const groups = resolveGroups({
      config: { groups: [{ name: 'Home', rental: false }, { name: 'Elm Street', rental: true }, { name: 'Harbor Flat', rental: false }] },
      properties: [{ name: 'Home' }, { name: 'Elm Street', isRental: 'yes' }],
    })
    expect(groups.map((g) => [g.name, g.rental])).toEqual([['Home', false], ['Elm Street', true], ['Harbor Flat', false]])
  })

  it('with neither a toggle nor a stored flag, a property counts as a rental unless it says false', () => {
    const groups = resolveGroups({
      config: { groups: [{ name: 'Home' }, { name: 'Elm Street' }] },
      properties: [{ name: 'Home' }],
    })
    expect(groups.map((g) => [g.name, g.rental])).toEqual([['Home', true], ['Elm Street', true]])
  })

  it('the forecasting maths follows the toggle over the stored list', () => {
    configureCategories({ config, properties: [{ name: 'Harbor Flat', isRental: false }, { name: 'Home', isRental: true }] })
    expect(status.PROPERTY_CATEGORIES).toEqual(['Elm Street', 'Home'])
    expect(isRental({ type: 'Income', category: 'Harbor Flat' })).toBe(false)
    expect(isRental({ type: 'Income', category: 'Home' })).toBe(true)
  })

  it('with nothing stored yet, properties still get a group and a default icon', () => {
    configureCategories({ properties })
    expect(status.GROUP_CATEGORIES).toEqual(['Elm Street', 'Home', 'Lake Cabin'])
    expect(status.PROPERTY_CATEGORIES).toEqual(['Elm Street', 'Lake Cabin'])
    expect(status.CATEGORY_EMOJI['Lake Cabin']).toBe(DEFAULT_GROUP_EMOJI)
  })

  it('drops blank, duplicate and reserved names rather than corrupting the lists', () => {
    const groups = resolveGroups({ config: { groups: [
      { name: 'Elm Street' }, { name: 'Elm Street' }, { name: '' }, { name: 'Bill' }, null, { emoji: '🏠' },
    ] } })
    expect(groups.map((g) => g.name)).toEqual(['Elm Street'])
  })

  it('the signature changes only when the groups do', () => {
    const a = configureCategories({ config, properties })
    const b = configureCategories({ config: { groups: [...config.groups] }, properties: [...properties] })
    const c = configureCategories({ config: { groups: config.groups.slice(1) }, properties })
    expect(a).toBe(b)
    expect(c).not.toBe(a)
  })

  it('the forecasting maths sees the configured rentals', () => {
    const rent = { type: 'Income', category: 'Elm Street' }
    expect(isRental(rent)).toBe(false)
    configureCategories({ config })
    expect(isRental(rent)).toBe(true)
    expect(isRental({ type: 'Income', category: 'Home' })).toBe(false)
    expect(isRental({ type: 'Expense', category: 'Elm Street' })).toBe(false)
  })
})

// ---------------------------------------------------------------- display status
describe('displayStatus: what the screens show', () => {
  const { instanceStatus, displayStatus, isActionable, STATUS_STYLE } = status
  const exp = (extra) => ({ type: 'Expense', amount: 100, paid: false, dueDay: 1, ...extra })

  it('an unpaid $0 placeholder is never overdue (the write-path status is untouched)', () => {
    const row = exp({ amount: 0, dueDay: 1 })
    const today = { y: 2026, m: 12, day: 15 }
    expect(instanceStatus(row, 2026, 12, today)).toBe('overdue') // unchanged for any caller that relies on it
    expect(displayStatus(row, 2026, 12, today)).toBe('needs-amount')
    expect(displayStatus(row, 2026, 11, today)).toBe('needs-amount')
    expect(displayStatus(exp({ amount: 0, autopay: true }), 2026, 12, today)).toBe('needs-amount')
  })
  it('a refund added with no bill reads as income does: expected, then received; a credit against a bill is unchanged', () => {
    const today = { y: 2026, m: 12, day: 15 }
    const refund = { id: 'oneoff_2026-12_x1', templateKey: null, adhoc: true, type: 'Expense', isCredit: true, amount: 40, dueDay: 2, paid: false }
    expect(displayStatus(refund, 2026, 12, today)).toBe('expected')
    expect(displayStatus({ ...refund, paid: true }, 2026, 12, today)).toBe('received')
    expect(displayStatus(refund, 2026, 10, today)).toBe('expected')
    expect(instanceStatus(refund, 2026, 12, today)).toBe('credit')   // the write-path status is untouched
    const againstBill = { ...refund, id: 'phone_2026-12_x5', templateKey: 'phone' }
    expect(displayStatus(againstBill, 2026, 12, today)).toBe('credit')
    expect(displayStatus({ ...againstBill, paid: true }, 2026, 12, today)).toBe('credit')
    expect(displayStatus({ ...refund, adhoc: false }, 2026, 12, today)).toBe('credit')
    expect(status.isNoBillRefund({ ...refund, isCredit: false })).toBe(false)
  })
  it('a paid $0 row and a credit keep their normal status', () => {
    const today = { y: 2026, m: 12, day: 15 }
    expect(displayStatus(exp({ amount: 0, paid: true }), 2026, 12, today)).toBe('paid')
    expect(displayStatus(exp({ amount: 0, isCredit: true }), 2026, 12, today)).toBe('credit')
  })
  it('isActionable is expense, non-credit, non-zero', () => {
    expect(isActionable(exp({}))).toBe(true)
    expect(isActionable(exp({ amount: 0 }))).toBe(false)
    expect(isActionable(exp({ isCredit: true }))).toBe(false)
    expect(isActionable({ type: 'Income', amount: 50 })).toBe(false)
  })
  it('instanceStatus is unchanged for real bills', () => {
    const today = { y: 2026, m: 12, day: 15 }
    expect(instanceStatus(exp({ dueDay: 1 }), 2026, 12, today)).toBe('overdue')
    expect(instanceStatus(exp({ dueDay: 16 }), 2026, 12, today)).toBe('due-soon')
    expect(instanceStatus(exp({ dueDay: 1 }), 2027, 1, today)).toBe('upcoming')
  })
  it('on Dec 30 a Jan 1 bill is due soon and a Jan 2 autopay is autopay-soon', () => {
    const today = { y: 2026, m: 12, day: 30 }
    expect(displayStatus(exp({ dueDay: 1 }), 2027, 1, today)).toBe('due-soon')
    expect(displayStatus(exp({ dueDay: 2, autopay: true }), 2027, 1, today)).toBe('autopay-soon')
  })
  it('the 3-day rule uses real dates across the boundary', () => {
    const today = { y: 2026, m: 12, day: 31 }
    expect(displayStatus(exp({ dueDay: 3 }), 2027, 1, today)).toBe('due-soon')   // 3 days away
    expect(displayStatus(exp({ dueDay: 4 }), 2027, 1, today)).toBe('upcoming')   // 4 days away
  })
  it('a bill 4+ days into next month stays upcoming; February clamps the 31st', () => {
    const today = { y: 2026, m: 12, day: 30 }
    expect(displayStatus(exp({ dueDay: 5 }), 2027, 1, today)).toBe('upcoming')
    const feb = { y: 2027, m: 1, day: 30 }
    expect(displayStatus(exp({ dueDay: 31 }), 2027, 2, feb)).toBe('upcoming') // Feb 28 is 29 days out
  })
  it('a paid bill in next month shows paid, and months further out are not pulled in', () => {
    const today = { y: 2026, m: 12, day: 30 }
    expect(displayStatus(exp({ dueDay: 1, paid: true }), 2027, 1, today)).toBe('paid')
    expect(displayStatus(exp({ dueDay: 1 }), 2027, 3, today)).toBe('upcoming')
  })
  it('a missed autopay is its own CONFIRM? state, not a normal AUTOPAY', () => {
    const today = { y: 2026, m: 12, day: 2 }
    const s = displayStatus(exp({ autopay: true, dueDay: 10 }), 2026, 11, today)
    expect(s).toBe('autopay-late')
    expect(STATUS_STYLE[s].label).toBe('CONFIRM?')
    expect(STATUS_STYLE['autopay-soon'].label).toBe('AUTOPAY')
  })
})
