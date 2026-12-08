// "This is a debt payment" on a bill's sheet, and the DEBT mark on Bills & Income:
// where the switch is offered, the line under it, what a save hands over in each
// case (nothing when the switch was not changed), the unsaved-change guard and
// the kept draft. What reaches the store is DataContext.debt.test.js. Made-up
// household.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToString } from 'react-dom/server'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { Templates, TemplateSheet } = await import('./Templates.jsx')
const { Toggle } = await import('../components/ui.jsx')
const { DraftBack } = await import('../components/DraftBack.jsx')
const { _clearDrafts, _draftKeys } = await import('../lib/drafts.js')

const tpl = (key, name, type, extra = {}) => ({ key, name, type, category: 'Bill', active: true, frequency: 'monthly', dueDay: 9, amount: -100, ...extra })
const loan = tpl('truck-loan', 'TRUCK LOAN', 'Expense', { amount: -450, category: 'Auto' })
const marked = tpl('home-mortgage', 'HOME MORTGAGE', 'Expense', { amount: -1400, category: 'Home', debtPayment: true })
const card = tpl('orchard-visa', 'ORCHARD VISA', 'Expense', { category: 'Credit Card', amount: -600 })
const pay = tpl('paycheck', 'PAYCHECK', 'Income', { amount: 5000, category: 'Income' })
const save = tpl('to-savings', 'TO SAVINGS', 'Transfer', { amount: -300, category: 'Transfer' })
const chk = tpl('chk', 'MAIN CHECKING BALANCE', 'Balance', { category: 'Balance', amount: 0, accountKind: 'checking' })
const ALL = [loan, marked, card, pay, save, chk]

const LABEL = 'This is a debt payment'
const LINE = 'For a loan, a mortgage, a car payment or a card you are paying down: Trends shows the share of income these take. A card paid in full each month is not debt.'
const onClose = vi.fn()
beforeEach(() => {
  _clearDrafts()
  onClose.mockClear()
  globalThis.document = { body: { style: {} }, activeElement: null }
  ctx.current = { templates: ALL, instances: [], saveTemplate: vi.fn(), addTemplate: vi.fn(), setDormant: vi.fn() }
})
const open = (props) => mount(TemplateSheet, { onClose, ...props })
const sw = (s) => s.all((e) => e.type === Toggle && e.props.label === LABEL)[0]
const typeSelect = (s) => s.all((e) => e.type === 'select')[0]
const saved = () => ctx.current.saveTemplate.mock.calls.map((c) => c[1])
const added = () => ctx.current.addTemplate.mock.calls.map((c) => c[0])

describe('where the switch is offered', () => {
  it('on a bill money goes out on, a card included, with its one line under it', () => {
    for (const t of [loan, marked, card]) {
      const s = open({ t })
      expect(sw(s)).toBeTruthy()
      expect(textOf(s.tree).replace(/\s+/g, ' ')).toContain(LINE)
    }
    expect(sw(open({ t: marked })).props.checked).toBe(true)
    expect(sw(open({ t: loan })).props.checked).toBe(false)
  })
  it('never on income, a transfer, a balance account, or a bill filed under Transfer (read as a transfer everywhere)', () => {
    const filedAsTransfer = tpl('move', 'MOVE TO BROKERAGE', 'Expense', { category: 'Transfer', amount: -200 })
    for (const t of [pay, save, chk, filedAsTransfer]) {
      const s = open({ t })
      expect(sw(s)).toBeUndefined()
      expect(textOf(s.tree)).not.toContain('A card paid in full')
    }
  })
  it('on a new item while it is an Expense; gone when it becomes income, a transfer or an account', () => {
    const s = open({ isNew: true, open: true })
    expect(sw(s)).toBeTruthy()
    for (const type of ['Income', 'Transfer', 'Account']) {
      typeSelect(s).props.onChange({ target: { value: type } })
      expect(sw(s)).toBeUndefined()
    }
    typeSelect(s).props.onChange({ target: { value: 'Expense' } })
    expect(sw(s)).toBeTruthy()
  })
  it('follows a change of type on a saved bill before saving', () => {
    const s = open({ t: loan })
    typeSelect(s).props.onChange({ target: { value: 'Income' } })
    expect(sw(s)).toBeUndefined()
  })
  it('is the shared switch: a 44 px button with role switch, and its line is 12 px text', () => {
    const h = renderToString(<Toggle checked={false} onChange={() => {}} label={LABEL} />)
    expect(h).toMatch(/<button type="button" role="switch" aria-checked="false" class="[^"]*min-h-11/)
    const s = open({ t: loan })
    const line = s.find((e) => e.type === 'p' && textOf(e).includes('A card paid in full'))
    expect(line.props.className).toContain('text-xs')
  })
})

