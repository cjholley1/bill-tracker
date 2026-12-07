// An existing property's management fee is a percentage of its rent, typed on the
// sheet as "Mgmt fee %" and stored in a field of its own (managementFeePct). It reads
// a plain number from 0 to 100 with as many places as the interest rate takes, and no
// sum keys; a minus, a figure above 100 or text it cannot read is flagged and refused.
// The dollar fee entered earlier (managementFee) is the owner's: shown under the field
// while it is stored, and never converted, rewritten or cleared by any save.
// Made-up household and figures.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { PropertySheet } = await import('./Properties.jsx')
const { Field } = await import('../components/ui.jsx')
const { _clearDrafts } = await import('../lib/drafts.js')

const HARBOR = { id: 'harbor-flat', name: 'Harbor Flat', isRental: true, interestRate: 5.875, rentAmount: 1650, managementFee: 132,
  maintenanceReserve: 120, purchasePrice: 215000, estValue: 248500, mortgageBalance: 171234.56, cashInvested: 43000, notes: '' }
const LAKE = { id: 'lake-cabin', name: 'Lake Cabin', isRental: true, rentAmount: 1200, maintenanceReserve: 60, notes: '' }
const LABEL = 'Mgmt fee %'
const onClose = vi.fn()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 6, 12))
  onClose.mockClear()
  ctx.current = { properties: [HARBOR, LAKE], instances: [], templates: [], saveProperty: vi.fn(), markPropertySold: vi.fn() }
})
const sheet = (p = HARBOR) => { _clearDrafts(); return mount(PropertySheet, { p, onClose }) }
const fieldOf = (s, label) => s.find((e) => e.type === Field && e.props.label === label)
const input = (s, label) => [fieldOf(s, label).props.children].flat(Infinity).find((c) => c && c.props && 'onChange' in c.props)
const type = (s, label, value) => input(s, label).props.onChange({ target: { value } })
const under = (s, label) => [fieldOf(s, label).props.children].flat(Infinity).filter((c) => c && c.type === 'p').map((c) => textOf(c)).join(' ')
const markSold = (s) => { s.button('Sold this property?').props.onClick(); s.button('Mark sold').props.onClick() }
const saved = () => ctx.current.saveProperty.mock.calls.map((c) => c[1])
const soldWith = () => ctx.current.markPropertySold.mock.calls.map((c) => c[2])

describe('the field', () => {
  it('is "Mgmt fee %", opens on the stored percentage (blank when none), has no sum keys; "Mgmt fee /mo" is gone', () => {
    const s = sheet({ ...HARBOR, managementFeePct: 8.125 })
    expect(String(input(s, LABEL).props.value)).toBe('8.125')
    expect(input(s, LABEL).props['data-sum']).toBeUndefined()
    expect(s.all((e) => e.type === Field && e.props.label === 'Mgmt fee /mo')).toHaveLength(0)
    expect(String(input(sheet(HARBOR), LABEL).props.value)).toBe('')
  })
  it('takes a plain number from 0 to 100, as many places as typed, and stores it in managementFeePct', () => {
    for (const [v, want] of [['10', 10], ['8.125', 8.125], ['0', 0], ['100', 100], ['7.5%', 7.5], ['.5', 0.5], [' 9 ', 9]]) {
      ctx.current.saveProperty = vi.fn()
      const s = sheet(LAKE)
      type(s, LABEL, v)
      expect(under(s, LABEL), v).toBe('')
      expect(input(s, LABEL).props['aria-invalid'], v).toBeUndefined()
      s.button('Save').props.onClick()
      expect(saved(), v).toEqual([{ managementFeePct: want }])
    }
  })
  it('refuses a minus, a figure above 100, a sum, a dollar sign or text it cannot read: flagged, nothing saved or marked sold', () => {
    const CASES = [['-5', 'A cost: type it without a minus sign.'], ['-0.5%', 'A cost: type it without a minus sign.'],
      ['100.01', 'A percentage of the rent goes up to 100.'], ['150', 'A percentage of the rent goes up to 100.'],
      ['1,000', 'A percentage of the rent goes up to 100.'],
      ['5+5', 'Not understood. Check the figure.'], ['=10', 'Not understood. Check the figure.'],
      ['$10', 'Not understood. Check the figure.'], ['ten', 'Not understood. Check the figure.'], ['(5)', 'Not understood. Check the figure.']]
    for (const [v, msg] of CASES) {
      ctx.current.saveProperty = vi.fn(); ctx.current.markPropertySold = vi.fn(); onClose.mockClear()
      const s = sheet(LAKE)
      type(s, LABEL, v)
      expect(under(s, LABEL), v).toBe(msg)
      expect(input(s, LABEL).props['aria-invalid'], v).toBe(true)
      s.button('Save').props.onClick()
      markSold(s)
      expect(ctx.current.saveProperty, v).not.toHaveBeenCalled()
      expect(ctx.current.markPropertySold, v).not.toHaveBeenCalled()
      expect(onClose, v).not.toHaveBeenCalled()
    }
  })
  it('emptied, a stored percentage becomes not set; a stored percentage left alone is not written', () => {
    const s = sheet({ ...LAKE, managementFeePct: 9 })
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).not.toHaveBeenCalled()
    const t = sheet({ ...LAKE, managementFeePct: 9 })
    type(t, LABEL, '')
    t.button('Save').props.onClick()
    expect(saved()).toEqual([{ managementFeePct: null }])
  })
  it('Mark sold stores a typed percentage with the sale and the other changes, in one write', () => {
    const s = sheet(LAKE)
    type(s, LABEL, '10')
    type(s, 'Notes', 'Listed with an agent')
    markSold(s)
    expect(soldWith()).toEqual([{ managementFeePct: 10, notes: 'Listed with an agent' }])
    expect(ctx.current.saveProperty).not.toHaveBeenCalled()
  })
})

