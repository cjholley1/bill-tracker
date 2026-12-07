// T1, option "sheet": in Balances on the 1st each carried-forward figure has a
// "matches the bank" tick. Save records what was typed or ticked; a starred
// figure neither typed nor ticked stays carried forward, and nothing is written
// for it. Made-up household.
import { describe, it, expect, vi } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { BalancesSheet } = await import('./Balances.jsx')
const { accountsOf, planBalancesSave } = await import('../lib/balances.js')

const bal = (key, amount, extra = {}) => ({ id: `${key}_2026-12`, templateKey: key, year: 2026, month: 12, name: `${key.toUpperCase()} CHECKING BALANCE`,
  type: 'Balance', category: 'Balance', amount, estimated: false, userOverride: false, ...extra })
const rows = [bal('cedar', 4638, { estimated: true }), bal('larkspur', 15632, { estimated: true }), bal('pine', 2071)]
const open = () => {
  ctx.current = { templates: [], instances: rows, saveBalances: vi.fn() }
  return mount(BalancesSheet, { open: true, onClose: vi.fn(), accounts: accountsOf(rows), y: 2026, m: 12, note: null })
}
const ticks = (s) => s.all((e) => e.type === 'button' && e.props.role === 'checkbox')
const press = (b) => b.props.onClick({ preventDefault() {} })

describe('planBalancesSave with ticks', () => {
  it('confirms only the ticked carried-forward figures; untouched starred ones write nothing', () => {
    const entries = { 'cedar_2026-12': '4638', 'larkspur_2026-12': '15632', 'pine_2026-12': '2071' }
    expect(planBalancesSave(rows, entries, { confirmed: new Set(['larkspur_2026-12']) }).writes)
      .toEqual([{ id: 'larkspur_2026-12', patch: { estimated: false, userOverride: true } }])
    expect(planBalancesSave(rows, entries, { confirmed: new Set() }).writes).toEqual([])
  })
  it('without ticks given it works as before: every figure left as it was is confirmed', () => {
    const entries = { 'cedar_2026-12': '4638', 'larkspur_2026-12': '15632', 'pine_2026-12': '2071' }
    expect(planBalancesSave(rows, entries).writes.map((w) => w.id)).toEqual(['cedar_2026-12', 'larkspur_2026-12'])
  })
})

describe('the sheet', () => {
  it('has a tick beside each starred figure only, and says how Save works', () => {
    const s = open()
    expect(ticks(s).map((b) => b.props['aria-label'])).toEqual(['CEDAR: $4,638 matches the bank', 'LARKSPUR: $15,632 matches the bank'])
    expect(textOf(s.tree)).toContain('Tick a starred figure that matches the bank, or type the real one. Save records what you ticked or typed; the rest stay carried forward.')
  })
  it('Save with nothing ticked or typed writes nothing', () => {
    const s = open()
    s.button('Save balances').props.onClick()
    expect(ctx.current.saveBalances).not.toHaveBeenCalled()
  })
  it('a tick records that figure as it stands; ticking again takes it back', () => {
    const s = open()
    press(ticks(s)[1])
    expect(ticks(s)[1].props['aria-checked']).toBe(true)
    expect(textOf(s.tree)).toContain('✓ matches the bank: Save records it')
    press(ticks(s)[0]); press(ticks(s)[0])
    s.button('Save balances').props.onClick()
    expect(ctx.current.saveBalances).toHaveBeenCalledWith([{ id: 'larkspur_2026-12', patch: { estimated: false, userOverride: true } }])
  })
  it('a typed figure is recorded as typed and its tick goes away', () => {
    const s = open()
    const input = s.all((e) => e.type === 'input')[0]
    input.props.onChange({ target: { value: '4700' } })
    expect(ticks(s)).toHaveLength(1)
    s.button('Save balances').props.onClick()
    expect(ctx.current.saveBalances).toHaveBeenCalledWith([{ id: 'cedar_2026-12', patch: { amount: 4700, estimated: false, userOverride: true } }])
  })
})
