// B4: the bill sheet's Category list ends with "+ New category…"; choosing it
// asks for a name and the bill is filed under it. A category is only the name
// on the bill. One of the app's own names cannot be made again in any spelling.
// Made-up household.
import { describe, it, expect, vi } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { TemplateSheet } = await import('./Templates.jsx')
const { Field, TextInput } = await import('../components/ui.jsx')
const { newCategory, reservedCategory, configureCategories } = await import('../lib/status.js')

const power = { key: 'power', name: 'POWER', type: 'Expense', category: 'Bill', active: true, frequency: 'monthly', dueDay: 9, dueLabel: '9TH', amount: -90, autopay: false, episodic: false }
const piano = { key: 'piano', name: 'PIANO LESSONS', type: 'Expense', category: 'Kids', active: true, frequency: 'monthly', dueDay: 3, amount: -60 }
const chk = { key: 'chk', name: 'MAIN CHECKING BALANCE', type: 'Balance', category: 'Balance', active: true, frequency: 'monthly', amount: 0, accountKind: 'checking' }
const onClose = vi.fn()
const open = (props) => {
  onClose.mockClear()
  ctx.current = { templates: [power, piano, chk], instances: [], addTemplate: vi.fn(), saveTemplate: vi.fn() }
  return mount(TemplateSheet, { onClose, ...props })
}
const catSelect = (s) => s.all((e) => e.type === 'select')[1]
const alerts = (s) => s.all((e) => e.props?.role === 'alert').map(textOf)
const nameInput = (s) => s.find((e) => e.type === Field && e.props.label === 'New category name').props.children[0]

describe('reservedCategory and newCategory', () => {
  it("the app's own names are reserved in any spelling; others are not", () => {
    for (const n of ['Bill', 'bill', ' BILL ', 'Balance', 'income', 'Transfer', 'large purchase', 'Subscription', 'credit card']) {
      expect(reservedCategory(n)).not.toBeNull()
    }
    expect(reservedCategory('bill')).toBe('Bill')
    for (const n of ['Kids', 'Billing', 'Bills', '', null, undefined]) expect(reservedCategory(n)).toBeNull()
  })
  it('a new name is trimmed, its spaces closed up', () => {
    expect(newCategory('  Garden   Club ', ['Bill'])).toEqual({ name: 'Garden Club' })
  })
  it('blank, Balance, a reserved name or one already listed is refused, naming the one to pick', () => {
    expect(newCategory('   ', [])).toEqual({ problem: 'blank' })
    expect(newCategory(undefined, [])).toEqual({ problem: 'blank' })
    expect(newCategory('balance', [])).toEqual({ problem: 'balance' })
    expect(newCategory('bill', [])).toEqual({ problem: 'listed', existing: 'Bill' })
    expect(newCategory('CREDIT CARD', [])).toEqual({ problem: 'listed', existing: 'Credit Card' })
    expect(newCategory('kids', ['Bill', 'Kids'])).toEqual({ problem: 'listed', existing: 'Kids' })
    expect(newCategory('elm street', ['Elm Street'])).toEqual({ problem: 'listed', existing: 'Elm Street' })
  })
})