describe('opening and saving with nothing changed', () => {
  it('writes nothing, with every field of the sheet holding a stored figure or text', () => {
    const FULL = { ...HARBOR, mortgageHolder: 'Pine Credit Union', insuranceCarrier: 'Northgate Mutual', managementFeePct: 8.125, notes: 'Two units' }
    const s = sheet(FULL)
    expect(String(input(s, 'Insurance carrier').props.value)).toBe('Northgate Mutual')
    expect(String(input(s, 'Mortgage holder').props.value)).toBe('Pine Credit Union')
    s.button('Save').props.onClick()
    markSold(sheet(FULL))
    expect(ctx.current.saveProperty).not.toHaveBeenCalled()
    expect(soldWith()).toEqual([{}])
  })
})

describe('the dollar fee entered earlier', () => {
  it('is said under the field with its figure while it is stored, and nothing offers to remove it', () => {
    const s = sheet(HARBOR)
    expect(under(s, LABEL)).toBe('Earlier entered as $132 a month.')
    expect(under(sheet({ ...HARBOR, managementFee: 132.5 }), LABEL)).toBe('Earlier entered as $132.50 a month.')
    expect(under(sheet({ ...HARBOR, managementFee: '145' }), LABEL)).toBe('Earlier entered as $145 a month.')
    expect(under(sheet({ ...HARBOR, managementFee: 0 }), LABEL)).toBe('Earlier entered as $0 a month.')
    expect(under(sheet(LAKE), LABEL)).toBe('')
    expect(under(sheet({ ...LAKE, managementFee: null }), LABEL)).toBe('')
    expect(under(sheet({ ...LAKE, managementFee: '' }), LABEL)).toBe('')
    expect(textOf(s.tree)).not.toMatch(/remove|delete|clear/i)
  })
  it('a negative figure stored there before is shown with its minus', () => {
    expect(under(sheet({ ...HARBOR, managementFee: -20 }), LABEL)).toBe('Earlier entered as −$20 a month.')
  })
  it('text stored there that is no figure is still shown as it is', () => {
    expect(under(sheet({ ...HARBOR, managementFee: 'about 130' }), LABEL)).toBe('Earlier entered as “about 130”.')
  })
  it('once a percentage is set, or typed, it says the earlier figure is no longer used', () => {
    expect(under(sheet({ ...HARBOR, managementFeePct: 8 }), LABEL)).toBe('Earlier entered as $132 a month. No longer used: the percentage is.')
    const s = sheet(HARBOR)
    type(s, LABEL, '8')
    expect(under(s, LABEL)).toBe('Earlier entered as $132 a month. No longer used: the percentage is.')
    type(s, LABEL, '')
    expect(under(s, LABEL)).toBe('Earlier entered as $132 a month.')
    type(s, LABEL, '150')
    expect(under(s, LABEL)).toBe('A percentage of the rent goes up to 100. Earlier entered as $132 a month.')
    type(s, LABEL, '-5')
    expect(under(s, LABEL)).toBe('A cost: type it without a minus sign. Earlier entered as $132 a month.')
    type(s, LABEL, 'ten')
    expect(under(s, LABEL)).toBe('Not understood. Check the figure. Earlier entered as $132 a month.')
  })
  it('survives every save: never in a write, whatever is typed, saved or marked sold', () => {
    const runs = [
      (s) => s.button('Save').props.onClick(),
      (s) => { type(s, LABEL, '10'); s.button('Save').props.onClick() },
      (s) => { type(s, LABEL, '0'); s.button('Save').props.onClick() },
      (s) => { type(s, 'Rent /mo', '1700'); type(s, 'Notes', 'New tenant'); s.button('Save').props.onClick() },
      (s) => { type(s, LABEL, '10'); type(s, LABEL, ''); s.button('Save').props.onClick() },
      (s) => markSold(s),
      (s) => { type(s, LABEL, '12.5'); markSold(s) },
    ]
    for (const p of [HARBOR, { ...HARBOR, managementFeePct: 8 }, { ...HARBOR, managementFee: '145' }, { ...HARBOR, managementFee: 'about 130' }]) {
      for (const run of runs) {
        ctx.current.saveProperty = vi.fn(); ctx.current.markPropertySold = vi.fn()
        run(sheet(p))
        for (const w of [...saved(), ...soldWith()]) expect('managementFee' in w, JSON.stringify(w)).toBe(false)
      }
    }
  })
})
