// T3, option "keep the draft": what was typed into a sheet and not saved is
// kept aside when the sheet closes any way but Save or Cancel (back, a tap
// beside it, a link to another screen), and is back, with "Start over", when
// the same sheet opens again. In memory only; nothing is stored. Made-up household.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('./DataContext', () => ({ useData: () => ctx.current }))
vi.mock('./useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { mount } = await import('../testing/mountForm.js')
const { _clearDrafts, _draftKeys } = await import('./drafts.js')
const { PropertySheet } = await import('../views/Properties.jsx')
const { EditInstanceSheet } = await import('../components/EditInstanceSheet.jsx')
const { DraftBack } = await import('../components/DraftBack.jsx')
const { AmountEditor, TextInput } = await import('../components/ui.jsx')
const { BalancesSheet } = await import('../components/Balances.jsx')
const { accountsOf } = await import('./balances.js')

const ELM = { id: 'elm-street', name: 'Elm Street', isRental: true, rentAmount: 1800, managementFee: 0, maintenanceReserve: 150, notes: '' }
const ORCH = { id: 'orchard-lane', name: 'Orchard Lane', isRental: true, rentAmount: 1500, managementFee: 0, maintenanceReserve: 100, notes: '' }
const hoa = { key: 'harbor-hoa', name: 'Harbor Flat HOA', type: 'Expense', category: 'Harbor Flat', active: true }
const dec = { id: 'harbor-hoa_2026-12', templateKey: 'harbor-hoa', year: 2026, month: 12, seq: 1, name: 'Harbor Flat HOA',
  category: 'Harbor Flat', type: 'Expense', amount: -210, paid: false, dueDay: 20, notes: '' }

beforeEach(() => {
  _clearDrafts()
  ctx.current = { saveProperty: vi.fn(), markPropertySold: vi.fn(), instances: [dec], templateFor: () => hoa,
    updateInstance: vi.fn(), deleteInstance: vi.fn(), addAdhoc: vi.fn() }
})

const rent = (s) => s.all((e) => e.type === TextInput).find((e) => e.props.placeholder === '—' && String(e.props.value).startsWith('1'))
const typeRent = (s, v) => rent(s).props.onChange({ target: { value: v } })
const told = (s) => s.find((e) => e.type === DraftBack).props.show === 'back'
const sheet = (p) => { const onClose = vi.fn(); const s = mount(PropertySheet, { p, onClose }); return { s, onClose, close: () => s.rerender({ p: null, onClose }), open: (q = p) => s.rerender({ p: q, onClose }) } }

describe('a property sheet', () => {
  it('closed by back with a figure typed: opened again, the figure is back and it says so', () => {
    const x = sheet(ELM)
    typeRent(x.s, '1850')
    x.close()
    x.open()
    expect(rent(x.s).props.value).toBe('1850')
    expect(told(x.s)).toBe(true)
  })
  it('"Start over" puts it back to what is saved and forgets the draft', () => {
    const x = sheet(ELM)
    typeRent(x.s, '1850'); x.close(); x.open()
    x.s.find((e) => e.type === DraftBack).props.onStartOver()
    expect(rent(x.s).props.value).toBe(1800)
    expect(told(x.s)).toBe(false)
    x.close(); x.open()
    expect(rent(x.s).props.value).toBe(1800)
  })
  it('Cancel throws it away, as it says', () => {
    const x = sheet(ELM)
    typeRent(x.s, '1850')
    x.s.button('Cancel').props.onClick()
    expect(x.onClose).toHaveBeenCalledTimes(1)
    x.close(); x.open()
    expect(rent(x.s).props.value).toBe(1800)
    expect(told(x.s)).toBe(false)
  })
  it('Save writes it and keeps nothing aside', () => {
    const x = sheet(ELM)
    typeRent(x.s, '1850')
    x.s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).toHaveBeenCalledTimes(1)
    expect(_draftKeys()).toEqual([])
  })
  it('a draft belongs to its own property; one opened unchanged keeps none', () => {
    const x = sheet(ELM)
    typeRent(x.s, '1850'); x.close(); x.open(ORCH)
    expect(rent(x.s).props.value).toBe(1500)
    expect(told(x.s)).toBe(false)
    expect(_draftKeys()).toEqual(['prop:elm-street'])
  })
})

describe('a bill\'s month (row sheet)', () => {
  it('a figure typed and not yet left survives the "Edit recurring bill" link', () => {
    const onClose = vi.fn(), onEditTemplate = vi.fn()
    const s = mount(EditInstanceSheet, { inst: dec, onClose, onEditTemplate })
    s.find((e) => e.type === AmountEditor).props.onType('225')
    s.button('Edit recurring bill (all future months) →').props.onClick()
    expect(onEditTemplate).toHaveBeenCalledWith('harbor-hoa')
    s.rerender({ inst: null, onClose, onEditTemplate })
    s.rerender({ inst: dec, onClose, onEditTemplate })
    expect(s.find((e) => e.type === AmountEditor).props.value).toBe('225')
    expect(told(s)).toBe(true)
    s.button('Save').props.onClick()
    expect(ctx.current.updateInstance).toHaveBeenCalledWith(dec, expect.objectContaining({ amount: 225 }))
    expect(_draftKeys()).toEqual([])
  })
})

