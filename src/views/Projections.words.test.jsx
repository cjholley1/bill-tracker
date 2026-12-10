// The Missions tab's words for the savings contribution: the tile reads "Set to save", and every
// sentence about it says what was set out to save, the same thing the transfer's form describes.
// No word a person reads on the tab says "committed" (the code's own name for it is unchanged).
// This file renders the Missions tab only. The bill sheet's help text and its "Not used" note
// (Templates.jsx) are held in Templates.smoke.test.jsx: "offers the contribution toggle on a
// transfer only..." and "says it is not used once there is a usual amount...", each with the new
// words and no "commit". Made-up household and figures only.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToString } from 'react-dom/server'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
const TODAY = { y: 2026, m: 12, day: 6 }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => TODAY }))
const { mount, textOf } = await import('../testing/mountForm.js')
const { Projections, Assumptions } = await import('./Projections.jsx')
const { committedFrom, midx } = await import('../lib/projections.js')

const go = { key: 'go', name: 'To Pinecone Savings', type: 'Transfer', active: true, category: 'Transfer', frequency: 'monthly', amount: -500, savingsContribution: true }
const templates = [
  { key: 'cedar', name: 'Cedar Checking', type: 'Balance', active: true, category: 'Bank', frequency: 'monthly', amount: 0 },
  { key: 'pine', name: 'Pinecone Savings', type: 'Balance', accountKind: 'savings', active: true, category: 'Bank', frequency: 'monthly', amount: 0 },
  { key: 'power', name: 'Harbor Power', type: 'Bill', active: true, category: 'Bill', frequency: 'monthly', amount: -120 },
  { key: 'pay', name: 'Orchard Pay', type: 'Income', active: true, category: 'Income', frequency: 'monthly', amount: 3000 },
  go,
]
// savings grow $200 a month against $500 set to save
const instances = []
for (let i = midx(2025, 9), n = 0; i <= midx(2026, 12); i++) {
  const y = Math.floor(i / 12), m = (i % 12) + 1, k = i - midx(2025, 9)
  instances.push(
    { id: `cedar_${n++}`, templateKey: 'cedar', year: y, month: m, type: 'Balance', amount: 2000 + 10 * k, paid: true },
    { id: `pine_${n++}`, templateKey: 'pine', year: y, month: m, type: 'Balance', amount: 5000 + 200 * k, paid: true },
    { id: `power_${n++}`, templateKey: 'power', year: y, month: m, type: 'Bill', amount: -120, paid: true },
    { id: `pay_${n++}`, templateKey: 'pay', year: y, month: m, type: 'Income', amount: 3000, paid: true },
    { id: `go_${n++}`, templateKey: 'go', year: y, month: m, type: 'Transfer', category: 'Transfer', amount: -500, paid: true },
  )
}
const data = (over = {}) => ({ templates, instances, missions: [], properties: [], plan: null, prefs: {}, savePrefs: vi.fn(),
  addTemplate: vi.fn(), addMission: vi.fn(), saveMission: vi.fn(), deleteMission: vi.fn(), ...over })

beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
})

// Every word an element carries: its text, and each string it is handed to draw (a label, a row's
// name and note, a title), down through the children a component is given.
function words(node, out = []) {
  if (node == null || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const n of node) words(n, out); return out }
  if (typeof node !== 'object') { out.push(String(node)); return out }
  for (const [k, v] of Object.entries(node.props || {})) {
    if (k === 'className' || k === 'children') continue
    if (typeof v === 'string') out.push(v)
    else if (v && typeof v === 'object' && v.$$typeof) words(v, out)
  }
  return words(node.props?.children, out)
}

// The screen, and each part of it a person can open: the explanation under the chart (its text is
// there whether folded or not) and the Assumptions panel, opened.
function screen(over) {
  ctx.current = data(over)
  const page = mount(Projections, { onNavigate: vi.fn() })
  const parts = page.all((e) => typeof e.type === 'function' && e.type.name === 'Metrics').map((e) => mount(e.type, e.props))
  const explains = parts.flatMap((s) => s.all((e) => typeof e.type === 'function' && e.type.name === 'Explain'))
  const a = page.all((e) => e.type === Assumptions)[0]
  const assumptions = a && mount(Assumptions, a.props)
  assumptions?.find((e) => e.type === 'button' && textOf(e).includes('Assumptions')).props.onClick()
  return { page, parts, explains, assumptions,
    text: words([page.tree, ...parts.map((s) => s.tree), assumptions?.tree]).join(' ').replace(/\s+/g, ' ') }
}

describe('the savings contribution reads "Set to save" on the Missions tab', () => {
  it('the tile is labelled Set to save, and the line under it says what was set out to save', () => {
    const s = screen()
    const metric = s.parts[0].all((e) => typeof e.type === 'function' && e.type.name === 'Metric').map((e) => e.props.label)
    expect(metric).toEqual(['Set to save', 'Capacity', 'Saved in Nov'])
    expect(s.text).toContain('$300 less went in during NOV 26 than you set out to save.')
  })
  it('the explanation is titled by the tile and works it out under the same name', () => {
    const s = screen()
    const ex = s.explains.find((e) => /Saved/.test(e.props.title))
    expect(ex.props.title).toBe('Where “Set to save” and “Saved” come from')
    const t = words(ex.props.children).join(' ').replace(/\s+/g, ' ')
    expect(t).toContain('set to save = the transfer you marked as your savings contribution, its usual amount')
    expect(t).toMatch(/= Set to save \+?\$500/)
    expect(t).toContain('Saved is what actually landed in the savings account, so it can differ from what you set out to save.')
    expect(t).toContain('With nothing set to save, short means savings fell.')
  })
  it('the Assumptions panel names its section Set to save', () => {
    const s = screen()
    expect(s.assumptions.all((e) => typeof e.type === 'function' && e.type.name === 'H').map((e) => textOf(e))).toContain('Set to save')
  })
  it('a marked transfer with no usual amount says to type one to set what you save', () => {
    expect(committedFrom([{ ...go, amount: 0 }]).rows).toEqual([{ name: 'To Pinecone Savings', value: 0, how: 'no usual amount: type one to set what you save' }])
  })
  it('no word on the tab says committed: with the transfer marked, with none marked, and with no usual amount', () => {
    for (const over of [{}, { templates: templates.filter((t) => t.key !== 'go') }, { templates: templates.map((t) => (t.key === 'go' ? { ...t, amount: 0 } : t)) }]) {
      const s = screen(over)
      expect(s.text).toMatch(/Set to save/)
      expect(s.text).not.toMatch(/commit/i)
      ctx.current = data(over)
      expect(renderToString(<Projections onNavigate={() => {}} />).replace(/<!-- -->/g, '')).not.toMatch(/commit/i)
    }
  })
})
