// Properties: what the card makes of the sheet's figures (B1), a new property
// with its rent bill (B2), and a sold one (B3). Made-up household.
import { describe, it, expect } from 'vitest'
import {
  plannedLine, cameInLine, sinceBought, sinceBoughtTile, soldAtOf, isSold, monthName, soldStatsFrom, liveBillsOf,
  saleMonths, slugOf, uniqueId, planNewProperty, NEW_PROPERTY_PROBLEM,
  rentKeyOf, keyOfRowId, negativeCosts, billsFiledUnder, undoOfAddBlocked, hasRentFigure,
} from './properties'
import { newTemplateDoc } from './writeGuards'
import { planMonthWrites } from './materialize'
import { propertyStats } from './calc'

const today = { y: 2026, m: 12, day: 6 }

describe('B1: the planned line', () => {
  it('rent less the reserve', () => {
    expect(plannedLine({ rentAmount: 1800, maintenanceReserve: 150 }))
      .toBe('Planned: $1,800 rent − $150 reserve = $1,650 a month before the mortgage.')
  })
  it('rent less the fee and the reserve, cents kept where there are any', () => {
    expect(plannedLine({ rentAmount: 1450, managementFee: 116, maintenanceReserve: 72.5 }))
      .toBe('Planned: $1,450 rent − $116 management − $72.50 reserve = $1,261.50 a month before the mortgage.')
  })
  it('rent alone, or with a fee and reserve of 0, is the rent', () => {
    expect(plannedLine({ rentAmount: 2100 })).toBe('Planned: $2,100 rent a month before the mortgage.')
    expect(plannedLine({ rentAmount: 2100, managementFee: 0, maintenanceReserve: 0 })).toBe('Planned: $2,100 rent a month before the mortgage.')
  })
  it('a figure stored as text is the same figure', () => {
    expect(plannedLine({ rentAmount: '1800', managementFee: '170' }))
      .toBe('Planned: $1,800 rent − $170 management = $1,630 a month before the mortgage.')
  })
  it('costs above the rent come to a minus', () => {
    expect(plannedLine({ rentAmount: 100, managementFee: 150 }))
      .toBe('Planned: $100 rent − $150 management = −$50 a month before the mortgage.')
  })
  it('a negative fee or reserve stored before is left out, never shown as an addition', () => {
    expect(plannedLine({ rentAmount: 100, managementFee: -20 })).toBe('Planned: $100 rent a month before the mortgage.')
    expect(plannedLine({ rentAmount: 100, managementFee: -20, maintenanceReserve: 10 }))
      .toBe('Planned: $100 rent − $10 reserve = $90 a month before the mortgage.')
    expect(plannedLine({ rentAmount: 100, maintenanceReserve: '-5' })).not.toContain('+')
  })
  it('no line without a rent, or with a rent that is not a figure', () => {
    for (const p of [{}, { managementFee: 100, maintenanceReserve: 50 }, { rentAmount: null }, { rentAmount: '' }, { rentAmount: 'abc' }]) {
      expect(plannedLine(p)).toBeNull()
    }
  })
  it('a fee under a dollar is still taken off, and a sum of exactly 0 or under a dollar has no minus', () => {
    expect(plannedLine({ rentAmount: 100, managementFee: 0.5 }))
      .toBe('Planned: $100 rent − $0.50 management = $99.50 a month before the mortgage.')
    expect(plannedLine({ rentAmount: 100, managementFee: 100 }))
      .toBe('Planned: $100 rent − $100 management = $0 a month before the mortgage.')
    expect(plannedLine({ rentAmount: 100, managementFee: 99.5 }))
      .toBe('Planned: $100 rent − $99.50 management = $0.50 a month before the mortgage.')
  })
  it('with no percentage set, an earlier dollar fee gives today\'s line exactly', () => {
    for (const pct of [undefined, null, '']) {
      expect(plannedLine({ rentAmount: 1450, managementFee: 116, maintenanceReserve: 72.5, managementFeePct: pct }))
        .toBe('Planned: $1,450 rent − $116 management − $72.50 reserve = $1,261.50 a month before the mortgage.')
    }
  })
  it('a percentage set is the fee: rent times the percentage, to the cent, shown with the percentage', () => {
    expect(plannedLine({ rentAmount: 2200, managementFeePct: 10 }))
      .toBe('Planned: $2,200 rent − $220 management (10%) = $1,980 a month before the mortgage.')
    expect(plannedLine({ rentAmount: 1650, managementFeePct: 8.125, maintenanceReserve: 120 }))
      .toBe('Planned: $1,650 rent − $134.06 management (8.125%) − $120 reserve = $1,395.94 a month before the mortgage.')
    expect(plannedLine({ rentAmount: 1234.56, managementFeePct: '7.5' }))
      .toBe('Planned: $1,234.56 rent − $92.59 management (7.5%) = $1,141.97 a month before the mortgage.')
    expect(plannedLine({ rentAmount: 1005, managementFeePct: 0.5 }))
      .toBe('Planned: $1,005 rent − $5.03 management (0.5%) = $999.97 a month before the mortgage.')
    // the rent is read to the cent first: 16.15 is held as 16.149999… and half of it is $8.075, so $8.08
    expect(plannedLine({ rentAmount: 16.15, managementFeePct: 50 }))
      .toBe('Planned: $16.15 rent − $8.08 management (50%) = $8.07 a month before the mortgage.')
  })
  it('a percentage set is the one used, over any earlier dollar fee; 0% takes no fee off', () => {
    expect(plannedLine({ rentAmount: 2200, managementFee: 150, managementFeePct: 10 }))
      .toBe('Planned: $2,200 rent − $220 management (10%) = $1,980 a month before the mortgage.')
    expect(plannedLine({ rentAmount: 1800, managementFee: 150, managementFeePct: 0, maintenanceReserve: 100 }))
      .toBe('Planned: $1,800 rent − $100 reserve = $1,700 a month before the mortgage.')
    expect(plannedLine({ rentAmount: 1800, managementFee: 150, managementFeePct: 0 }))
      .toBe('Planned: $1,800 rent a month before the mortgage.')
  })
  it('only a rent above 0: none for a rent of 0, with or without a fee', () => {
    expect(plannedLine({ rentAmount: 0 })).toBeNull()
    expect(plannedLine({ rentAmount: 0, managementFee: 5 })).toBeNull()
    expect(plannedLine({ rentAmount: -100 })).toBeNull()
    expect(plannedLine({ rentAmount: 0.01 })).toBe('Planned: $0.01 rent a month before the mortgage.')
  })
  it('a rent figure, 0 included, is what the card\'s "Came in" line needs', () => {
    expect(hasRentFigure({ rentAmount: 0 })).toBe(true)
    expect(hasRentFigure({ rentAmount: '1200' })).toBe(true)
    for (const v of [undefined, null, '', 'abc']) expect(hasRentFigure({ rentAmount: v })).toBe(false)
  })
  it('the sheet refuses a negative fee percentage or reserve, as typed', () => {
    expect(negativeCosts({ managementFeePct: '-20', maintenanceReserve: '15' })).toEqual(['managementFeePct'])
    expect(negativeCosts({ managementFeePct: '-1.5%', maintenanceReserve: '- 3' })).toEqual(['managementFeePct', 'maintenanceReserve'])
    expect(negativeCosts({ managementFeePct: '0', maintenanceReserve: '' })).toEqual([])
    expect(negativeCosts({ managementFeePct: 'abc', maintenanceReserve: -0.01, rentAmount: '-5' })).toEqual(['maintenanceReserve'])
    // the dollar fee is no longer a field of the sheet: whatever is stored there is not the sheet's to refuse
    expect(negativeCosts({ managementFee: '-20' })).toEqual([])
  })
})

