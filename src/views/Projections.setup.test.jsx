// The setup card above the Projections chart is one line naming the first
// problem, so the chart sits near the top; a tap opens the card with its words
// and buttons as they always were, its first title once, as the control that
// folds it again (Hide at the top). It is closed again on every visit.
import { describe, it, expect, vi } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const { mount, textOf } = await import('../testing/mountForm.js')
const { Setup, SetupLine } = await import('./Projections.jsx')
const { Card } = await import('../components/ui')

const p = (over = {}) => ({ hasSavingsAccount: true, savings: 1000, committedDetail: { value: null }, baselines: { unresolved: [] }, ...over })
const templates = [{ active: true, type: 'Transfer', name: 'Savings Transfer' }, { active: true, type: 'Transfer', name: 'Rainy Day Transfer' }]
const show = (props = {}) => mount(Setup, { p: p(), addTemplate: vi.fn(), onNavigate: vi.fn(), templates, ...props })
const words = (m) => textOf(m.tree)

describe('the setup warning', () => {
  const cardOf = (m) => m.find((e) => e.type === Card)
  const hideOf = (m) => m.find((e) => e.type === 'button' && e.props['aria-expanded'] === 'true')
  const count = (text, s) => text.split(s).length - 1
  it('is one line with the first title; a tap opens the whole card', () => {
    const m = show()
    expect(m.tree.type).toBe(SetupLine)
    expect(m.tree.props.titles).toEqual(['No savings contribution marked'])
    m.tree.props.onToggle()
    expect(m.tree.props.id).toBe('setup-card')
    expect(m.tree.props.children.type).toBe(Card)
    expect(m.all((e) => e.type === SetupLine)).toHaveLength(0)
    expect(count(words(m), 'No savings contribution marked')).toBe(1)
    expect(words(m)).toContain('Committed counts only the transfer you mark')
    expect(m.all((e) => typeof e.props?.onClick === 'function').map((b) => textOf(b))).toEqual(['⚠️ No savings contribution markedHide ▾', 'Create contribution bill', 'Open Bills & Income'])
    // the transfers there are, named; both lines of the prompt balance their wraps
    expect(words(m)).toContain('Your transfers: Savings Transfer · Rainy Day Transfer.')
    const pretty = m.all((e) => /text-pretty/.test(e.props?.className || '')).map((e) => textOf(e))
    expect(pretty.some((t) => t.startsWith('Committed counts only the transfer you mark'))).toBe(true)
    expect(pretty.some((t) => t.startsWith('Your transfers:'))).toBe(true)
  })
  it('open, the first title is the one control at the top: it says Hide, is expanded, and folds the card', () => {
    const m = show({ p: p({ savings: null }) })
    m.tree.props.onToggle()
    const hide = hideOf(m)
    expect(textOf(hide)).toBe('⚠️ Savings account has no balance recordedHide ▾')
    expect(hide.props['aria-controls']).toBe('setup-card')
    // the first block of the card, ahead of its words and the second problem's own title
    const first = cardOf(m).props.children[0]
    expect(first.props.children[0]).toBe(hide)
    expect(count(words(m), 'Savings account has no balance recorded')).toBe(1)
    expect(count(words(m), 'No savings contribution marked')).toBe(1)
    // 44 px and more to tap, reaching over the card's top edge without moving the title
    expect(hide.props.className).toMatch(/-mb-3 -mt-4 .* pb-3 pt-4/)
    expect(hide.props.className).toContain('relative')
    const label = hide.props.children.find((c) => c?.type === 'span')
    expect(label.props.className).toMatch(/absolute right-2 top-0\.5/)
    hide.props.onClick()
    expect(m.tree.type).toBe(SetupLine)
    expect(m.all((e) => e.type === Card)).toHaveLength(0)
    m.tree.props.onToggle()
    expect(cardOf(m)).toBeTruthy()
  })
  it('each tap puts focus on what replaces the control tapped; the first visit takes no focus', () => {
    const m = show()
    expect(m.tree.props.focus).toBe(false)
    m.tree.props.onToggle()
    expect(hideOf(m).props.autoFocus).toBe(true)
    hideOf(m).props.onClick()
    expect(m.tree.props.focus).toBe(true)
    expect(mount(SetupLine, { titles: ['One'], onToggle: () => {}, focus: true }).tree.props.autoFocus).toBe(true)
    expect(mount(SetupLine, { titles: ['One'], onToggle: () => {} }).tree.props.autoFocus).toBe(false)
  })
  it('is closed again on the next visit', () => {
    show().tree.props.onToggle()
    expect(show().tree.type).toBe(SetupLine)
  })
  it('nothing missing, nothing shown; several missing, the line says how many more', () => {
    expect(show({ p: p({ committedDetail: { value: 200 } }) }).tree).toBeNull()
    const m = show({ p: p({ savings: null }) })
    expect(m.tree.props.titles).toEqual(['Savings account has no balance recorded', 'No savings contribution marked'])
    const line = mount(SetupLine, m.tree.props)
    expect(textOf(line.tree)).toContain('Savings account has no balance recorded and 1 more')
    expect(textOf(line.tree)).toContain('Show ▸')
    expect(line.tree.props['aria-expanded']).toBe('false')
    expect(line.tree.props['aria-controls']).toBe('setup-card')
    const one = mount(SetupLine, { titles: ['One'], onToggle: () => {} })
    expect(textOf(one.tree)).not.toContain('more')
  })
  it('a tap on the line is what opens or folds it', () => {
    const onToggle = vi.fn()
    mount(SetupLine, { titles: ['One'], onToggle }).tree.props.onClick()
    expect(onToggle).toHaveBeenCalledOnce()
  })
})
