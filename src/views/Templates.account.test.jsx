// F1: a bank or savings account added from Bills & Income. The New sheet's
// Type list has "Account", which asks only the name and the kind and writes the
// very shape Projections' one-click savings account writes. Made-up household.
import { describe, it, expect, vi } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { TemplateSheet } = await import('./Templates.jsx')
const { Setup } = await import('./Projections.jsx')
const { Field, TextInput } = await import('../components/ui.jsx')
const { newAccountFields } = await import('../lib/balances.js')

const power = { key: 'power', name: 'POWER', type: 'Expense', category: 'Bill', active: true, frequency: 'monthly', dueDay: 9, amount: -90 }
const chk = { key: 'chk', name: 'MAIN CHECKING BALANCE', type: 'Balance', category: 'Balance', active: true, frequency: 'monthly', amount: 0, accountKind: 'checking' }
const onClose = vi.fn()
const open = (props = { isNew: true, open: true }) => {
  onClose.mockClear()
  ctx.current = { templates: [power, chk], instances: [], addTemplate: vi.fn(), saveTemplate: vi.fn() }
  return mount(TemplateSheet, { onClose, ...props })
}
const typeSelect = (s) => s.all((e) => e.type === 'select')[0]
const labels = (s) => s.all((e) => e.type === Field).map((f) => f.props.label)

// Exactly what Projections wrote for its savings account at 4d89493.
const PROJECTIONS_4D89493 = { name: 'SAVINGS BALANCE', category: 'Balance', type: 'Balance', accountKind: 'savings', frequency: 'monthly', dueDay: 1, amount: 0 }

describe('the Account type in the New sheet', () => {
  it('is offered for a new item only, last in the list', () => {
    expect(typeSelect(open()).props.children.map((o) => o.props.children)).toEqual(['Expense', 'Income', 'Transfer', 'Account'])
    expect(typeSelect(open({ t: power })).props.children.map((o) => o.props.children)).toEqual(['Expense', 'Income', 'Transfer'])
    expect(typeSelect(open({ t: chk })).props.children.map((o) => o.props.children)).toEqual(['Balance'])
  })

  it('asks only the name and the kind', () => {
    const s = open()
    typeSelect(s).props.onChange({ target: { value: 'Account' } })
    expect(labels(s)).toEqual(['Name', 'Type', 'Account kind'])
    expect(s.tree.props.title).toBe('New account')
    expect(textOf(s.tree)).toContain('Filed under Balance')
  })

  it('creates a checking account by default, in the shape Projections writes', async () => {
    const s = open()
    typeSelect(s).props.onChange({ target: { value: 'Account' } })
    s.find((e) => e.type === TextInput).props.onChange({ target: { value: '  Second Checking ' } })
    await s.button('Create').props.onClick()
    expect(ctx.current.addTemplate).toHaveBeenCalledTimes(1)
    expect(ctx.current.addTemplate.mock.calls[0][0]).toEqual({ ...PROJECTIONS_4D89493, name: 'Second Checking', accountKind: 'checking' })
    expect(onClose).toHaveBeenCalled()
  })

  it('a savings account: the kind chosen is written', async () => {
    const s = open()
    typeSelect(s).props.onChange({ target: { value: 'Account' } })
    s.find((e) => e.type === TextInput).props.onChange({ target: { value: 'Rainy Day' } })
    s.find((e) => e.type === 'button' && textOf(e).includes('Savings')).props.onClick()
    await s.button('Create').props.onClick()
    expect(ctx.current.addTemplate.mock.calls[0][0]).toEqual({ ...PROJECTIONS_4D89493, name: 'Rainy Day' })
  })

  it('a blank name writes nothing and says so; typing clears the warning', async () => {
    const s = open()
    typeSelect(s).props.onChange({ target: { value: 'Account' } })
    s.find((e) => e.type === TextInput).props.onChange({ target: { value: '   ' } })
    await s.button('Create').props.onClick()
    expect(ctx.current.addTemplate).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(textOf(s.tree)).toContain('Give the account a name.')
    s.find((e) => e.type === TextInput).props.onChange({ target: { value: 'X' } })
    expect(textOf(s.tree)).not.toContain('Give the account a name.')
  })

  it('S5: a name with no letter or digit is caught in the sheet, before it closes, with a plain message', async () => {
    for (const name of ['🏦', '!!!', '日本', ' ¿? ']) {
      const s = open()
      typeSelect(s).props.onChange({ target: { value: 'Account' } })
      s.find((e) => e.type === TextInput).props.onChange({ target: { value: name } })
      await s.button('Create').props.onClick()
      expect(ctx.current.addTemplate).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
      expect(textOf(s.tree)).toContain('Use at least one letter (A to Z) or digit in the name.')
      expect(s.find((e) => e.type === TextInput).props['aria-invalid']).toBe(true)
      expect(s.all((e) => e.props?.role === 'alert').map(textOf)).toEqual(['Use at least one letter (A to Z) or digit in the name.'])
      expect(textOf(s.tree)).not.toContain('=')
      s.find((e) => e.type === TextInput).props.onChange({ target: { value: `${name} 2` } })
      expect(textOf(s.tree)).not.toContain('Use at least one letter')
      await s.button('Create').props.onClick()
      expect(ctx.current.addTemplate).toHaveBeenCalledTimes(1)
      expect(onClose).toHaveBeenCalled()
    }
  })

  it('back to Expense, the bill form is as it was', () => {
    const s = open()
    typeSelect(s).props.onChange({ target: { value: 'Account' } })
    typeSelect(s).props.onChange({ target: { value: 'Expense' } })
    expect(s.tree.props.title).toBe('New recurring item')
    expect(labels(s)).toContain('Category')
    expect(labels(s)).not.toContain('Account kind')
  })
})

describe("Projections' one-click savings account", () => {
  it('still writes exactly what it wrote at 4d89493', () => {
    expect(newAccountFields('SAVINGS BALANCE', 'savings')).toEqual(PROJECTIONS_4D89493)
    const addTemplate = vi.fn()
    const m = mount(Setup, { p: { hasSavingsAccount: false, savings: null, committedDetail: { value: 1 }, baselines: { unresolved: [] } }, addTemplate, onNavigate: vi.fn(), templates: [] })
    m.tree.props.onToggle()
    m.button('Create savings account').props.onClick()
    expect(addTemplate.mock.calls[0][0]).toEqual(PROJECTIONS_4D89493)
  })
})
