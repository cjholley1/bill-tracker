// The property sheet's "Sold this property?" (B3), the + Add sheet (B2), and
// the Sold card's Make dormant, pressed through their own handlers. A Save that
// changed nothing writes nothing; a figure not edited is never rewritten.
// Made-up household.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { PropertySheet, AddPropertySheet, SoldCard } = await import('./Properties.jsx')
const { Toggle, Field } = await import('../components/ui.jsx')

const ELM = { id: 'elm-street', name: 'Elm Street', isRental: true, rentAmount: 1800, managementFee: 0, maintenanceReserve: '150', purchasePrice: 240000, notes: '' }
const bills = [{ key: 'elm-rent', name: 'Elm Street Rent', category: 'Elm Street', active: true }]
const onClose = vi.fn()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 6, 12))
  onClose.mockClear()
  ctx.current = { properties: [ELM], instances: [], templates: bills, saveProperty: vi.fn(), markPropertySold: vi.fn(),
    addProperty: vi.fn(() => null), setDormant: vi.fn() }
})
const sheet = (p = ELM) => mount(PropertySheet, { p, onClose })
const field = (s, label) => s.find((e) => e.type === Field && e.props.label === label).props.children[0]

describe('the property sheet', () => {
  it('a Save that changed nothing writes nothing, a 0 and a figure stored as text included', () => {
    const s = sheet()
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('focusing a field and leaving it untouched writes nothing; an edited figure is the only one written', () => {
    const s = sheet()
    field(s, 'Rent /mo').props.onChange({ target: { value: '1800' } })
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).not.toHaveBeenCalled()
    const t = sheet()
    field(t, 'Mgmt fee %').props.onChange({ target: { value: '' } })
    field(t, 'Purchase price').props.onChange({ target: { value: '250,000' } })
    t.button('Save').props.onClick()
    expect(ctx.current.saveProperty).toHaveBeenCalledWith('elm-street', { purchasePrice: 250000 })
  })

  it('a typed 0 is stored as 0', () => {
    const s = sheet()
    field(s, 'Rent /mo').props.onChange({ target: { value: '0' } })
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).toHaveBeenCalledWith('elm-street', { rentAmount: 0 })
  })

  it('a negative fee percentage or reserve is refused under its field: no Save, no Mark sold', () => {
    const s = sheet()
    field(s, 'Mgmt fee %').props.onChange({ target: { value: '-50' } })
    expect(textOf(s.tree)).toContain('A cost: type it without a minus sign.')
    expect(field(s, 'Mgmt fee %').props['aria-invalid']).toBe(true)
    expect(textOf(s.tree)).not.toContain('=')                           // nothing stray beside a field
    s.button('Save').props.onClick()
    s.button('Sold this property?').props.onClick()
    s.button('Mark sold').props.onClick()
    expect(ctx.current.saveProperty).not.toHaveBeenCalled()
    expect(ctx.current.markPropertySold).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    field(s, 'Mgmt fee %').props.onChange({ target: { value: '50' } })
    expect(textOf(s.tree)).not.toContain('without a minus sign')
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).toHaveBeenCalledWith('elm-street', { managementFeePct: 50 })
    const r = sheet({ ...ELM, id: 'elm-2' })
    field(r, 'Maint. reserve /mo').props.onChange({ target: { value: '-$1' } })
    expect(textOf(r.tree)).toContain('A cost: type it without a minus sign.')
  })

  it('"Sold this property?" asks the month and year, this month to start with, and says what will and will not change', () => {
    const s = sheet()
    expect(s.all((e) => e.type === 'select')).toHaveLength(0)
    s.button('Sold this property?').props.onClick()
    const sel = s.find((e) => e.type === 'select')
    expect(sel.props.value).toBe('2026-12')
    expect(sel.props.children[0].props.children).toBe('December 2026')
    expect(sel.props.children).toHaveLength(60)
    const words = textOf(s.tree)
    expect(words).toContain('Changes: from that month, Elm Street leaves the property list and the portfolio figures')
    expect(words).toContain('Stays as it is: its past months, its rent in Trends and on Missions, and its bills.')
  })

  it('Mark sold stores the month chosen, with no other change, once', () => {
    const s = sheet()
    s.button('Sold this property?').props.onClick()
    s.find((e) => e.type === 'select').props.onChange({ target: { value: '2026-9' } })
    s.button('Mark sold').props.onClick()
    s.button('Mark sold').props.onClick()
    expect(ctx.current.markPropertySold).toHaveBeenCalledTimes(1)
    expect(ctx.current.markPropertySold).toHaveBeenCalledWith(ELM, { year: 2026, month: 9 }, {})
    expect(onClose).toHaveBeenCalled()
  })

  it('this month when the month is left as it opened', () => {
    const s = sheet()
    s.button('Sold this property?').props.onClick()
    s.button('Mark sold').props.onClick()
    expect(ctx.current.markPropertySold).toHaveBeenCalledWith(ELM, { year: 2026, month: 12 }, {})
  })

  it('a figure typed before marking it sold is saved with it; an unreadable one stops both', () => {
    const s = sheet()
    field(s, 'Rent /mo').props.onChange({ target: { value: '1900' } })
    s.button('Sold this property?').props.onClick()
    s.button('Mark sold').props.onClick()
    expect(ctx.current.markPropertySold).toHaveBeenCalledWith(ELM, { year: 2026, month: 12 }, { rentAmount: 1900 })
    const t = sheet()
    field(t, 'Rent /mo').props.onChange({ target: { value: '19oo' } })
    t.button('Sold this property?').props.onClick()
    t.button('Mark sold').props.onClick()
    expect(ctx.current.markPropertySold).toHaveBeenCalledTimes(1)
  })

  it('Not now folds it away and writes nothing', () => {
    const s = sheet()
    s.button('Sold this property?').props.onClick()
    s.button('Not now').props.onClick()
    expect(s.all((e) => e.type === 'select')).toHaveLength(0)
    expect(ctx.current.markPropertySold).not.toHaveBeenCalled()
  })

  it('a sold property\'s sheet says when, and can be put back', () => {
    const sold = { ...ELM, soldAt: { year: 2026, month: 10 } }
    const s = sheet(sold)
    expect(textOf(s.tree)).toContain('Sold October 2026.')
    s.button('Not sold after all').props.onClick()
    expect(ctx.current.markPropertySold).toHaveBeenCalledWith(sold, null, {})
  })
})