describe('B1: what came in, and since bought', () => {
  it('came in is the twelve months of rent ticked received, a month', () => {
    expect(cameInLine({ income: 21600, months: 12 })).toBe('Came in: $1,800 a month (last 12).')
    expect(cameInLine({ income: 0, months: 12 })).toBe('Came in: $0 a month (last 12).')
    expect(cameInLine({ income: 600, months: 0 })).toBe('Came in: $50 a month (last 12).')
  })
  it('since bought: value less price, and its share of the price', () => {
    expect(sinceBought({ purchasePrice: 240000, estValue: 285000 })).toEqual({ gain: 45000, pct: 19 })
    expect(sinceBoughtTile({ gain: 45000, pct: 19 })).toEqual({ value: '+$45,000', label: 'Since bought (+19%)' })
    expect(sinceBought({ purchasePrice: '200000', estValue: '180000' })).toEqual({ gain: -20000, pct: -10 })
    expect(sinceBoughtTile({ gain: -20000, pct: -10 })).toEqual({ value: '−$20,000', label: 'Since bought (−10%)' })
    expect(sinceBoughtTile({ gain: 0, pct: 0 })).toEqual({ value: '$0', label: 'Since bought (0%)' })
  })
  it('none without a price above 0 or without a value', () => {
    for (const p of [{ estValue: 1 }, { purchasePrice: 0, estValue: 5 }, { purchasePrice: -1, estValue: 5 }, { purchasePrice: 5 }, { purchasePrice: 5, estValue: '' }]) {
      expect(sinceBought(p)).toBeNull()
    }
  })
  it('a price of $1 is a price; a gain of $1 or 1% carries its plus; a gain under a dollar rounds to its sign', () => {
    expect(sinceBought({ purchasePrice: 1, estValue: 2 })).toEqual({ gain: 1, pct: 100 })
    expect(sinceBoughtTile(sinceBought({ purchasePrice: 100, estValue: 101 }))).toEqual({ value: '+$1', label: 'Since bought (+1%)' })
    expect(sinceBoughtTile({ gain: 0.6, pct: 0 }).value).toBe('+$1')
  })
  it('a value of 0 is a figure', () => {
    expect(sinceBought({ purchasePrice: 100, estValue: 0 })).toEqual({ gain: -100, pct: -100 })
  })
})

