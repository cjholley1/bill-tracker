// Renders the Projections screen against the real ledger shape, in every state
// it can be in. It asserts nothing about layout -- it exists to catch the class
// of bug a build cannot: a crash from a null figure reaching the JSX.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { renderToString } from 'react-dom/server'

const here = dirname(fileURLToPath(import.meta.url))
const liveDir = resolve(here, '../../live')
const hasLive = existsSync(resolve(liveDir, 'instances.json'))
const live = (f) => JSON.parse(readFileSync(resolve(liveDir, f), 'utf8'))

const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 8, day: 4 }) }))

const { Projections } = await import('./Projections.jsx')

const base = {
  templates: [], instances: [], missions: [], properties: [], plan: null,
  prefs: { autoMarkAutopay: true },
  savePrefs: () => {}, addTemplate: () => {}, addMission: () => {},
  saveMission: () => {}, deleteMission: () => {},
}

beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  }
})

const render = (over) => {
  ctx.current = { ...base, ...over }
  return renderToString(<Projections onNavigate={() => {}} />)
}

describe('Projections renders', () => {
  it('with no data at all', () => {
    expect(render({})).toContain('Not enough')
  })

  it.skipIf(!hasLive)('on the live ledger, with no savings account yet', () => {
    const html = render({ templates: live('templates.json'), instances: live('instances.json') })
    expect(html).toContain('Projections')
    expect(html).toContain('No savings account yet')
    // Nothing may render a bare zero where a figure is genuinely unknown.
    expect(html).toContain('—')
  })

  it.skipIf(!hasLive)('on the live ledger with savings, missions and a contribution', () => {
    const templates = [...live('templates.json'),
      { key: 'sv', name: 'SAVINGS BALANCE', type: 'Balance', category: 'Balance',
        accountKind: 'savings', active: true, frequency: 'monthly', amount: 0 }]
    const instances = [...live('instances.json'),
      ...[[2026, 6, 8000], [2026, 7, 8600], [2026, 8, 9200]].map(([y, m, v]) => ({
        id: `sv_${y}-${m}`, templateKey: 'sv', year: y, month: m, type: 'Balance',
        name: 'SAVINGS BALANCE', category: 'Balance', amount: v, paid: false })),
    ]
    const missions = [
      { id: 'a', description: 'Family trip abroad', targetAmount: 12000, targetDate: { year: 2027, month: 6 }, checked: true, status: 'active' },
      { id: 'b', description: 'New roof', targetAmount: 18000, targetDate: { year: 2028, month: 4 }, checked: true, status: 'active' },
      { id: 'c', description: 'Private island', targetAmount: 900000, targetDate: { year: 2027, month: 2 }, checked: true, status: 'active' },
      { id: 'd', description: 'Old thing', targetAmount: 500, targetDate: { year: 2026, month: 1 }, checked: false, status: 'achieved' },
      { id: 'e', description: 'Missed it', targetAmount: 500, targetDate: { year: 2026, month: 2 }, checked: false, status: 'lapsed' },
    ]
    const html = render({ templates, instances, missions })
    expect(html).toContain('Save this much every month')
    expect(html).toContain('unreachable')
  })

  it.skipIf(!hasLive)('with every basis and horizon, and the assumptions open', () => {
    const templates = live('templates.json')
    const instances = live('instances.json')
    for (const basis of ['all', 'all-', '12m', '6m', '3m', 'anchor']) {
      for (const horizon of ['3', '5', '10']) {
        localStorage.setItem('bt.projBasis', basis)
        localStorage.setItem('bt.projHorizon', horizon)
        expect(() => render({
          templates, instances,
          prefs: { regimeAnchor: { year: 2026, month: 1 }, minBurnOverride: 1500 },
        })).not.toThrow()
      }
    }
  })

  // A basis that selects nothing is the user's own choice and must always come
  // with the control to undo it. Shipping this without the toggle stranded
  // the user on a dead-end screen that survived restarting the app, because the
  // basis is persisted to localStorage.
  it.skipIf(!hasLive)('leaves a way out when the chosen basis selects nothing', () => {
    const data = { templates: live('templates.json'), instances: live('instances.json'), prefs: {} }
    for (const [basis, prefs] of [
      ['anchor', {}],                                              // anchor basis, no anchor set
      ['anchor', { regimeAnchor: { year: 2026, month: 7 } }],      // anchor with < 2 months after it
    ]) {
      localStorage.setItem('bt.projBasis', basis)
      const html = render({ ...data, prefs })
      expect(html).toContain('Nothing to work from on this basis')
      expect(html).toContain('Back to the last 12 months')   // the escape hatch
      expect(html).toContain('Basis')                        // and the toggle itself
      expect(html).not.toContain('Not enough')               // this is NOT the dead end
    }
  })

  it('shows the true dead end, with no toggle, only when history is genuinely short', () => {
    localStorage.setItem('bt.projBasis', '12m')
    const html = render({})
    expect(html).toContain('Not enough')
    expect(html).not.toContain('Back to the last 12 months')
  })
})