describe('the Category list in the bill sheet', () => {
  it('ends with "+ New category…" on a bill; an account has no such choice', () => {
    const opts = catSelect(open({ t: power })).props.children.flat().filter(Boolean).map((o) => o.props.children)
    expect(opts.at(-1)).toBe('+ New category…')
    expect(opts).toContain('Kids')
    const acct = catSelect(open({ t: chk })).props.children.flat().filter(Boolean).map((o) => o.props.children)
    expect(acct).not.toContain('+ New category…')
  })

  it('once chosen, the choice reads "+ New…" so the half-width field shows all of it', () => {
    const s = open({ t: power })
    catSelect(s).props.onChange({ target: { value: '+ New category…' } })
    const last = catSelect(s).props.children.flat().filter(Boolean).at(-1)
    expect([catSelect(s).props.value, last.props.value, last.props.children]).toEqual(['+ New category…', '+ New category…', '+ New…'])
  })

  it('choosing it asks for a name; Save files the bill under the name typed, and nothing else changes', async () => {
    const s = open({ t: power })
    expect(s.all((e) => e.type === Field && e.props.label === 'New category name')).toHaveLength(0)
    catSelect(s).props.onChange({ target: { value: '+ New category…' } })
    nameInput(s).props.onChange({ target: { value: ' Garden ' } })
    await s.button('Save').props.onClick()
    const [t, fields] = ctx.current.saveTemplate.mock.calls[0]
    expect(t).toBe(power)
    expect(fields.category).toBe('Garden')
    expect(Object.values(fields)).not.toContain('+ New category…')
    expect(onClose).toHaveBeenCalled()
  })

  it('a new bill can be filed under a new category', async () => {
    const s = open({ isNew: true, open: true })
    s.all((e) => e.type === TextInput)[0].props.onChange({ target: { value: 'Swim Club' } })
    catSelect(s).props.onChange({ target: { value: '+ New category…' } })
    nameInput(s).props.onChange({ target: { value: 'Kids Sports' } })
    await s.button('Create').props.onClick()
    expect(ctx.current.addTemplate.mock.calls[0][0].category).toBe('Kids Sports')
  })

  it('S5: a new bill named with no letter or digit is caught before the sheet closes; a blank name is still "Unnamed"', async () => {
    const s = open({ isNew: true, open: true })
    s.all((e) => e.type === TextInput)[0].props.onChange({ target: { value: '✂️ !!' } })
    await s.button('Create').props.onClick()
    expect(ctx.current.addTemplate).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(textOf(s.tree)).toContain('Use at least one letter (A to Z) or digit in the name.')
    expect(alerts(s)).toEqual(['Use at least one letter (A to Z) or digit in the name.'])
    expect(textOf(s.tree)).not.toContain('=')
    s.all((e) => e.type === TextInput)[0].props.onChange({ target: { value: '' } })
    expect(textOf(s.tree)).not.toContain('Use at least one letter')
    await s.button('Create').props.onClick()
    expect(ctx.current.addTemplate.mock.calls[0][0].name).toBe('Unnamed')
    // spaces only is a blank name too, not a name without letters
    const b = open({ isNew: true, open: true })
    b.all((e) => e.type === TextInput)[0].props.onChange({ target: { value: '   ' } })
    await b.button('Create').props.onClick()
    expect(textOf(b.tree)).not.toContain('Use at least one letter')
    expect(ctx.current.addTemplate.mock.calls.at(-1)[0].name).toBe('Unnamed')   // open() starts a fresh context
    // an existing bill keeps its key whatever it is renamed to
    const e = open({ t: power })
    e.all((x) => x.type === TextInput)[0].props.onChange({ target: { value: '!!!' } })
    await e.button('Save').props.onClick()
    expect(ctx.current.saveTemplate.mock.calls[0][1].name).toBe('!!!')
  })

  it('a reserved or listed name is not saved, and the sheet says which to pick', async () => {
    for (const [typed, says] of [['bill', '“Bill” is already in the list. Pick it there.'], ['KIDS', '“Kids” is already in the list. Pick it there.'],
      ['Balance', 'Balance is kept for bank and savings accounts.'], ['  ', 'Type a name for the new category.']]) {
      const s = open({ t: power })
      catSelect(s).props.onChange({ target: { value: '+ New category…' } })
      nameInput(s).props.onChange({ target: { value: typed } })
      await s.button('Save').props.onClick()
      expect(ctx.current.saveTemplate).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
      expect(textOf(s.tree)).toContain(says)
      expect(alerts(s)).toEqual([says])
      nameInput(s).props.onChange({ target: { value: 'Garden' } })
      expect(textOf(s.tree)).not.toContain(says)
    }
  })

  it('a property group named in the list counts as listed', () => {
    configureCategories({ properties: [{ name: 'Elm Street', isRental: true }] })
    try {
      const s = open({ t: power })
      catSelect(s).props.onChange({ target: { value: '+ New category…' } })
      nameInput(s).props.onChange({ target: { value: 'ELM STREET' } })
      s.button('Save').props.onClick()
      expect(textOf(s.tree)).toContain('“Elm Street” is already in the list.')
    } finally { configureCategories({}) }
  })

  it('picked and then put back to a listed one, the bill keeps that one', async () => {
    const s = open({ t: power })
    catSelect(s).props.onChange({ target: { value: '+ New category…' } })
    catSelect(s).props.onChange({ target: { value: 'Bill' } })
    await s.button('Save').props.onClick()
    expect(ctx.current.saveTemplate.mock.calls[0][1].category).toBe('Bill')
  })
})

// Sheets keep unsaved typing aside between openings (lib/drafts.js): each test starts with none.
import { beforeEach as startEach } from 'vitest'
import { _clearDrafts } from '../lib/drafts.js'
startEach(() => _clearDrafts())