describe('B3: sold', () => {
  it('a readable month only', () => {
    expect(soldAtOf({ soldAt: { year: 2026, month: 12 } })).toEqual({ year: 2026, month: 12 })
    for (const s of [undefined, null, {}, { year: 2026 }, { year: 2026, month: 0 }, { year: 2026, month: 13 }, { year: '2026', month: 1 }, { year: 2026, month: 1.5 }]) {
      expect(soldAtOf({ soldAt: s })).toBeNull()
    }
    expect(soldAtOf({ soldAt: { year: 2027, month: 1 } })).toEqual({ year: 2027, month: 1 })   // January is a month
    expect(soldAtOf(null)).toBeNull()
  })
  it('sold from its month on; a later month is not yet', () => {
    expect(isSold({ soldAt: { year: 2026, month: 12 } }, today)).toBe(true)
    expect(isSold({ soldAt: { year: 2025, month: 3 } }, today)).toBe(true)
    expect(isSold({ soldAt: { year: 2027, month: 1 } }, today)).toBe(false)
    expect(isSold({}, today)).toBe(false)
  })
  it('names the month, and its twelve months are the ones before it', () => {
    expect(monthName({ year: 2026, month: 12 })).toBe('December 2026')
    expect(soldStatsFrom({ year: 2026, month: 3 })).toEqual({ y: 2026, m: 3, day: 1 })
    const rows = [
      { year: 2026, month: 2, category: 'Harbor Flat', type: 'Income', paid: true, amount: 1450 },
      { year: 2025, month: 3, category: 'Harbor Flat', type: 'Income', paid: true, amount: 1450 },
      { year: 2025, month: 2, category: 'Harbor Flat', type: 'Income', paid: true, amount: 999 },
      { year: 2026, month: 3, category: 'Harbor Flat', type: 'Income', paid: true, amount: 999 },
    ]
    expect(propertyStats(rows, 'Harbor Flat', soldStatsFrom({ year: 2026, month: 3 })).income).toBe(2900)
  })
  it('the live bills under it, by its name', () => {
    const t = [{ key: 'a', category: 'Harbor Flat', active: true }, { key: 'b', category: 'Harbor Flat', active: false }, { key: 'c', category: 'Elm Street', active: true }]
    expect(liveBillsOf({ name: 'Harbor Flat' }, t).map((x) => x.key)).toEqual(['a'])
  })
  it('a sale may be dated this month and the 59 before, newest first', () => {
    const m = saleMonths(today)
    expect(m).toHaveLength(60)
    expect(m[0]).toEqual({ year: 2026, month: 12 })
    expect(m[1]).toEqual({ year: 2026, month: 11 })
    expect(m[59]).toEqual({ year: 2022, month: 1 })
  })
})

