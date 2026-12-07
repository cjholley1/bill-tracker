// Every money field that takes a sum shows what the sum comes to, to the cent, under
// the field before Save: the same "= $…" line as the AmountEditor fields, the figure
// Save stores. A plain figure shows no line; text with a problem shows no answer.
// The balances sheet, a one-off's amount and a new property's rent had no line.
// Made-up household and figures.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { sumAnswer } = await import('../lib/money.js')
const ui = await import('./ui.jsx')
const { BalancesSheet } = await import('./Balances.jsx')
const { OneOffSheet } = await import('./AddOneOff.jsx')
const { AddPropertySheet } = await import('../views/Properties.jsx')
const { accountsOf } = await import('../lib/balances.js')
const { _clearDrafts } = await import('../lib/drafts.js')
beforeEach(() => { _clearDrafts(); globalThis.document = { body: { style: {} }, activeElement: null } })

// The answer lines a mounted sheet draws (each a SumAnswer element, drawn here).
const answers = (s) => s.all((e) => e.type === ui.SumAnswer).map((e) => mount(ui.SumAnswer, e.props).tree).filter(Boolean).map(textOf)

describe('sumAnswer', () => {
  it('a sum comes to its figure to the cent; an = and a single figure counts, as AmountEditor has always shown it', () => {
    expect(sumAnswer('100/3')).toBe(33.33)
    expect(sumAnswer('100*1.0625')).toBe(106.25)
    expect(sumAnswer('1200 ÷ 3.125')).toBe(384)
    expect(sumAnswer('=4638')).toBe(4638)
  })
  it('a plain figure, a blank, unreadable text, a flagged figure, or a minus where none is allowed: no answer', () => {
    for (const t of ['4638', '-4638', '$1,234.56', '', '  ', '12abc', '100*', '4.005', '=4.005']) expect(sumAnswer(t, { allowNegative: true }), t).toBe(null)
    // a plain figure with spaces before it is still a plain figure, not a sum
    expect(sumAnswer('  -4638', { allowNegative: true })).toBe(null)
    expect(sumAnswer('5-10')).toBe(null)
    expect(sumAnswer('5-10', { allowNegative: true })).toBe(-5)
  })
  it('the line reads as AmountEditor\'s always has', () => {
    expect(textOf(mount(ui.SumAnswer, { text: '100/3' }).tree)).toBe('= $33.33')
    expect(textOf(mount(ui.SumAnswer, { text: '5-10', allowNegative: true }).tree)).toBe('= -$5.00')
    expect(mount(ui.SumAnswer, { text: '4638' }).tree).toBe(null)
    // no minus for an answer of nothing or of less than a dollar
    expect(textOf(mount(ui.SumAnswer, { text: '1-1', allowNegative: true }).tree)).toBe('= $0.00')
    expect(textOf(mount(ui.SumAnswer, { text: '0.25*2' }).tree)).toBe('= $0.50')
    const ed = mount(ui.AmountEditor, { value: '', onCommit: vi.fn() })
    ed.find((e) => e.type === 'input').props.onChange({ target: { value: '100/3' } })
    expect(answers(ed)).toEqual(['= $33.33'])
  })
})

describe('the balances sheet', () => {
  const bal = (key, amount, extra = {}) => ({ id: `${key}_2026-12`, templateKey: key, year: 2026, month: 12, name: `${key.toUpperCase()} CHECKING BALANCE`,
    type: 'Balance', category: 'Balance', amount, estimated: true, userOverride: false, ...extra })
  const rows = [bal('cedar', 4638), bal('larkspur', 15632), bal('pine', 2071)]
  const open = () => {
    ctx.current = { templates: [], instances: rows, saveBalances: vi.fn() }
    return mount(BalancesSheet, { open: true, onClose: vi.fn(), accounts: accountsOf(rows), y: 2026, m: 12, note: null })
  }
  const type = (s, n, value) => s.all((e) => e.type === 'input')[n].props.onChange({ target: { value } })
  const total = (s) => textOf(s.tree).match(/Total(-?\$[\d,]+)/)[1]
  it('a sum typed shows its answer in that row; the Total follows the answer; Save stores it', () => {
    const s = open()
    expect(answers(s)).toEqual([])
    type(s, 0, '4000*1.0625')
    expect(answers(s)).toEqual(['= $4,250.00'])
    const row = s.all((e) => e.type === 'div' && e.props.className === 'mb-3')[0]
    expect(row.props.children.flat(3).some((e) => e?.type === ui.SumAnswer && e.props.text === '4000*1.0625')).toBe(true)
    expect(total(s)).toBe('$21,953')
    s.button('Save balances').props.onClick()
    expect(ctx.current.saveBalances).toHaveBeenCalledWith([{ id: 'cedar_2026-12', patch: { amount: 4250, estimated: false, userOverride: true } }])
  })
  it('an overdrawn sum shows its minus; a plain figure, unreadable or flagged text shows no answer', () => {
    const s = open()
    type(s, 0, '100-125.40')
    expect(answers(s)).toEqual(['= -$25.40'])
    for (const t of ['4700', '47x', '4700.005']) { type(s, 0, t); expect(answers(s), t).toEqual([]) }
  })
})

describe('a one-off\'s amount', () => {
  const open = () => {
    ctx.current = { templates: [], instances: [], properties: [] }
    return mount(OneOffSheet, { open: true, onClose: vi.fn(), y: 2026, m: 12, defaultDay: '6', addOneOff: vi.fn() })
  }
  const amount = (s, value) => s.find((e) => e.type === 'input' && e.props['data-sum'] === '').props.onChange({ target: { value } })
  it('a sum shows its answer; a plain figure or a minus (refused here) shows none', () => {
    const s = open()
    amount(s, '40*1.0625')
    expect(answers(s)).toEqual(['= $42.50'])
    amount(s, '42.50'); expect(answers(s)).toEqual([])
    amount(s, '5-10'); expect(answers(s)).toEqual([])
  })
})

describe('a new property\'s rent', () => {
  it('a sum shows its answer; a plain figure shows none', () => {
    ctx.current = { properties: [], instances: [], templates: [], addProperty: vi.fn(() => null) }
    const s = mount(AddPropertySheet, { open: true, onClose: vi.fn() })
    const rent = () => s.find((e) => e.props?.['data-sum'] === '')
    rent().props.onChange({ target: { value: '1800*1.0275' } })
    expect(answers(s)).toEqual(['= $1,849.50'])
    rent().props.onChange({ target: { value: '1850' } })
    expect(answers(s)).toEqual([])
  })
})
