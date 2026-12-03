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

// ---------------------------------------------------------------- chart display

const { chartScale, fmtTick, dotZone, labelPositions, Chart, MissionSheet } = await import('./Projections.jsx')
const { projectionSeries, missionMath } = await import('../lib/projections.js')
const React = await import('react')

const day = { y: 2026, m: 8, day: 4 }
const mk = (id, targetAmount, year, month) => ({ id, description: id, targetAmount, targetDate: { year, month }, checked: true, status: 'active' })

describe('chart scale (synthetic household)', () => {
  const plan = [mk('Trip', 12000, 2027, 6), mk('Roof', 8000, 2028, 4)]
  const series = projectionSeries({ savings: 30000, committed: 500, maxPossible: 3000, plan, horizonMonths: 60, today: day })

  it('is not stretched by the red boundary, and its ticks are round', () => {
    const { yMax, yMin, ticks } = chartScale({ series, plan, savings: 30000, horizonMonths: 60, today: day })
    // Red reaches 210k at month 60; the axis must stay near the forecast, not follow it.
    expect(yMax).toBeLessThanOrEqual(100000)
    expect(yMin).toBe(0)
    expect(ticks[0]).toBe(0)
    expect(ticks.at(-1)).toBe(yMax)
    const step = ticks[1] - ticks[0]
    expect([1, 2, 2.5, 5].includes(step / Math.pow(10, Math.floor(Math.log10(step))))).toBe(true)
  })

  it('is not set by an unreachable mission (it is not in the plan) or one dated past the horizon', () => {
    const base = chartScale({ series, plan, savings: 30000, horizonMonths: 60, today: day })
    const far = [...plan, mk('Far', 400000, 2040, 1)]
    expect(chartScale({ series, plan: far, savings: 30000, horizonMonths: 60, today: day })).toEqual(base)
    // The island is unreachable, so missionMath leaves it out of `plan`; passing the plan alone is the contract.
    expect(base.yMax).toBeLessThan(900000)
  })

  it('goes below zero only when the forecast does, with a round negative tick', () => {
    const drain = [mk('Big', 60000, 2026, 12)]
    const s = projectionSeries({ savings: 30000, committed: 500, maxPossible: 3000, plan: drain, horizonMonths: 60, today: day })
    const { yMin, ticks } = chartScale({ series: s, plan: drain, savings: 30000, horizonMonths: 60, today: day })
    expect(yMin).toBeLessThan(0)
    expect(ticks).toContain(0)
    expect(yMin).toBe(ticks[0])
  })

  it('prints negative ticks with a sign, not raw', () => {
    expect(fmtTick(-17500)).toBe('-17.5k')
    expect(fmtTick(-500)).toBe('-500')
    expect(fmtTick(0)).toBe('0')
    expect(fmtTick(200000)).toBe('200k')
    expect(fmtTick(2500)).toBe('2.5k')
    expect(fmtTick(1500000)).toBe('1.5M')
  })
})

describe('chart dots', () => {
  it('colours by what the mission needs each month against what is committed', () => {
    expect(dotZone({ required: 400, reachable: true }, 500)).toBe('on')
    expect(dotZone({ required: 500, reachable: true }, 500)).toBe('on')
    expect(dotZone({ required: 501, reachable: true }, 500)).toBe('more')
    expect(dotZone({ required: 9000, reachable: false }, 500)).toBe('out')
  })
  it('treats no commitment as needs-more, never as on track', () => {
    expect(dotZone({ required: 0, reachable: true }, null)).toBe('more')
  })
  it('agrees with the mission rows when missions are stacked on one pot', () => {
    // Two missions a month apart, nothing saved, 1000/mo committed. Stacked, the
    // second needs the pot to cover both, so it cannot read on-track just because
    // its own target sits under the committed line.
    const rates = { committed: 1000, maxPossible: 5000 }
    const mk = (id, month) => ({ id, name: id, targetAmount: 12000, checked: true, status: 'active', targetDate: { year: day.y + 1, month } })
    const { rows } = missionMath([mk('a', day.m), mk('b', day.m + 1 > 12 ? 1 : day.m + 1)], 0, rates, 'cumulative', day)
    const zones = rows.map((g) => dotZone(g, rates.committed))
    expect(rows.every((g) => (g.required <= rates.committed) === (dotZone(g, rates.committed) === 'on'))).toBe(true)
    expect(zones).toContain('more')
  })
  it('keeps labels above their dots unless two would collide', () => {
    const far = labelPositions([{ id: 'a', nx: 0.1, ny: 0.2 }, { id: 'b', nx: 0.7, ny: 0.2 }])
    expect([far.get('a'), far.get('b')]).toEqual(['top', 'top'])
    const near = labelPositions([{ id: 'a', nx: 0.30, ny: 0.2 }, { id: 'b', nx: 0.34, ny: 0.24 }])
    expect(new Set([near.get('a'), near.get('b')]).size).toBe(2)
    // A dot sitting where the label would go pushes the label below.
    const under = labelPositions([{ id: 'a', nx: 0.30, ny: 0.2 }, { id: 'b', nx: 0.34, ny: 0.25 }])
    expect(under.get('a')).toBe('bottom')
  })
})

describe('Chart hooks', () => {
  // renderToString renders once, so it cannot see a hook-order change. Count the
  // hooks Chart itself calls in each state instead: they must match, or React
  // throws when a savings balance first appears while the screen is open.
  const hookCount = (props) => {
    const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher
    const prev = internals.current
    const calls = []
    internals.current = new Proxy({}, {
      get: (_, name) => (...a) => { calls.push(String(name)); return typeof a[0] === 'function' && name === 'useMemo' ? a[0]() : undefined },
    })
    try { Chart(props) } finally { internals.current = prev }
    return calls.length
  }
  it('calls the same number of hooks with and without a series', () => {
    const series = projectionSeries({ savings: 1000, committed: 100, maxPossible: 500, plan: [], horizonMonths: 36, today: day })
    const without = hookCount({ p: { series: null }, today: day, horizon: 3 })
    const withIt = hookCount({ p: { series, missions: { rows: [], plan: [] }, savings: 1000, horizonMonths: 36, complete: 30 }, today: day, horizon: 3 })
    expect(withIt).toBe(without)
  })
})

describe('mission sheet', () => {
  const sheet = (g) => {
    ctx.current = { ...base }
    return renderToString(<MissionSheet g={g} today={{ y: 2027, m: 1, day: 5 }} onClose={() => {}} />)
  }
  it('offers the mission\'s own past year so a re-date is not silently lost, and says the date has passed', () => {
    const html = sheet({ id: 'm', description: 'Elm Street fence', targetAmount: 3000, targetDate: { year: 2026, month: 11 }, status: 'lapsed', checked: false })
    expect(html).toContain('<option value="2026"')
    expect(html).toContain('already passed')
    expect(html).toMatch(/<option value="2026" selected|selected="" value="2026"|value="2026"[^>]*selected/)
  })
  it('stays quiet and starts at this year for a future date', () => {
    const html = sheet({ id: 'm', description: 'Harbor Flat deposit', targetAmount: 3000, targetDate: { year: 2027, month: 6 }, status: 'active', checked: true })
    expect(html).not.toContain('<option value="2026"')
    expect(html).not.toContain('already passed')
  })
})
