// T3, "keep the draft", sheet by sheet: what each sheet says when it opens, when
// it keeps a draft and when it does not. In every sheet that takes typing:
//   opened fresh it says nothing;
//   opened and left untouched it keeps nothing;
//   typed in and left by back, it opens on the typing and says so ("back");
//   "Start over" puts the saved figures back, says nothing more and keeps nothing;
//   a sheet for something saved drops its draft and says so ("stale") when the
//   saved figures under it changed since; a sheet for something new never does.
// Made-up household.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('./DataContext', () => ({ useData: () => ctx.current }))
vi.mock('./useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { mount } = await import('../testing/mountForm.js')
const draftsModule = await import('./drafts.js')
const { _clearDrafts, _draftKeys } = draftsModule
const { DraftBack } = await import('../components/DraftBack.jsx')
const { AmountEditor, TextInput } = await import('../components/ui.jsx')
const { EditInstanceSheet } = await import('../components/EditInstanceSheet.jsx')
const { OneOffSheet } = await import('../components/AddOneOff.jsx')
const { BalancesSheet } = await import('../components/Balances.jsx')
const { accountsOf } = await import('./balances.js')
const { TemplateSheet } = await import('../views/Templates.jsx')
const { PropertySheet, AddPropertySheet } = await import('../views/Properties.jsx')
const { MissionSheet } = await import('../views/Projections.jsx')

const power = { key: 'electric', name: 'Electric Co-op', type: 'Expense', category: 'Bill', active: true, frequency: 'monthly', dueDay: 17, amount: -138, autopay: false }
const hoa = { key: 'harbor-hoa', name: 'Harbor Flat HOA', type: 'Expense', category: 'Harbor Flat', active: true }
const dec = { id: 'harbor-hoa_2026-12', templateKey: 'harbor-hoa', year: 2026, month: 12, seq: 1, name: 'Harbor Flat HOA',
  category: 'Harbor Flat', type: 'Expense', amount: -210, paid: false, dueDay: 20, notes: '' }
const bal = (key, amount, estimated) => ({ id: `${key}_2026-12`, templateKey: key, year: 2026, month: 12, name: `${key.toUpperCase()} CHECKING BALANCE`, type: 'Balance', category: 'Balance', amount, estimated })
const cedar = bal('cedar', 4638, true), larkspur = bal('larkspur', 15632, true)
const ELM = { id: 'elm-street', name: 'Elm Street', isRental: true, rentAmount: 1800, managementFee: 0, maintenanceReserve: 150, notes: '' }
const ROOF = { id: 'roof-fund', description: 'Roof fund', targetAmount: -12000, targetDate: { year: 2027, month: 6 } }
const TODAY = { y: 2026, m: 12, day: 6 }

beforeEach(() => {
  _clearDrafts()
  globalThis.document = { body: { style: {} }, activeElement: null }
  ctx.current = { templates: [power], instances: [dec, cedar, larkspur], properties: [ELM], templateFor: () => hoa,
    updateInstance: vi.fn(), deleteInstance: vi.fn(), addAdhoc: vi.fn(), saveTemplate: vi.fn(), addTemplate: vi.fn(),
    saveProperty: vi.fn(), markPropertySold: vi.fn(), addProperty: vi.fn(() => null), saveBalances: vi.fn(),
    addMission: vi.fn(), saveMission: vi.fn(), deleteMission: vi.fn() }
})

const said = (s) => s.find((e) => e.type === DraftBack)?.props.show
const startOver = (s) => s.find((e) => e.type === DraftBack).props.onStartOver()
const amountEditor = (s) => s.all((e) => e.type === AmountEditor)[0]
const textIn = (s, pick) => s.all((e) => e.type === TextInput || e.type === 'input').find(pick)

// Each sheet: how it is drawn open (with what it shows, `x`) and closed, how a
// figure is typed into it, and (for a saved thing) how it looks changed elsewhere.
const SHEETS = [
  { name: "a bill's month", saved: dec, changed: [{ ...dec, paid: true }, { ...dec, amount: -230 }, { ...dec, notes: 'gate fee' }, { ...dec, dueDay: 21 }],
    props: (x) => ({ inst: x, onClose: vi.fn(), onEditTemplate: vi.fn() }), shut: { inst: null },
    type: (s) => amountEditor(s).props.onType('225') },
  { name: 'a one-off', props: () => ({ open: true, onClose: vi.fn(), y: 2026, m: 12, defaultDay: '6', addOneOff: vi.fn() }), shut: { open: false },
    type: (s) => textIn(s, (e) => e.props['data-sum'] === '').props.onChange({ target: { value: '40+2.5' } }) },
  { name: 'a recurring bill', saved: power, changed: [{ ...power, amount: -150 }, { ...power, dueDay: 18 }],
    props: (x) => ({ t: x, onClose: vi.fn() }), shut: { t: null },
    type: (s) => amountEditor(s).props.onType('150') },
  { name: 'a new account or bill', props: () => ({ isNew: true, open: true, onClose: vi.fn() }), shut: { open: false },
    type: (s) => amountEditor(s).props.onType('150') },
  { name: 'a property', saved: ELM, changed: [{ ...ELM, rentAmount: 1900 }, { ...ELM, notes: 'new roof' }],
    props: (x) => ({ p: x, onClose: vi.fn() }), shut: { p: null },
    type: (s) => textIn(s, (e) => String(e.props.value) === '1800').props.onChange({ target: { value: '1850' } }) },
  // the fee percentage is kept, put back and dropped as the other figures are (Harbor-style made-up figures)
  { name: "a property's fee percentage", saved: { ...ELM, managementFeePct: 8 }, changed: [{ ...ELM, managementFeePct: 9 }, { ...ELM, managementFeePct: null }],
    props: (x) => ({ p: x, onClose: vi.fn() }), shut: { p: null },
    type: (s) => textIn(s, (e) => String(e.props.value) === '8').props.onChange({ target: { value: '9.5' } }) },
  { name: 'a new property', props: () => ({ open: true, onClose: vi.fn() }), shut: { open: false },
    type: (s) => textIn(s, (e) => e.props.placeholder === 'e.g. Maple Duplex').props.onChange({ target: { value: 'Birch Court' } }) },
  { name: 'a mission', saved: ROOF, changed: [{ ...ROOF, targetAmount: -15000 }, { ...ROOF, targetDate: { year: 2027, month: 9 } }],
    props: (x) => ({ g: x, open: false, onClose: vi.fn(), today: TODAY }), shut: { g: null },
    type: (s) => amountEditor(s).props.onType('13000') },
  { name: 'a new mission', props: () => ({ g: null, open: true, onClose: vi.fn(), today: TODAY }), shut: { open: false },
    type: (s) => amountEditor(s).props.onType('12000') },
  { name: 'balances on the 1st', saved: [cedar, larkspur], changed: [[{ ...cedar, amount: 4700 }, larkspur], [cedar, { ...larkspur, estimated: false }]],
    props: (x) => ({ open: true, onClose: vi.fn(), accounts: accountsOf(x), y: 2026, m: 12, note: null }), shut: { open: false },
    type: (s) => s.all((e) => e.type === 'input')[0].props.onChange({ target: { value: '4700' } }) },
]
const COMPONENT = {
  "a bill's month": EditInstanceSheet, 'a one-off': OneOffSheet, 'a recurring bill': TemplateSheet, 'a new account or bill': TemplateSheet,
  'a property': PropertySheet, "a property's fee percentage": PropertySheet, 'a new property': AddPropertySheet, 'a mission': MissionSheet, 'a new mission': MissionSheet, 'balances on the 1st': BalancesSheet,
}
const drive = (sh) => {
  const props = sh.props(sh.saved)
  const s = mount(COMPONENT[sh.name], props)
  return {
    s,
    close: () => s.rerender({ ...props, ...sh.shut }),
    open: (x = sh.saved) => s.rerender({ ...sh.props(x), onClose: props.onClose, ...(sh.name === 'a mission' || sh.name === "a bill's month" ? { onEditTemplate: props.onEditTemplate } : {}) }),
  }
}

describe.each(SHEETS)('$name', (sh) => {
  it('opened fresh, says nothing', () => {
    const d = drive(sh)
    expect(said(d.s)).toBe(false)
  })
  it('opened and left untouched, keeps nothing and says nothing next time', () => {
    const d = drive(sh)
    d.close()
    expect(_draftKeys()).toEqual([])
    d.open()
    expect(said(d.s)).toBe(false)
  })
  it('typed in and left by back, opens on the typing and says so; "Start over" goes back to the saved figures and keeps nothing', () => {
    const d = drive(sh)
    sh.type(d.s)
    d.close()
    expect(_draftKeys()).toHaveLength(1)
    d.open()
    expect(said(d.s)).toBe('back')
    startOver(d.s)
    d.s.rerender()
    expect(said(d.s)).toBe(false)
    expect(_draftKeys()).toEqual([])
    d.close(); d.open()
    expect(said(d.s)).toBe(false)
  })
  if (sh.changed) {
    it.each(sh.changed.map((c, i) => [i + 1, c]))('saved figures changed elsewhere since (case %i): the draft is dropped and the sheet says so', (_, now) => {
      const d = drive(sh)
      sh.type(d.s)
      d.close()
      d.open(now)
      expect(said(d.s)).toBe('stale')
      expect(_draftKeys()).toEqual([])
      d.close(); d.open(now)
      expect(said(d.s)).toBe(false)
    })
  }
})

describe("a bill's month opens on what is saved", () => {
  it('its note included', () => {
    const s = mount(EditInstanceSheet, { inst: { ...dec, notes: 'gate code' }, onClose: vi.fn(), onEditTemplate: vi.fn() })
    expect(textIn(s, (e) => e.props.placeholder === 'optional').props.value).toBe('gate code')
  })
})

describe('balances on the 1st, ticks', () => {
  const open = () => mount(BalancesSheet, { open: true, onClose: vi.fn(), accounts: accountsOf([cedar, larkspur, bal('pine', 2071, false)]), y: 2026, m: 12, note: null })
  const ticks = (s) => s.all((e) => e.type === 'button' && e.props.role === 'checkbox')
  const inputs = (s) => s.all((e) => e.type === 'input')
  it('a starred figure starts unticked, and only a tick ticks it', () => {
    const s = open()
    expect(ticks(s).map((t) => t.props['aria-checked'])).toEqual([false, false])
    ticks(s)[0].props.onClick({ preventDefault() {} })
    expect(ticks(s).map((t) => t.props['aria-checked'])).toEqual([true, false])
  })
  it('a starred figure is shown as a guess until it is ticked or typed', () => {
    const s = open()
    const guess = () => inputs(s).map((i) => /italic/.test(i.props.className))
    expect(guess()).toEqual([true, true, false])
    ticks(s)[0].props.onClick({ preventDefault() {} })
    inputs(s)[1].props.onChange({ target: { value: '15700' } })
    expect(guess()).toEqual([false, false, false])
  })
  it('the keyboard goes to the next figure, and is done after the last', () => {
    expect(inputs(open()).map((i) => i.props.enterKeyHint)).toEqual(['next', 'next', 'done'])
  })
})

describe("a bill's month: deleting its entry", () => {
  const strings = (s) => s.all(() => true).flatMap((e) => [e.props?.children].flat(3)).filter((c) => typeof c === 'string')
  it('a one-off entry deleted after typing: deleted, the sheet closes, nothing is kept aside', () => {
    const onClose = vi.fn()
    const oneoff = { ...dec, id: 'oneoff_2026-12_1', adhoc: true, templateKey: null, name: 'Gate fob' }
    const s = mount(EditInstanceSheet, { inst: oneoff, onClose, onEditTemplate: vi.fn() })
    amountEditor(s).props.onType('25')
    expect(strings(s).filter((t) => /^=/.test(t))).toEqual([])
    s.button('Delete this one-off entry').props.onClick()
    expect(ctx.current.deleteInstance).toHaveBeenCalledWith(oneoff)
    expect(onClose).toHaveBeenCalledTimes(1)
    s.rerender({ inst: null, onClose, onEditTemplate: vi.fn() })
    expect(_draftKeys()).toEqual([])
  })
  it("a dormant bill's leftover entry removed after typing: the same", () => {
    const onClose = vi.fn()
    ctx.current.templateFor = () => ({ ...hoa, active: false })
    const s = mount(EditInstanceSheet, { inst: dec, onClose, onEditTemplate: vi.fn() })
    amountEditor(s).props.onType('225')
    expect(strings(s).filter((t) => /^=/.test(t))).toEqual([])
    s.button("This bill is dormant. Remove this month's entry").props.onClick()
    expect(ctx.current.deleteInstance).toHaveBeenCalledWith(dec)
    expect(onClose).toHaveBeenCalledTimes(1)
    s.rerender({ inst: null, onClose, onEditTemplate: vi.fn() })
    expect(_draftKeys()).toEqual([])
  })
})

describe('what the sheet says', () => {
  it('"back": the typing is back and not saved, with Start over; "stale": it was not kept; otherwise nothing', async () => {
    const { renderToString } = await import('react-dom/server')
    const back = renderToString(DraftBack({ show: 'back', onStartOver() {} }))
    expect(back).toContain('What you typed here last time is back. It is not saved yet.')
    expect(back).toContain('Start over')
    const stale = renderToString(DraftBack({ show: 'stale', onStartOver() {} }))
    expect(stale).toContain('What you typed here last time was not kept: this was changed since. The saved figures are shown.')
    expect(stale).not.toContain('Start over')
    expect(DraftBack({ show: false, onStartOver() {} })).toBe(null)
  })
})

describe("a transfer's month: the direction is part of what is typed", () => {
  const xfer = { id: 'savings-transfer_2026-12', templateKey: 'savings-transfer', year: 2026, month: 12, seq: 1, name: 'Savings Transfer',
    category: 'Transfer', type: 'Transfer', amount: -430, paid: false, dueDay: 3, notes: '' }
  const tpl = { key: 'savings-transfer', name: 'Savings Transfer', type: 'Transfer', category: 'Transfer', active: true }
  const dirChoice = (s) => s.all((e) => typeof e.props?.onChange === 'function' && (e.props.value === 'to' || e.props.value === 'from'))[0]
  it('opened and left untouched, a transfer keeps nothing; with its direction turned, it keeps that', () => {
    ctx.current.templateFor = () => tpl
    const onClose = vi.fn()
    const s = mount(EditInstanceSheet, { inst: xfer, onClose, onEditTemplate: vi.fn() })
    expect(dirChoice(s).props.value).toBe('to')
    s.rerender({ inst: null, onClose, onEditTemplate: vi.fn() })
    expect(_draftKeys()).toEqual([])
    s.rerender({ inst: xfer, onClose, onEditTemplate: vi.fn() })
    const c = dirChoice(s)
    c.props.onChange(typeof c.type === 'string' ? { target: { value: 'from' } } : 'from')
    s.rerender({ inst: null, onClose, onEditTemplate: vi.fn() })
    expect(_draftKeys()).toEqual(['row:savings-transfer_2026-12'])
    s.rerender({ inst: xfer, onClose, onEditTemplate: vi.fn() })
    expect(dirChoice(s).props.value).toBe('from')
    expect(said(s)).toBe('back')
  })
})

describe('a transfer out of savings', () => {
  it('opens saying so, and left untouched keeps nothing', () => {
    ctx.current.templateFor = () => ({ key: 'savings-transfer', name: 'Savings Transfer', type: 'Transfer', category: 'Transfer', active: true })
    const back = { id: 'savings-transfer_2026-12', templateKey: 'savings-transfer', year: 2026, month: 12, seq: 1, name: 'Savings Transfer',
      category: 'Transfer', type: 'Transfer', amount: 430, paid: false, dueDay: 3, notes: '' }
    const onClose = vi.fn()
    const s = mount(EditInstanceSheet, { inst: back, onClose, onEditTemplate: vi.fn() })
    const dir = s.all((e) => typeof e.props?.onChange === 'function' && (e.props.value === 'to' || e.props.value === 'from'))[0]
    expect(dir.props.value).toBe('from')
    s.rerender({ inst: null, onClose, onEditTemplate: vi.fn() })
    expect(_draftKeys()).toEqual([])
  })
})

describe('the keeping itself (useKeepDraft)', () => {
  const { useKeepDraft } = draftsModule
  const Probe = ({ k, open, value, changed }) => { const finish = useKeepDraft(k, open, value, changed, 'base'); return { type: 'probe', props: { finish } } }
  it('keeps nothing on the first draw after opening (the sheet has not taken its figures yet), then keeps each change', () => {
    const s = mount(Probe, { k: 'row:a', open: true, value: 'x', changed: true })
    expect(_draftKeys()).toEqual([])
    s.rerender({ k: 'row:a', open: true, value: 'y', changed: true })
    expect(draftsModule.takeDraft('row:a', 'base')).toEqual({ value: 'y', stale: false })
  })
  it('after Save or Cancel (finish) keeps nothing more in that opening; opened again it keeps again', () => {
    const s = mount(Probe, { k: 'row:a', open: true, value: 'x', changed: true })
    s.rerender({ k: 'row:a', open: true, value: 'y', changed: true })
    s.find((e) => e.type === 'probe').props.finish()
    expect(_draftKeys()).toEqual([])
    s.rerender({ k: 'row:a', open: true, value: 'z', changed: true })
    expect(_draftKeys()).toEqual([])
    s.rerender({ k: 'row:a', open: false, value: 'z', changed: true })
    s.rerender({ k: 'row:a', open: true, value: 'z', changed: true })
    expect(_draftKeys()).toEqual([])
    s.rerender({ k: 'row:a', open: true, value: 'w', changed: true })
    expect(draftsModule.takeDraft('row:a', 'base').value).toBe('w')
  })
  it('turned to another thing while open, skips the first draw for that thing too', () => {
    const s = mount(Probe, { k: 'row:a', open: true, value: 'x', changed: true })
    s.rerender({ k: 'row:a', open: true, value: 'y', changed: true })
    s.rerender({ k: 'row:b', open: true, value: 'y', changed: true })
    expect(_draftKeys()).toEqual(['row:a'])
  })
  it('given back, a draft is not called stale', () => {
    const s = mount(Probe, { k: 'row:a', open: true, value: 'x', changed: true })
    s.rerender({ k: 'row:a', open: true, value: 'y', changed: true })
    expect(draftsModule.takeDraft('row:a', 'base').stale).toBe(false)
  })
})

describe('balances on the 1st, a starred zero', () => {
  it('its tick is labelled with the figure it records', () => {
    const s = mount(BalancesSheet, { open: true, onClose: vi.fn(), accounts: accountsOf([bal('birch', 0, true)]), y: 2026, m: 12, note: null })
    expect(s.find((e) => e.type === 'button' && e.props.role === 'checkbox').props['aria-label']).toBe('BIRCH: $0 matches the bank')
  })
})
