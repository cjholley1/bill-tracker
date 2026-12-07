// T4, option "pinned Save": with the page shrinking above the keyboard, each
// sheet's Cancel and Save row is pinned at the sheet's foot (SheetFooter), so
// Save is in sight above the keyboard without scrolling. Made-up household.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { SheetFooter } = await import('./ui.jsx')
const { EditInstanceSheet } = await import('./EditInstanceSheet.jsx')
const { OneOffSheet } = await import('./AddOneOff.jsx')
const { BalancesSheet } = await import('./Balances.jsx')
const { accountsOf } = await import('../lib/balances.js')
const { TemplateSheet } = await import('../views/Templates.jsx')
const { PropertySheet, AddPropertySheet } = await import('../views/Properties.jsx')
const { MissionSheet } = await import('../views/Projections.jsx')

const power = { key: 'electric', name: 'Electric Co-op', type: 'Expense', category: 'Bill', active: true, frequency: 'monthly', dueDay: 17, amount: -138, autopay: false }
const hoa = { key: 'harbor-hoa', name: 'Harbor Flat HOA', type: 'Expense', category: 'Harbor Flat', active: true }
const dec = { id: 'harbor-hoa_2026-12', templateKey: 'harbor-hoa', year: 2026, month: 12, seq: 1, name: 'Harbor Flat HOA',
  category: 'Harbor Flat', type: 'Expense', amount: -210, paid: false, dueDay: 20, notes: '' }
const cedar = { id: 'cedar_2026-12', templateKey: 'cedar', year: 2026, month: 12, name: 'CEDAR CHECKING BALANCE', type: 'Balance', amount: 4638, estimated: true }
const ELM = { id: 'elm-street', name: 'Elm Street', isRental: true, rentAmount: 1800, managementFee: 0, maintenanceReserve: 150, notes: '' }

beforeEach(() => {
  globalThis.document = { body: { style: {} }, activeElement: null }
  ctx.current = { templates: [power], instances: [dec, cedar], properties: [ELM], templateFor: () => hoa,
    updateInstance: vi.fn(), deleteInstance: vi.fn(), addAdhoc: vi.fn(), saveTemplate: vi.fn(), addTemplate: vi.fn(),
    saveProperty: vi.fn(), markPropertySold: vi.fn(), addProperty: vi.fn(() => null), saveBalances: vi.fn(),
    addMission: vi.fn(), saveMission: vi.fn(), deleteMission: vi.fn() }
})
const pinned = (s, save) => {
  const footer = s.find((e) => e.type === SheetFooter)
  expect(textOf(footer)).toBe(`Cancel${save}`)
  return footer
}

describe('Save is pinned at the foot of every sheet that takes typing', () => {
  it('a bill\'s month, with more below it', () => {
    expect(pinned(mount(EditInstanceSheet, { inst: dec, onClose: vi.fn() }), 'Save').props.more).toBe(true)
  })
  it('a one-off', () => { pinned(mount(OneOffSheet, { open: true, onClose: vi.fn(), y: 2026, m: 12, defaultDay: '6', addOneOff: vi.fn() }), 'Add') })
  it('a recurring bill', () => { pinned(mount(TemplateSheet, { t: power, onClose: vi.fn() }), 'Save') })
  it('a new account', () => {
    const s = mount(TemplateSheet, { isNew: true, open: true, onClose: vi.fn() })
    s.all((e) => e.type === 'select')[0].props.onChange({ target: { value: 'Account' } })
    pinned(s, 'Create')
  })
  it('a property, with more below it', () => {
    expect(pinned(mount(PropertySheet, { p: ELM, onClose: vi.fn() }), 'Save').props.more).toBe(true)
  })
  it('a new property', () => { pinned(mount(AddPropertySheet, { open: true, onClose: vi.fn() }), 'Add') })
  it('balances on the 1st', () => {
    pinned(mount(BalancesSheet, { open: true, onClose: vi.fn(), accounts: accountsOf([cedar]), y: 2026, m: 12, note: null }), 'Save balances')
  })
  it('a new mission', () => { pinned(mount(MissionSheet, { g: null, open: true, onClose: vi.fn(), today: { y: 2026, m: 12 } }), 'Add') })
})