describe('the bill sheet', () => {
  it('a usual amount typed and not yet left survives back', async () => {
    const { TemplateSheet } = await import('../views/Templates.jsx')
    const power = { key: 'electric', name: 'Electric Co-op', type: 'Expense', category: 'Bill', active: true, frequency: 'monthly', dueDay: 17, amount: -138, autopay: false }
    ctx.current = { ...ctx.current, templates: [power], instances: [], saveTemplate: vi.fn(), addTemplate: vi.fn() }
    const onClose = vi.fn()
    const s = mount(TemplateSheet, { t: power, onClose })
    s.all((e) => e.type === AmountEditor)[0].props.onType('150')
    s.rerender({ t: null, onClose })
    s.rerender({ t: power, onClose })
    expect(s.all((e) => e.type === AmountEditor)[0].props.value).toBe('150')
    expect(told(s)).toBe(true)
  })
})

describe('a draft and what is saved', () => {
  const said = (s) => s.find((e) => e.type === DraftBack).props.show
  const writes = () => ['updateInstance', 'deleteInstance', 'addAdhoc', 'saveProperty', 'markPropertySold', 'saveBalances']
    .reduce((n, k) => n + (ctx.current[k]?.mock?.calls.length ?? 0), 0)
  const row = (inst) => { const onClose = vi.fn(), onEditTemplate = vi.fn(); const s = mount(EditInstanceSheet, { inst, onClose, onEditTemplate }); return { s, to: (i) => s.rerender({ inst: i, onClose, onEditTemplate }) } }
  const typeAmount = (s, v) => s.find((e) => e.type === AmountEditor).props.onType(v)

  it('a row paid elsewhere since: the draft is dropped, the saved figures are shown, and the sheet says so', () => {
    const r = row(dec)
    typeAmount(r.s, '225'); r.to(null)
    r.to({ ...dec, paid: true })
    expect(r.s.find((e) => e.type === AmountEditor).props.value).toBe('210')
    expect(said(r.s)).toBe('stale')
    expect(_draftKeys()).toEqual([])
    r.to(null); r.to({ ...dec, paid: true })
    expect(said(r.s)).toBe(false)
  })
  it('a row whose amount was edited elsewhere since: the same', () => {
    const r = row(dec)
    typeAmount(r.s, '225'); r.to(null)
    r.to({ ...dec, amount: -230 })
    expect(r.s.find((e) => e.type === AmountEditor).props.value).toBe('230')
    expect(said(r.s)).toBe('stale')
  })
  it('a draft never goes to another month of the same bill, nor another bill', () => {
    const r = row(dec)
    typeAmount(r.s, '225'); r.to(null)
    r.to({ ...dec, id: 'harbor-hoa_2027-01', month: 1, year: 2027 })
    expect(r.s.find((e) => e.type === AmountEditor).props.value).toBe('210')
    expect(said(r.s)).toBe(false)
    r.to(null)
    r.to({ ...dec, id: 'garden-water_2026-12', templateKey: 'garden-water', name: 'Garden Water' })
    expect(said(r.s)).toBe(false)
    r.to(null); r.to(dec)
    expect(r.s.find((e) => e.type === AmountEditor).props.value).toBe('225')
    expect(_draftKeys()).toEqual(['row:harbor-hoa_2026-12'])
  })
  it('keeping, giving back, starting over and dropping a draft write nothing', () => {
    const r = row(dec)
    typeAmount(r.s, '225'); r.to(null); r.to(dec)
    r.s.find((e) => e.type === DraftBack).props.onStartOver()
    typeAmount(r.s, '230'); r.to(null); r.to(dec)
    r.s.button('Cancel').props.onClick()
    r.to(null); r.to({ ...dec, notes: 'gate fee' })
    expect(writes()).toBe(0)
  })
})

describe('balances on the 1st', () => {
  const bal = (key, amount, estimated) => ({ id: `${key}_2026-12`, templateKey: key, year: 2026, month: 12, name: `${key.toUpperCase()} CHECKING BALANCE`, type: 'Balance', amount, estimated })
  const rows = [bal('cedar', 4638, true), bal('larkspur', 15632, true)]
  const sheet = (rs) => { ctx.current = { ...ctx.current, templates: [], instances: rs, saveBalances: vi.fn() }; const onClose = vi.fn()
    const s = mount(BalancesSheet, { open: true, onClose, accounts: accountsOf(rs), y: 2026, m: 12, note: null })
    return { s, re: (o, r2 = rs) => s.rerender({ open: o, onClose, accounts: accountsOf(r2), y: 2026, m: 12, note: null }) } }
  const ticks = (s) => s.all((e) => e.type === 'button' && e.props.role === 'checkbox')
  it('a tick and a typed figure come back together; Save then writes just those', () => {
    const b = sheet(rows)
    ticks(b.s)[1].props.onClick({ preventDefault() {} })
    b.s.all((e) => e.type === 'input')[0].props.onChange({ target: { value: '4700' } })
    b.re(false); b.re(true)
    expect(b.s.all((e) => e.type === 'input')[0].props.value).toBe('4700')
    expect(ticks(b.s)[0].props['aria-checked']).toBe(true)
    b.s.button('Save balances').props.onClick()
    expect(ctx.current.saveBalances).toHaveBeenCalledWith([
      { id: 'cedar_2026-12', patch: { amount: 4700, estimated: false, userOverride: true } },
      { id: 'larkspur_2026-12', patch: { estimated: false, userOverride: true } }])
  })
  it('a balance recorded elsewhere since: the draft is dropped and the sheet says so', () => {
    const b = sheet(rows)
    ticks(b.s)[1].props.onClick({ preventDefault() {} })
    b.re(false)
    const now = [rows[0], { ...rows[1], estimated: false }]
    b.re(true, now)
    expect(b.s.find((e) => e.type === DraftBack).props.show).toBe('stale')
    expect(ticks(b.s)).toHaveLength(1)
    expect(ctx.current.saveBalances).not.toHaveBeenCalled()
  })
})