describe('B2: a new property', () => {
  const ctx = (extra = {}) => ({ properties: [{ id: 'elm-street', name: 'Elm Street' }, { id: 'maple-duplex', name: 'Old Name' }], templates: [{ key: 'power', sortOrder: 7 }], stored: [], today, ...extra })

  it('ids: a slug of the name, made unique with -2, -3', () => {
    expect(slugOf('Maple Duplex #2')).toBe('maple-duplex-2')
    expect(slugOf('  --Ünit 5-- ')).toBe('nit-5')
    expect(slugOf('🏠')).toBe('property')
    expect(slugOf('x'.repeat(80))).toHaveLength(56)
    expect(slugOf('x'.repeat(55) + ' yz')).toBe('x'.repeat(55))     // cut at a dash: never ends in one
    expect(slugOf('--a--')).toBe('a')
    expect(uniqueId('a', new Set())).toBe('a')
    expect(uniqueId('a', new Set(['a']))).toBe('a-2')
    expect(uniqueId('a', new Set(['a', 'a-2']))).toBe('a-3')
  })

  it('a name and the toggle only: the record is { name, isRental }, nothing else', () => {
    const plan = planNewProperty({ name: '  Maple   Duplex ', isRental: false, rent: '1200', dueDay: '3' }, ctx())
    expect(plan).toEqual({ property: { id: 'maple-duplex-2', data: { name: 'Maple Duplex', isRental: false } }, bill: null, row: null })
  })

  it('a rental with no rent: the record only', () => {
    const plan = planNewProperty({ name: 'Birch Loft', isRental: true, rent: '  ', dueDay: '40' }, ctx())
    expect(plan).toEqual({ property: { id: 'birch-loft', data: { name: 'Birch Loft', isRental: true } }, bill: null, row: null })
  })

  it('a rental with a rent: the rent bill as the New sheet makes it, and this month\'s row as opening the month makes it', () => {
    const c = ctx()
    const plan = planNewProperty({ name: 'Birch Loft', isRental: true, rent: '1,350', dueDay: '4' }, c)
    expect(plan.bill.key).toBe('birch-loft-rent')
    expect(plan.bill.data).toEqual(newTemplateDoc('birch-loft-rent', {
      name: 'Birch Loft Rent', category: 'Birch Loft', type: 'Income', amount: 1350, dueDay: 4, dueLabel: '4TH', dueDay2: null,
      autopay: false, active: true, frequency: 'monthly', anchorDate: null, nextDue: null, episodic: false, currentOverride: null,
    }, c.templates))
    expect(plan.bill.data).toMatchObject({ key: 'birch-loft-rent', sortOrder: 8, amount: 1350, notes: '' })
    expect(plan.row).toEqual({ id: 'birch-loft-rent_2026-12', data: {
      templateKey: 'birch-loft-rent', year: 2026, month: 12, seq: 1, name: 'Birch Loft Rent', category: 'Birch Loft', type: 'Income',
      dueDay: 4, dueLabel: '4TH', amount: 1350, autopay: false, paid: false, userOverride: false, notes: '', estimated: false,
    } })
    // what opening December would write for that bill, were it there
    const open = planMonthWrites(2026, 12, { templates: [plan.bill.data], stored: [], byId: new Map(), today, effectiveAmount: (t) => t.amount, paidContribution: () => 0 })
    expect(open.creates).toEqual([plan.row])
  })

  it('with no due day the bill and its row have none', () => {
    const plan = planNewProperty({ name: 'Birch Loft', isRental: true, rent: '900', dueDay: '' }, ctx())
    expect(plan.bill.data).toMatchObject({ dueDay: null, dueLabel: '' })
    expect(plan.row.data).toMatchObject({ dueDay: null, dueLabel: '' })
  })

  it('a rent bill key ends in "rent" and never in a dash, however long the name', () => {
    expect(rentKeyOf('Birch Loft')).toBe('birch-loft-rent')
    for (const name of ['x'.repeat(200), 'x'.repeat(50) + ' ' + 'y'.repeat(30), 'ab '.repeat(40), '🏠']) {
      const k = rentKeyOf(name)
      expect(k).toMatch(/[a-z0-9]-rent$/)
      expect(k.length).toBeLessThanOrEqual(56)
    }
    expect(rentKeyOf('x'.repeat(50) + ' ' + 'y'.repeat(30))).toBe('x'.repeat(50) + '-rent')
    expect(rentKeyOf('🏠')).toBe('property-rent')
    const plan = planNewProperty({ name: 'x'.repeat(60), isRental: true, rent: '5' }, ctx())
    expect(plan.bill.key).toBe('x'.repeat(51) + '-rent')
    expect(plan.row.id).toBe('x'.repeat(51) + '-rent_2026-12')
  })

  it('the bill a row\'s id is made from', () => {
    expect(keyOfRowId('power_2026-12')).toBe('power')
    expect(keyOfRowId('power_2026-12_2')).toBe('power')
    expect(keyOfRowId('power_2026-12_x99')).toBe('power')
    expect(keyOfRowId('odd_key_2026-01')).toBe('odd_key')
    for (const id of ['power', 'power_2026-1', 'power-2026-12', '_2026-12', undefined]) expect(keyOfRowId(id)).toBeNull()
  })

  it('S2: a row stored at the rent row\'s id, under any bill, makes the key unique', () => {
    const stray = { id: 'lakeside-rent_2026-12', templateKey: 'legacy-oddity', year: 2026, month: 12, paid: true }
    const plan = planNewProperty({ name: 'Lakeside', isRental: true, rent: '800' }, ctx({ stored: [stray] }))
    expect(plan.bill.key).toBe('lakeside-rent-2')
    expect(plan.row.id).toBe('lakeside-rent-2_2026-12')
    // a row of another month, or an extra entry, holds the key just the same
    for (const id of ['lakeside-rent_2025-03', 'lakeside-rent_2026-12_x5']) {
      expect(planNewProperty({ name: 'Lakeside', isRental: true, rent: '800' }, ctx({ stored: [{ id, templateKey: 'other' }] })).bill.key).toBe('lakeside-rent-2')
    }
  })

  it('a rent bill key a bill or an old row already holds is made unique', () => {
    const plan = planNewProperty({ name: 'Birch Loft', isRental: true, rent: '900' },
      ctx({ templates: [{ key: 'birch-loft-rent' }], stored: [{ templateKey: 'birch-loft-rent-2' }] }))
    expect(plan.bill.key).toBe('birch-loft-rent-3')
    expect(plan.row.id).toBe('birch-loft-rent-3_2026-12')
  })

  it('refuses a blank, reserved or taken name, and a rent or day it cannot use', () => {
    const p = (form) => planNewProperty({ isRental: true, ...form }, ctx()).problems
    expect(p({ name: ' ' })).toEqual({ name: 'blank' })
    expect(p({ name: 'bill' })).toEqual({ name: 'reserved' })
    expect(p({ name: 'ELM STREET' })).toEqual({ name: 'taken' })
    expect(p({ name: 'Birch', rent: '12abc' })).toEqual({ rent: 'unreadable' })
    expect(p({ name: 'Birch', rent: '-900' })).toEqual({ rent: 'negative' })
    expect(p({ name: 'Birch', rent: '0' })).toEqual({ rent: 'zero' })
    expect(p({ name: 'Birch', rent: '900', dueDay: '0' })).toEqual({ dueDay: 'range' })
    expect(p({ name: 'Birch', rent: '900', dueDay: '32' })).toEqual({ dueDay: 'range' })
    expect(p({ name: 'Birch', rent: '900', dueDay: '3.5' })).toEqual({ dueDay: 'range' })
    expect(p({ name: '', rent: 'x', dueDay: '99' })).toEqual({ name: 'blank', rent: 'unreadable', dueDay: 'range' })
    expect(p({ name: 'Birch', rent: '900', dueDay: '31' })).toBeUndefined()
    expect(p({ name: 'Birch', rent: '900', dueDay: '1' })).toBeUndefined()
    expect(p({ name: 'Birch', rent: '0.50' })).toBeUndefined()                 // a rent under a dollar is a rent
    expect(planNewProperty({ name: 'Birch', isRental: true, rent: '900', dueDay: '   ' }, ctx()).bill.data.dueDay).toBeNull()   // spaces are no day
  })

  it('every problem has words', () => {
    for (const [field, codes] of Object.entries({ name: ['blank', 'reserved', 'taken'], rent: ['unreadable', 'negative', 'zero'], dueDay: ['range'] })) {
      for (const c of codes) expect(NEW_PROPERTY_PROBLEM[field][c]).toMatch(/\w/)
    }
  })
})

