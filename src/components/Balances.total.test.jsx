// The balances sheet's Total and "of which savings" count only what Save would store
// for each row: the figure a readable, unflagged text comes to, else the stored figure.
// A flagged text (4700.005) or an unreadable one counts as the stored figure, so the
// Total never includes a figure Save will refuse. Made-up household and figures.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { BalancesSheet } = await import('./Balances.jsx')
const { accountsOf, balanceFigure } = await import('../lib/balances.js')
const { _clearDrafts } = await import('../lib/drafts.js')
beforeEach(() => { _clearDrafts(); globalThis.document = { body: { style: {} }, activeElement: null } })

const bal = (key, name, amount) => ({ id: `${key}_2026-12`, templateKey: key, year: 2026, month: 12, name,
  type: 'Balance', category: 'Balance', amount, estimated: true, userOverride: false })
const CEDAR = bal('cedar', 'CEDAR CHECKING BALANCE', 4638)
const LARK = bal('larkspur', 'LARKSPUR SAVINGS BALANCE', 15632)
const PINE = bal('pine', 'PINE CHECKING BALANCE', 2071)

describe('balanceFigure', () => {
  it('a readable, unflagged text counts as what it comes to; an overdrawn figure is readable here', () => {
    expect(balanceFigure(CEDAR, '4700')).toBe(4700)
    expect(balanceFigure(CEDAR, '4000*1.0625')).toBe(4250)
    expect(balanceFigure(CEDAR, '-25.40')).toBe(-25.4)
    expect(balanceFigure(CEDAR, '  4700  ')).toBe(4700)
  })
  it('a blank, unreadable or flagged text counts as the stored figure; no stored figure counts as 0', () => {
    for (const t of ['', '   ', undefined, '47x', '4700.005', '=4700.005']) expect(balanceFigure(CEDAR, t), String(t)).toBe(4638)
    expect(balanceFigure({ ...CEDAR, amount: null }, '4700.005')).toBe(0)
    expect(balanceFigure({ ...CEDAR, amount: '4638' }, '')).toBe(4638)
  })
})

describe('the balances sheet totals', () => {
  const open = () => {
    const rows = [CEDAR, LARK, PINE]
    ctx.current = { templates: [], instances: rows, saveBalances: vi.fn() }
    return mount(BalancesSheet, { open: true, onClose: vi.fn(), accounts: accountsOf(rows), y: 2026, m: 12, note: null })
  }
  const type = (s, n, value) => s.all((e) => e.type === 'input')[n].props.onChange({ target: { value } })
  const totals = (s) => { const t = textOf(s.tree); return [t.match(/Total(-?\$[\d,.]+)/)[1], t.match(/of which savings(-?\$[\d,.]+)/)[1]] }
  it('a flagged figure is not counted: the Total and the savings line keep the stored figure', () => {
    const s = open()
    expect(totals(s)).toEqual(['$22,341', '$15,632'])
    type(s, 0, '4700.005')
    expect(totals(s)).toEqual(['$22,341', '$15,632'])
    type(s, 1, '15700.005')
    expect(totals(s)).toEqual(['$22,341', '$15,632'])
  })
  it('a readable figure or sum is counted as Save would store it', () => {
    const s = open()
    type(s, 0, '4700')
    type(s, 1, '15000*1.05')
    expect(totals(s)).toEqual(['$22,521', '$15,750'])
    type(s, 1, '47x')
    expect(totals(s)).toEqual(['$22,403', '$15,632'])
  })
})
