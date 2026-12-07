// Balances on the 1st: a row with a figure typed says what Save does with it,
// the way a ticked row does. A carried-forward figure typed again, even written
// another way, counts as confirming it, as a tick does, and Save writes the same.
// The field cleared, put back to exactly what it opened with, or holding text
// that cannot be read, says what it said at opening. Made-up household.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { BalancesSheet } = await import('./Balances.jsx')
const { accountsOf } = await import('../lib/balances.js')
const { _clearDrafts } = await import('../lib/drafts.js')
// A sheet left open by one test keeps its typing as a draft; each test starts without one.
beforeEach(() => _clearDrafts())

const bal = (key, amount, extra = {}) => ({ id: `${key}_2026-12`, templateKey: key, year: 2026, month: 12, name: `${key.toUpperCase()} CHECKING BALANCE`,
  type: 'Balance', category: 'Balance', amount, estimated: false, userOverride: false, ...extra })
const nov = (key, amount) => ({ ...bal(key, amount), id: `${key}_2026-11`, month: 11 })
const rows = [bal('cedar', 4638, { estimated: true }), bal('larkspur', 15632, { estimated: true }), bal('pine', 2071)]
const open = () => {
  ctx.current = { templates: [], instances: [...rows, nov('cedar', 4638), nov('larkspur', 15632)], saveBalances: vi.fn() }
  return mount(BalancesSheet, { open: true, onClose: vi.fn(), accounts: accountsOf(rows), y: 2026, m: 12, note: null })
}
const captions = (s) => s.all((e) => e.type === 'span' && /text-\[11px\]/.test(e.props.className || ''))
const caption = (s, n) => textOf(captions(s)[n])
const green = (s, n) => /text-emerald/.test(captions(s)[n].props.className)
const type = (s, n, value) => s.all((e) => e.type === 'input')[n].props.onChange({ target: { value } })
const ticks = (s) => s.all((e) => e.type === 'button' && e.props.role === 'checkbox')
const save = (s) => { s.button('Save balances').props.onClick(); return ctx.current.saveBalances.mock.calls[0]?.[0] ?? [] }
const TYPED = '✓ typed: Save records it'
const CONFIRM = { estimated: false, userOverride: true }

describe('a typed row in Balances on the 1st', () => {
  it('a carried figure typed over says Save records it, in green, and Save records the typed figure', () => {
    const s = open()
    expect(caption(s, 0)).toBe('* carried from November, not recorded')
    type(s, 0, '4700')
    expect(caption(s, 0)).toBe(TYPED)
    expect(green(s, 0)).toBe(true)
    expect(save(s)).toEqual([{ id: 'cedar_2026-12', patch: { amount: 4700, ...CONFIRM } }])
  })
  it('the carried figure typed again, written another way, confirms it as a tick does', () => {
    const s = open()
    type(s, 0, '4,638.00')
    expect(caption(s, 0)).toBe(TYPED)
    expect(green(s, 0)).toBe(true)
    expect(save(s)).toEqual([{ id: 'cedar_2026-12', patch: CONFIRM }])
    // the same write the tick makes
    const t = open()
    ticks(t)[0].props.onClick({ preventDefault() {} })
    expect(save(t)).toEqual([{ id: 'cedar_2026-12', patch: CONFIRM }])
  })
  it('put back to exactly what it opened with, it reads as carried again, its tick is back, and Save writes nothing for it', () => {
    const s = open()
    type(s, 0, '4700'); type(s, 0, '4638')
    expect(caption(s, 0)).toBe('* carried from November, not recorded')
    expect(green(s, 0)).toBe(false)
    expect(ticks(s)).toHaveLength(2)
    expect(save(s)).toEqual([])
  })
  it('cleared, it reads as carried and Save skips it', () => {
    const s = open()
    type(s, 0, '')
    expect(caption(s, 0)).toBe('* carried from November, not recorded')
    expect(textOf(s.tree)).toContain('Empty: Save skips this account')
    expect(save(s)).toEqual([])
  })
  it('an overdrawn figure typed (a minus) says Save records it, and Save records it', () => {
    const s = open()
    type(s, 0, '-25.40')
    expect(caption(s, 0)).toBe(TYPED)
    expect(save(s)).toEqual([{ id: 'cedar_2026-12', patch: { amount: -25.4, ...CONFIRM } }])
  })
  it('only spaces typed reads as cleared: carried, and Save skips it', () => {
    const s = open()
    type(s, 0, '   ')
    expect(caption(s, 0)).toBe('* carried from November, not recorded')
    expect(save(s)).toEqual([])
  })
  it('text that cannot be read does not say Save records it', () => {
    const s = open()
    type(s, 1, '15,63x')
    expect(caption(s, 1)).toBe('* carried from November, not recorded')
    expect(green(s, 1)).toBe(false)
    expect(save(s)).toEqual([])
  })
  it('a recorded figure: a new figure typed says Save records it; the same figure written another way stays recorded and writes nothing', () => {
    const s = open()
    expect(caption(s, 2)).toBe('✓ recorded')
    type(s, 2, '2100')
    expect(caption(s, 2)).toBe(TYPED)
    type(s, 2, '2,071.00')
    expect(caption(s, 2)).toBe('✓ recorded')
    expect(save(s)).toEqual([])
  })
  it('a ticked row stays worded as ticked; ticked then typed over, it says typed', () => {
    const s = open()
    ticks(s)[1].props.onClick({ preventDefault() {} })
    expect(caption(s, 1)).toBe('✓ matches the bank: Save records it')
    type(s, 1, '15700')
    expect(caption(s, 1)).toBe(TYPED)
    expect(save(s)).toEqual([{ id: 'larkspur_2026-12', patch: { amount: 15700, ...CONFIRM } }])
  })
  // A tick confirms the figure the row opened with, and only that: once the text is
  // cleared or made unreadable, the row is carried again and Save writes nothing for it.
  it('ticked, then cleared or made unreadable, it reads as carried and Save writes nothing for it; put back, it is ticked again', () => {
    const s = open()
    ticks(s)[0].props.onClick({ preventDefault() {} })
    expect(caption(s, 0)).toBe('✓ matches the bank: Save records it')
    type(s, 0, '')
    expect(caption(s, 0)).toBe('* carried from November, not recorded')
    expect(green(s, 0)).toBe(false)
    expect(save(s)).toEqual([])
    const t = open()
    ticks(t)[0].props.onClick({ preventDefault() {} })
    type(t, 0, '47x')
    expect(caption(t, 0)).toBe('* carried from November, not recorded')
    expect(green(t, 0)).toBe(false)
    expect(save(t)).toEqual([])
    expect(ctx.current.saveBalances).not.toHaveBeenCalled()
    expect(t.all((e) => e.type === 'p' && e.props.role === 'alert').map(textOf)).toEqual(['Not understood. Check the figure.'])
    type(t, 0, '4638')
    expect(caption(t, 0)).toBe('✓ matches the bank: Save records it')
    expect(save(t)).toEqual([{ id: 'cedar_2026-12', patch: CONFIRM }])
  })
})
