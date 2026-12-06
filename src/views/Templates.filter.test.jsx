// B6: the filter box on Bills & Income. A bill stays when its name or category
// holds every word typed, ignoring case; dormant matches show too; amounts are
// not searched. Made-up household.
import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { Templates } = await import('./Templates.jsx')
const { filterWords, billMatches, filterSummary } = await import('../lib/billFilter.js')
const { inputCls } = await import('../components/ui.jsx')

const tpl = (key, name, category, extra = {}) => ({ key, name, category, type: 'Expense', active: true, frequency: 'monthly', dueDay: 5, amount: -85, ...extra })
const templates = [
  tpl('elm-rent', 'Elm Street Rent', 'Elm Street', { type: 'Income', amount: 1800 }),
  tpl('elm-mortgage', 'Elm Street Mortgage', 'Elm Street'),
  tpl('elm-ins', 'Elm Street Insurance', 'Elm Street'),
  tpl('phone', 'Mobile Phone', 'Bill', { amount: -85 }),
  tpl('auto-ins', 'Auto Insurance', 'Bill'),
  tpl('old-gym', 'Old Gym', 'Bill', { active: false }),
  tpl('harbor-ins', 'Harbor Flat Insurance', 'Harbor Flat', { active: false }),
]
const open = () => { ctx.current = { templates, instances: [], setDormant: vi.fn() }; return mount(Templates, {}) }
const box = (s) => s.find((e) => typeof e.type === 'function' && e.type.name === 'FilterBox')
const rows = (s) => s.all((e) => typeof e.type === 'function' && e.type.name === 'Row').map((r) => r.props.t.key)

describe('filterWords, billMatches, filterSummary', () => {
  it('splits on any space, lower-cased; blank is no words', () => {
    expect(filterWords('  Elm   INS ')).toEqual(['elm', 'ins'])
    expect(filterWords('')).toEqual([])
    expect(filterWords(null)).toEqual([])
  })
  it('every word, in the name or the category, ignoring case', () => {
    const t = templates[2]
    expect(billMatches(t, ['elm', 'insurance'])).toBe(true)
    expect(billMatches(templates[1], ['street', 'mortgage'])).toBe(true)
    expect(billMatches(templates[3], ['bill', 'phone'])).toBe(true)     // one in the category, one in the name
    expect(billMatches(t, ['elm', 'harbor'])).toBe(false)
    expect(billMatches(t, [])).toBe(true)
  })
  it('a word is not found across the name and the category together', () => {
    expect(billMatches(tpl('x', 'Ab', 'Cd'), ['bc'])).toBe(false)
  })
  it('never searches the amount', () => {
    expect(billMatches(templates[3], ['85'])).toBe(false)
  })
  it('says how many match, or that none does', () => {
    expect(filterSummary('', 0, 32)).toBeNull()
    expect(filterSummary('   ', 0, 32)).toBeNull()
    expect(filterSummary('elm', 3, 32)).toBe('3 of 32 bills match')
    expect(filterSummary('gym', 1, 32)).toBe('1 of 32 bills matches')
    expect(filterSummary(' 85 ', 0, 32)).toBe('No bill matches “85”.')
    expect(filterSummary('x', 1, 1)).toBe('1 of 1 bill matches')
  })
})

describe('the box on Bills & Income', () => {
  it('with nothing typed, the list is as it was: every live bill, dormant folded away, no count', () => {
    const s = open()
    expect(rows(s).sort()).toEqual(['auto-ins', 'elm-ins', 'elm-mortgage', 'elm-rent', 'phone'])
    expect(textOf(s.tree)).not.toMatch(/match/)
  })

  it('narrows to the bills holding every word, dormant matches shown without a tap', () => {
    const s = open()
    box(s).props.onChange('INSURANCE')
    expect(rows(s).sort()).toEqual(['auto-ins', 'elm-ins', 'harbor-ins'])
    expect(textOf(s.tree)).toContain('3 of 7 bills match')
    expect(textOf(s.tree)).toContain('Dormant (1)')
    box(s).props.onChange('elm ins')
    expect(rows(s)).toEqual(['elm-ins'])
    expect(textOf(s.tree)).toContain('1 of 7 bills matches')
  })

  it('a figure finds nothing, and says so', () => {
    const s = open()
    box(s).props.onChange('85')
    expect(rows(s)).toEqual([])
    expect(textOf(s.tree)).toContain('No bill matches “85”.')
  })

  it('S6: the echo of what was typed breaks anywhere, so 200 unbroken characters stay within the phone', () => {
    const s = open()
    box(s).props.onChange('x'.repeat(200))
    const status = s.find((e) => e.type === 'p' && e.props.role === 'status')
    expect(textOf(status)).toBe(`No bill matches “${'x'.repeat(200)}”.`)
    expect(status.props.className).toContain('[overflow-wrap:anywhere]')
  })

  it('S6: a category heading breaks anywhere too', () => {
    ctx.current = { templates: [tpl('kites', 'KITES', 'K'.repeat(200))], instances: [], setDormant: vi.fn() }
    const s = mount(Templates, {})
    const head = s.find((e) => e.type === 'div' && textOf(e).endsWith('K'.repeat(200)) && /uppercase/.test(e.props.className || ''))
    expect(head.props.className).toContain('[overflow-wrap:anywhere]')
  })

  it('cleared, the list is back as it was', () => {
    const s = open()
    box(s).props.onChange('gym')
    expect(rows(s)).toEqual(['old-gym'])
    box(s).props.onChange('')
    expect(rows(s)).not.toContain('old-gym')
    expect(rows(s)).toHaveLength(5)
  })
})

describe('the box itself', () => {
  it('is a plain text field with the app input style and one clear button of its own', () => {
    const s = open()
    const Box = box(s).type
    const empty = renderToString(<Box query="" onChange={() => {}} />)
    expect(empty).toContain('type="text"')
    expect(empty).not.toContain('type="search"')
    expect(empty).not.toContain('Clear the filter')
    const typed = renderToString(<Box query="elm" onChange={() => {}} />)
    expect(typed.match(/Clear the filter/g)).toHaveLength(1)
    for (const c of inputCls.split(' ')) expect(typed).toContain(c)
    expect(typed).toMatch(/min-h-11 w-12/)   // 44 by 48 px to tap
  })
})
