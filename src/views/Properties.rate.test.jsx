// A property's interest rate is a percent, not money: it can rightly hold three
// decimals (4.125%). The "cents go to two places" check on money fields must
// never reach it. Made-up household.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { PropertySheet } = await import('./Properties.jsx')
const { Field } = await import('../components/ui.jsx')

const ELM = { id: 'elm-street', name: 'Elm Street', isRental: true, interestRate: 4.125, rentAmount: 1800, managementFee: 0, maintenanceReserve: 150, notes: '' }
const onClose = vi.fn()
beforeEach(() => {
  onClose.mockClear()
  ctx.current = { properties: [ELM], instances: [], templates: [], saveProperty: vi.fn(), markPropertySold: vi.fn() }
})
const rate = (s) => s.find((e) => e.type === Field && e.props.label === 'Interest rate %').props.children[0]
const flagged = (s) => /Cents go to two places|Not understood/.test(textOf(s.tree))

describe('a property\'s interest rate with three decimals', () => {
  it('opens showing 4.125 and is not flagged', () => {
    const s = mount(PropertySheet, { p: ELM, onClose })
    expect(String(rate(s).props.value)).toBe('4.125')
    expect(rate(s).props['aria-invalid']).toBeUndefined()
    expect(flagged(s)).toBe(false)
  })
  it('Save with nothing changed writes nothing and closes', () => {
    const s = mount(PropertySheet, { p: ELM, onClose })
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('4.375 typed is stored as exactly 4.375, and nothing else is written', () => {
    const s = mount(PropertySheet, { p: ELM, onClose })
    rate(s).props.onChange({ target: { value: '4.375' } })
    expect(flagged(s)).toBe(false)
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).toHaveBeenCalledTimes(1)
    expect(ctx.current.saveProperty).toHaveBeenCalledWith('elm-street', { interestRate: 4.375 })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