describe('the + Add sheet', () => {
  const add = () => mount(AddPropertySheet, { open: true, onClose })
  const input = (s, label) => s.find((e) => e.type === Field && e.props.label === label).props.children[0]

  it('a rental to start with; the rent is optional and the due day is asked once a rent is typed', () => {
    const s = add()
    expect(s.find((e) => e.type === Toggle).props).toMatchObject({ checked: true, label: 'Rental property' })
    expect(s.all((e) => e.type === Field).map((f) => f.props.label)).toEqual(['Name', 'Rent /mo (optional)'])
    input(s, 'Rent /mo (optional)').props.onChange({ target: { value: '900' } })
    expect(s.all((e) => e.type === Field).map((f) => f.props.label)).toEqual(['Name', 'Rent /mo (optional)', 'Due day (1-31)'])
  })

  it('not a rental: only the name', () => {
    const s = add()
    s.find((e) => e.type === Toggle).props.onChange(false)
    expect(s.all((e) => e.type === Field).map((f) => f.props.label)).toEqual(['Name'])
  })

  it('Add hands the form over once and closes', () => {
    const s = add()
    input(s, 'Name').props.onChange({ target: { value: 'Birch Loft' } })
    input(s, 'Rent /mo (optional)').props.onChange({ target: { value: '900' } })
    input(s, 'Due day (1-31)').props.onChange({ target: { value: '4' } })
    s.button('Add').props.onClick()
    s.button('Add').props.onClick()
    expect(ctx.current.addProperty).toHaveBeenCalledTimes(1)
    expect(ctx.current.addProperty).toHaveBeenCalledWith({ name: 'Birch Loft', isRental: true, rent: '900', dueDay: '4' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('problems are said under their fields and the sheet stays open; typing clears one', () => {
    ctx.current.addProperty.mockImplementation(() => ({ name: 'taken', rent: 'zero' }))
    const s = add()
    s.button('Add').props.onClick()
    expect(onClose).not.toHaveBeenCalled()
    expect(textOf(s.tree)).toContain('A property of that name is already listed.')
    expect(textOf(s.tree)).toContain('Leave it blank if there is no rent yet.')
    input(s, 'Name').props.onChange({ target: { value: 'Birch' } })
    expect(textOf(s.tree)).not.toContain('A property of that name is already listed.')
    ctx.current.addProperty.mockImplementation(() => null)
    s.button('Add').props.onClick()
    expect(onClose).toHaveBeenCalled()
  })
})

describe('the + Add sheet: a name bills already use, and no connection', () => {
  const add = () => mount(AddPropertySheet, { open: true, onClose })
  const input = (s, label) => s.find((e) => e.type === Field && e.props.label === label).props.children[0]
  it('says before adding how many bills are filed under the name, and adds as usual', () => {
    ctx.current.templates = [...bills, { key: 'kids-club', name: 'Kids Club', category: 'Kids', active: true }, { key: 'kids-camp', name: 'Camp', category: 'Kids', active: false }]
    const s = add()
    input(s, 'Name').props.onChange({ target: { value: 'Kids' } })
    expect(textOf(s.tree)).toContain('2 bills are already filed under Kids. Their figures will count under this property.')
    const note = (x) => x.all((e) => e.type === 'p' && String(e.props.className).includes('text-amber-300'))
    expect(note(s).map((e) => e.props.children)).toEqual(['2 bills are already filed under Kids. Their figures will count under this property.'])
    input(s, 'Name').props.onChange({ target: { value: 'Kidsville' } })
    expect(textOf(s.tree)).not.toContain('already filed under')
    expect(note(s)).toHaveLength(0)                                    // no empty note either
    input(s, 'Name').props.onChange({ target: { value: 'Elm Street' } })
    expect(textOf(s.tree)).toContain('1 bill is already filed under Elm Street. Its figures will count under this property.')
    s.button('Add').props.onClick()
    expect(ctx.current.addProperty).toHaveBeenCalledWith({ name: 'Elm Street', isRental: true, rent: '', dueDay: '' })
  })
  it('a view not confirmed: the sheet says it needs a connection, stays open, and nothing was added', () => {
    ctx.current.addProperty.mockImplementation(() => ({ connection: 'unconfirmed' }))
    const s = add()
    input(s, 'Name').props.onChange({ target: { value: 'Maple Duplex' } })
    s.button('Add').props.onClick()
    expect(onClose).not.toHaveBeenCalled()
    expect(textOf(s.tree)).toContain('Adding a property needs a connection')
    expect(textOf(s.tree)).toContain('Nothing was added; try again with signal.')
    // N-1: space under it, as under a field, before Cancel and Add
    const room = s.all((e) => e.type === 'div' && e.props.className === 'mb-4' && textOf(e).startsWith('Adding a property needs a connection'))
    expect(room).toHaveLength(1)
    // tried again once the copy is confirmed
    ctx.current.addProperty.mockImplementation(() => null)
    s.button('Add').props.onClick()
    expect(onClose).toHaveBeenCalled()
  })
})

describe('the Sold card', () => {
  it('Make dormant makes that bill dormant through the usual change', () => {
    const sold = { ...ELM, soldAt: { year: 2026, month: 10 } }
    const c = mount(SoldCard, { p: sold, onEdit: () => {} })
    c.button('Make dormant').props.onClick()
    expect(ctx.current.setDormant).toHaveBeenCalledWith(bills[0], true)
  })
})

describe('the sheet takes no input of its own when only opened', () => {
  it('opening the sheets calls nothing that writes', () => {
    sheet(); mount(AddPropertySheet, { open: true, onClose }); mount(AddPropertySheet, { open: false, onClose })
    for (const f of ['saveProperty', 'markPropertySold', 'addProperty', 'setDormant']) expect(ctx.current[f]).not.toHaveBeenCalled()
  })
})

// Sheets keep unsaved typing aside between openings (lib/drafts.js): each test starts with none.
import { beforeEach as startEach } from 'vitest'
import { _clearDrafts } from '../lib/drafts.js'
startEach(() => _clearDrafts())
