// A tap on the dimmed area beside a sheet closes it only when nothing in it was
// changed (Sheet in components/ui.jsx). Typing is seen by the sheet itself; a
// switch, a choice button or a chip is not, so each form says so through
// `dirty`. Made-up household.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { mount } = await import('../testing/mountForm.js')
const { TemplateSheet } = await import('./Templates.jsx')
const { PropertySheet, AddPropertySheet } = await import('./Properties.jsx')
const { OneOffSheet } = await import('../components/AddOneOff.jsx')
const { Sheet, Toggle } = await import('../components/ui.jsx')
const { formChanged } = await import('../lib/formChanged.js')

const power = { key: 'electric', name: 'Electric Co-op', type: 'Expense', category: 'Bill', active: true, frequency: 'monthly', dueDay: 17, amount: -138, autopay: false }
const chk = { key: 'cedar', name: 'Cedar Bank Checking Balance', type: 'Balance', category: 'Balance', active: true, frequency: 'monthly', amount: 0, accountKind: 'checking' }
const ELM = { id: 'elm-street', name: 'Elm Street', isRental: true, rentAmount: 1800, managementFee: 0, maintenanceReserve: 150, notes: '' }
const dirty = (s) => s.find((e) => e.type === Sheet).props.dirty
const press = (s, text) => s.button(text).props.onClick()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 6, 12))
  ctx.current = { templates: [power, chk], instances: [], properties: [ELM], addTemplate: vi.fn(), saveTemplate: vi.fn(),
    saveProperty: vi.fn(), markPropertySold: vi.fn(), addProperty: vi.fn(() => null), addOneOff: vi.fn() }
})

describe('formChanged', () => {
  it('blank, null and missing read alike; a real change, a switched flag and an added key are changes', () => {
    expect(formChanged({ a: '', b: null }, { a: null })).toBe(false)
    expect(formChanged({ a: '1' }, { a: '1' })).toBe(false)
    expect(formChanged({ a: '1' }, { a: '2' })).toBe(true)
    expect(formChanged({ on: false }, { on: true })).toBe(true)
    expect(formChanged({ a: '1' }, { a: '1', extra: 'x' })).toBe(true)
    expect(formChanged({ when: { y: 1 } }, { when: { y: 1 } })).toBe(false)
  })
  it('keys named as not part of the form are passed over; with no form there is nothing changed', () => {
    expect(formChanged({ a: '1' }, { a: '1', problem: true }, ['problem'])).toBe(false)
    expect(formChanged(null, { a: '1' })).toBe(false)
  })
})

describe('the bill sheet', () => {
  it('opens unchanged; a switch, Dormant or a choice of kind is a change', () => {
    const s = mount(TemplateSheet, { t: power, onClose: vi.fn() })
    expect(dirty(s)).toBe(false)
    s.find((e) => e.type === Toggle && e.props.label === 'Autopay').props.onChange(true)
    expect(dirty(s)).toBe(true)
    const d = mount(TemplateSheet, { t: power, onClose: vi.fn() })
    press(d, '😴 Dormant')
    expect(dirty(d)).toBe(true)
    const a = mount(TemplateSheet, { t: chk, onClose: vi.fn() })
    expect(dirty(a)).toBe(false)
    press(a, '🏦 Savings')
    expect(dirty(a)).toBe(true)
  })
  it('a problem said on screen is not a change', () => {
    const s = mount(TemplateSheet, { isNew: true, open: true, onClose: vi.fn() })
    s.all((e) => e.type === 'select')[0].props.onChange({ target: { value: 'Account' } })
    const before = dirty(s)
    press(s, 'Create')   // blank name: the sheet says so and stays
    expect(dirty(s)).toBe(before)
  })
})

describe('the property sheets', () => {
  it('Edit: opens unchanged; the rental switch is a change; opening "Sold this property?" is not', () => {
    const s = mount(PropertySheet, { p: ELM, onClose: vi.fn() })
    expect(dirty(s)).toBe(false)
    press(s, 'Sold this property?')
    expect(dirty(s)).toBe(false)
    s.find((e) => e.type === Toggle).props.onChange(false)
    expect(dirty(s)).toBe(true)
  })
  it('New property: opens unchanged; the rental switch is a change', () => {
    const s = mount(AddPropertySheet, { open: true, onClose: vi.fn() })
    expect(dirty(s)).toBe(false)
    s.find((e) => e.type === Toggle).props.onChange(false)
    expect(dirty(s)).toBe(true)
  })
})

describe('the one-off sheet', () => {
  it('opens unchanged; picking another group is a change', () => {
    const s = mount(OneOffSheet, { open: true, onClose: vi.fn(), y: 2026, m: 12, defaultDay: '6', addOneOff: vi.fn() })
    expect(dirty(s)).toBe(false)
    s.all((e) => e.props?.role === 'radio' && e.props['aria-checked'] === false && e.type === 'button').at(-1).props.onClick()
    expect(dirty(s)).toBe(true)
  })
})

// Sheets keep unsaved typing aside between openings (lib/drafts.js): each test starts with none.
import { beforeEach as startEach } from 'vitest'
import { _clearDrafts } from '../lib/drafts.js'
startEach(() => _clearDrafts())
