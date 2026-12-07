// A figure stored with more than two places after the point (written outside
// the app's own fields) must not stop a sheet from saving: the field opens on
// the figure to the cent, which is what a Save has always stored, so it is
// never flagged as if it had been typed. Made-up household.
import { describe, it, expect, vi } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { mount } = await import('../testing/mountForm.js')
const { TemplateSheet } = await import('./Templates.jsx')
const { MissionSheet } = await import('./Projections.jsx')
const { AmountEditor } = await import('../components/ui.jsx')
const { storedText, amountProblem } = await import('../lib/money.js')

describe('storedText', () => {
  it('a stored figure as field text, to the cent, sign kept where asked', () => {
    expect(storedText(83.3333)).toBe('83.33')
    expect(storedText(0.1 + 0.2)).toBe('0.30')
    expect(storedText(-12.345, { signed: true })).toBe('-12.35')
    expect(storedText(1200)).toBe('1200')
  })
  it('nothing stored is blank; text that is not a figure is shown as it is, never blanked', () => {
    expect(storedText(null)).toBe('')
    expect(storedText(undefined)).toBe('')
    expect(storedText('')).toBe('')
    expect(storedText('about 80')).toBe('about 80')
  })
})

describe('sheets that open on a stored figure', () => {
  it('the bill sheet\'s current value: shown to the cent, not flagged, and Save goes through', () => {
    const fieldnotes = { key: 'fieldnotes', name: 'Fieldnotes Annual Plan', type: 'Expense', category: 'Subscription', active: true,
      frequency: 'annual', amount: -96, currentOverride: 83.3333, nextDue: { year: 2027, month: 3 } }
    ctx.current = { templates: [fieldnotes], instances: [], addTemplate: vi.fn(), saveTemplate: vi.fn() }
    const s = mount(TemplateSheet, { t: fieldnotes, onClose: vi.fn() })
    const eds = s.all((e) => e.type === AmountEditor)
    expect(eds[1].props.value).toBe('83.33')
    expect(amountProblem(eds[1].props.value, { allowNegative: true })).toBe(null)
    s.button('Save').props.onClick()
    expect(ctx.current.saveTemplate).toHaveBeenCalledWith(fieldnotes, expect.objectContaining({ currentOverride: 83.33 }))
  })
  it('a mission\'s target: shown to the cent and Save goes through', () => {
    const g = { id: 'roof', description: 'New roof', targetAmount: 9000.125, targetDate: { year: 2027, month: 6 }, status: 'active', checked: true }
    ctx.current = { addMission: vi.fn(), saveMission: vi.fn(), deleteMission: vi.fn() }
    const s = mount(MissionSheet, { g, onClose: vi.fn(), today: { y: 2026, m: 12, day: 6 } })
    expect(s.find((e) => e.type === AmountEditor).props.value).toBe('9000.13')
    s.button('Save').props.onClick()
    expect(ctx.current.saveMission).toHaveBeenCalled()
  })
})

describe('a stored figure below zero keeps its minus where the field takes one', () => {
  it("the bill sheet's current value", () => {
    const refund = { key: 'water-credit', name: 'Water Credit', type: 'Expense', category: 'Bill', active: true,
      frequency: 'annual', amount: -96, currentOverride: -12.345, nextDue: { year: 2027, month: 3 } }
    ctx.current = { templates: [refund], instances: [], addTemplate: vi.fn(), saveTemplate: vi.fn() }
    const s = mount(TemplateSheet, { t: refund, onClose: vi.fn() })
    expect(s.all((e) => e.type === AmountEditor)[1].props.value).toBe('-12.35')
  })
})

describe('storedText', () => {
  it('shows a size without its sign unless asked', () => {
    expect(storedText(-210)).toBe('210')
    expect(storedText(-210, { signed: true })).toBe('-210')
  })
})

describe('the bill sheet opened and saved with nothing changed', () => {
  it('keeps what it does not show: occasional or not, and the card it is paid with', () => {
    const card = { key: 'streambox', name: 'StreamBox', type: 'Expense', category: 'Subscription', active: true, frequency: 'monthly',
      amount: -15.99, dueDay: 8, episodic: false, paidWith: { card: 'orchard-rewards-card', since: { year: 2026, month: 3 } } }
    ctx.current = { templates: [card], instances: [], addTemplate: vi.fn(), saveTemplate: vi.fn() }
    const s = mount(TemplateSheet, { t: card, onClose: vi.fn() })
    s.button('Save').props.onClick()
    expect(ctx.current.saveTemplate).toHaveBeenCalledWith(card, expect.objectContaining({ episodic: false, paidWith: card.paidWith }))
  })
})
