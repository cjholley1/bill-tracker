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

  it('the stored flag wins over the property toggle; a missing flag defers to it', () => {
    const groups = resolveGroups({
      config: { groups: [{ name: 'Home', rental: true }, { name: 'Elm Street' }] },
      properties: [{ name: 'Home', isRental: false }, { name: 'Elm Street', isRental: false }],
    })
    expect(groups.find((g) => g.name === 'Home').rental).toBe(true)
    expect(groups.find((g) => g.name === 'Elm Street').rental).toBe(false)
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