describe('what a save hands over', () => {
  it('a bill saved without touching the switch: no debtPayment in the fields, marked or not', async () => {
    for (const t of [loan, marked]) {
      ctx.current.saveTemplate.mockClear()
      const s = open({ t })
      s.find((e) => e.type === Toggle && e.props.label === 'Autopay').props.onChange(true)
      await s.button('Save').props.onClick()
      expect(saved()).toHaveLength(1)
      expect('debtPayment' in saved()[0]).toBe(false)
    }
  })
  it('switched on and saved: debtPayment true', async () => {
    const s = open({ t: loan })
    sw(s).props.onChange(true)
    await s.button('Save').props.onClick()
    expect(saved()[0].debtPayment).toBe(true)
    expect(onClose).toHaveBeenCalled()
  })
  it('a marked bill switched off and saved: debtPayment false (the store removes the field)', async () => {
    const s = open({ t: marked })
    sw(s).props.onChange(false)
    await s.button('Save').props.onClick()
    expect(saved()[0].debtPayment).toBe(false)
  })
  it('switched on then off again before saving is no change: nothing about it is handed over', async () => {
    const s = open({ t: loan })
    sw(s).props.onChange(true)
    sw(s).props.onChange(false)
    expect(s.tree.props.dirty).toBe(false)
    await s.button('Save').props.onClick()
    expect('debtPayment' in saved()[0]).toBe(false)
  })
  it('a marked bill that stops being one money goes out on loses the mark', async () => {
    const s = open({ t: marked })
    typeSelect(s).props.onChange({ target: { value: 'Income' } })
    await s.button('Save').props.onClick()
    expect(saved()[0]).toMatchObject({ type: 'Income', debtPayment: false })
  })
  it('a new bill left off is written exactly as before, with no field; switched on, with debtPayment true', async () => {
    let s = open({ isNew: true, open: true })
    await s.button('Create').props.onClick()
    expect('debtPayment' in added()[0]).toBe(false)
    s = open({ isNew: true, open: true })
    sw(s).props.onChange(true)
    await s.button('Create').props.onClick()
    expect(added()[1].debtPayment).toBe(true)
  })
  it('a new item switched on and then made income carries no field', async () => {
    const s = open({ isNew: true, open: true })
    sw(s).props.onChange(true)
    typeSelect(s).props.onChange({ target: { value: 'Income' } })
    await s.button('Create').props.onClick()
    expect('debtPayment' in added()[0]).toBe(false)
  })
  it('Cancel hands over nothing', async () => {
    const s = open({ t: loan })
    sw(s).props.onChange(true)
    await s.button('Cancel').props.onClick()
    expect(ctx.current.saveTemplate).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })
})

describe('the unsaved-change guard and the kept draft', () => {
  it('the switch changed is a change the sheet holds; opened and untouched it holds none', () => {
    const s = open({ t: loan })
    expect(s.tree.props.dirty).toBe(false)
    sw(s).props.onChange(true)
    expect(s.tree.props.dirty).toBe(true)
  })
  it('switched and left by back: it opens again switched, and says so; the bill was not saved', () => {
    const props = { t: loan, onClose }
    const s = mount(TemplateSheet, props)
    sw(s).props.onChange(true)
    s.rerender({ ...props, t: null })
    expect(_draftKeys()).toHaveLength(1)
    s.rerender(props)
    expect(s.find((e) => e.type === DraftBack).props.show).toBe('back')
    expect(sw(s).props.checked).toBe(true)
    expect(ctx.current.saveTemplate).not.toHaveBeenCalled()
  })
  it('the mark changed elsewhere since: the draft is dropped and the sheet shows the stored mark', () => {
    const props = { t: loan, onClose }
    const s = mount(TemplateSheet, props)
    s.find((e) => e.type === Toggle && e.props.label === 'Autopay').props.onChange(true)
    s.rerender({ ...props, t: null })
    s.rerender({ ...props, t: { ...loan, debtPayment: true } })
    expect(s.find((e) => e.type === DraftBack).props.show).toBe('stale')
    expect(sw(s).props.checked).toBe(true)
  })
})

describe('the DEBT mark on Bills & Income', () => {
  const list = (templates) => {
    ctx.current = { ...ctx.current, templates }
    return renderToString(<Templates />)
  }
  it('on a marked bill only, as a word beside AUTO', () => {
    const h = list([{ ...marked, autopay: true }, loan, card])
    expect(h.match(/>DEBT</g)).toHaveLength(1)
    expect(h).toMatch(/>AUTO<\/span><span class="font-bold text-orange-400">DEBT</)
  })
  it('never on a bill whose field is not true, nor on income that carries one', () => {
    const h = list([{ ...loan, debtPayment: false }, { ...card, debtPayment: 'true' }, { ...pay, debtPayment: true }])
    expect(h).not.toContain('>DEBT<')
  })
  it('on a dormant marked bill too, in the dormant list', () => {
    ctx.current = { ...ctx.current, templates: [loan, { ...marked, active: false }] }
    const s = mount(Templates, {})
    s.find((e) => e.type === 'button' && textOf(e).includes('Dormant')).props.onClick()
    const rows = s.all((e) => e.props?.t?.key === 'home-mortgage')
    expect(rows).toHaveLength(1)
    const h = renderToString(rows[0])
    expect(h).toContain('>DEBT<')
  })
})

describe('the line under the switch is read with it', () => {
  it('the switch names the line as its description, and the line carries that id', () => {
    const s = open({ t: loan })
    const id = sw(s).props.describedBy
    expect(id).toBeTruthy()
    const line = s.find((e) => e.type === 'p' && e.props.id === id)
    expect(textOf(line).replace(/\s+/g, ' ').trim()).toBe(LINE)
    expect(renderToString(<Toggle checked={false} onChange={() => {}} label="x" describedBy="a-line" />)).toContain('aria-describedby="a-line"')
  })
})