describe('S4: bills already filed under a new property\'s name', () => {
  const templates = [{ category: 'Kids' }, { category: 'Kids', active: false }, { category: 'Bill' }, { category: 'kids' }]
  it('says how many and that they will count under the property', () => {
    expect(billsFiledUnder('Kids', templates)).toBe('2 bills are already filed under Kids. Their figures will count under this property.')
    expect(billsFiledUnder('  Bill ', templates)).toBe('1 bill is already filed under Bill. Its figures will count under this property.')
  })
  it('nothing when none are, or no name is typed; the name is read as it is stored', () => {
    expect(billsFiledUnder('Maple Duplex', templates)).toBeNull()
    expect(billsFiledUnder('   ', templates)).toBeNull()
    expect(billsFiledUnder(undefined, templates)).toBeNull()
    expect(billsFiledUnder('Kids  Club', [{ category: 'Kids Club' }])).toMatch(/^1 bill/)
  })
})

describe('S3: when the Undo of an add may run', () => {
  const plan = planNewProperty({ name: 'Birch Loft', isRental: true, rent: '900', dueDay: '4' }, { properties: [], templates: [], stored: [], today })
  const asAdded = () => ({
    properties: [{ id: 'birch-loft', ...plan.property.data }],
    templates: [{ id: plan.bill.key, ...plan.bill.data }],
    stored: [{ id: plan.row.id, ...plan.row.data }],
  })
  it('while all is as made, or not back yet, or already gone', () => {
    expect(undoOfAddBlocked(plan, asAdded())).toBeNull()
    expect(undoOfAddBlocked(plan, { properties: [], templates: [], stored: [] })).toBeNull()
  })
  it('not once anything was changed: a field changed, added or removed', () => {
    const v = asAdded()
    expect(undoOfAddBlocked(plan, { ...v, properties: [{ ...v.properties[0], notes: '' }] })).toBe('The property was changed since.')
    expect(undoOfAddBlocked(plan, { ...v, properties: [{ id: 'birch-loft', name: 'Birch Loft' }] })).toBe('The property was changed since.')
    expect(undoOfAddBlocked(plan, { ...v, properties: [{ ...v.properties[0], isRental: false }] })).toBe('The property was changed since.')
    expect(undoOfAddBlocked(plan, { ...v, templates: [{ ...v.templates[0], dueDay: 5 }] })).toBe('Its rent bill was changed since.')
    expect(undoOfAddBlocked(plan, { ...v, stored: [{ ...v.stored[0], paid: true }] })).toBe('Its rent for this month was ticked or changed since.')
    expect(undoOfAddBlocked(plan, { ...v, stored: [{ ...v.stored[0], amount: 901 }] })).toBe('Its rent for this month was ticked or changed since.')
    expect(undoOfAddBlocked(plan, { ...v, stored: [...v.stored, { id: 'birch-loft-rent_2027-01', templateKey: 'birch-loft-rent' }] }))
      .toBe('Its rent bill has another month\'s row now.')
  })
  it('other properties, bills and rows are no concern', () => {
    const v = asAdded()
    expect(undoOfAddBlocked(plan, { properties: [...v.properties, { id: 'elm', name: 'Elm' }], templates: [{ id: 'power', amount: 1 }, ...v.templates],
      stored: [{ id: 'power_2026-12', templateKey: 'power', paid: true }, ...v.stored] })).toBeNull()
  })
  it('an add with no rent: only the record is judged', () => {
    const bare = planNewProperty({ name: 'Birch Loft', isRental: false }, { properties: [], templates: [], stored: [], today })
    expect(undoOfAddBlocked(bare, { properties: [{ id: 'birch-loft', name: 'Birch Loft', isRental: false }], templates: [], stored: [{ id: 'x_2026-12', templateKey: 'x' }] })).toBeNull()
    expect(undoOfAddBlocked(bare, { properties: [{ id: 'birch-loft', name: 'Birch Loft', isRental: true }], templates: [], stored: [] })).toBe('The property was changed since.')
  })
  it('a document the listener copy holds with fields in another order is still as made', () => {
    const v = asAdded()
    const reordered = Object.fromEntries(Object.entries(v.stored[0]).reverse())
    expect(undoOfAddBlocked(plan, { ...v, stored: [reordered] })).toBeNull()
  })
})

describe('the connection problem has words', () => {
  it('says what is needed and that nothing was added', () => {
    expect(NEW_PROPERTY_PROBLEM.connection.unconfirmed).toMatch(/needs a connection.*Nothing was added/)
  })
})
