// The one-off sheet's Group chips: each is a 44 px tap holding the 36 px chip as
// it was drawn, and the rows of chips sit where they did (the taps reach the 4 px
// above and below each chip, the row is pulled out by as much). Made-up household.
import { describe, it, expect, vi } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { OneOffSheet } = await import('./AddOneOff.jsx')

const open = () => {
  globalThis.document = { body: { style: {} }, activeElement: null }
  ctx.current = { templates: [], instances: [], properties: [] }
  return mount(OneOffSheet, { open: true, onClose: vi.fn(), y: 2026, m: 12, defaultDay: '6', addOneOff: vi.fn() })
}
const cls = (e) => String(e.props.className).split(/\s+/)
const groupOf = (s) => s.find((e) => e.props?.role === 'radiogroup' && e.props['aria-labelledby'] === 'oneoff-group')
const chipsOf = (s) => [groupOf(s).props.children].flat(2).filter((e) => e?.type === 'button')
const pillOf = (c) => [c.props.children].flat().find((k) => k?.type === 'span')

describe('the Group chips in the one-off sheet', () => {
  it('each is a 44 px tap; the chip drawn inside it is the 36 px chip it was', () => {
    const s = open()
    const chips = chipsOf(s)
    expect(chips.length).toBeGreaterThan(3)
    for (const c of chips) {
      expect(cls(c)).toEqual(expect.arrayContaining(['flex', 'min-h-11', 'items-center']))
      expect(cls(c)).not.toContain('rounded-full')
      const pill = pillOf(c)
      expect(cls(pill)).toEqual(expect.arrayContaining(['min-h-9', 'rounded-full', 'px-2', 'text-[13px]', 'font-bold']))
      expect(textOf(c)).toBe(textOf(pill))
    }
  })
  it('the chosen chip is lit and said to be chosen; a tap chooses another', () => {
    const s = open()
    const chips = () => chipsOf(s)
    const lit = () => chips().filter((c) => pillOf(c) && cls(pillOf(c)).includes('bg-emerald-500'))
    expect(lit()).toHaveLength(1)
    expect(lit()[0].props['aria-checked']).toBe(true)
    const other = chips().find((c) => !c.props['aria-checked'])
    other.props.onClick()
    expect(lit().map(textOf)).toEqual([textOf(other)])
  })
  it('rows of chips: no gap between rows (the taps meet), the group pulled out by the 4 px each tap reaches', () => {
    const s = open()
    const group = groupOf(s)
    expect(cls(group)).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'gap-x-1.5', 'gap-y-0', '-my-1']))
  })
})
