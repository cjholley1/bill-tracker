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
// The real useToday hands back the same object until the date changes; so does this.
const { TODAY } = vi.hoisted(() => ({ TODAY: { y: 2026, m: 8, day: 4 } }))
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => TODAY }))
// Everything real, except that the history step is counted.
vi.mock('../lib/projections', async (orig) => {
  const actual = await orig()
  return { ...actual, buildHistory: vi.fn(actual.buildHistory) }
})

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

  it.skipIf(!hasLive)('on the live ledger, renders whatever state its savings account is in', () => {
    const templates = live('templates.json')
    const html = render({ templates, instances: live('instances.json') })
    expect(html).toContain('🎯 Missions')
    // The "no account" prompt belongs to a ledger without a savings account and
    // to no other.
    const hasSavings = templates.some((t) => t.type === 'Balance' && (t.accountKind === 'savings' || /savings/i.test(t.name || '')))
    if (hasSavings) expect(html).not.toContain('No savings account yet')
    else expect(html).toContain('No savings account yet')
    // Nothing may render a bare zero where a figure is genuinely unknown: no
    // missions are ticked here, so the headline figure is an em dash.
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

const { chartScale, fmtTick, dotZone, labelPositions, Chart, MissionSheet, MissionRow } = await import('./Projections.jsx')
const { projectionSeries, missionMath, buildHistory } = await import('../lib/projections.js')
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
  it('puts two missions on the very same spot one above, one below, so both can be read', () => {
    const same = labelPositions([{ id: 'a', nx: 0.5, ny: 0.4 }, { id: 'b', nx: 0.5, ny: 0.4 }])
    expect(new Set([same.get('a'), same.get('b')])).toEqual(new Set(['top', 'bottom']))
    // A third on the spot goes to the side.
    const three = labelPositions([{ id: 'a', nx: 0.5, ny: 0.4 }, { id: 'b', nx: 0.5, ny: 0.4 }, { id: 'c', nx: 0.5, ny: 0.4 }])
    expect(new Set([...three.values()]).size).toBe(3)
  })
  it('spreads a tight cluster of three dots over different sides, and overlaps less than stacking them all above', () => {
    // Three missions in consecutive months at nearly the same height, as in a
    // chart where the dates are close and the amounts alike. Three labels this
    // wide cannot all be clear of each other here; what is promised is that they
    // are spread over three sides and overlap less than the labels all on top.
    const pts = [{ id: 'a', nx: 0.033, ny: 0.45 }, { id: 'b', nx: 0.05, ny: 0.46 }, { id: 'c', nx: 0.067, ny: 0.47 }]
    const pos = labelPositions(pts)
    expect(new Set([...pos.values()]).size).toBe(3)
    // The rectangles labelPositions itself works with (w 0.2, h 0.06).
    const rect = (p, side) => {
      const w = 0.2, H = 0.06
      if (side === 'right') return { x0: p.nx + 0.02, x1: p.nx + 0.02 + w, y0: p.ny - H / 2, y1: p.ny + H / 2 }
      if (side === 'left') return { x0: p.nx - 0.02 - w, x1: p.nx - 0.02, y0: p.ny - H / 2, y1: p.ny + H / 2 }
      return side === 'top'
        ? { x0: p.nx - w / 2, x1: p.nx + w / 2, y0: p.ny + 0.03, y1: p.ny + 0.03 + H }
        : { x0: p.nx - w / 2, x1: p.nx + w / 2, y0: p.ny - 0.03 - H, y1: p.ny - 0.03 }
    }
    const lap = (r, o) => Math.max(0, Math.min(r.x1, o.x1) - Math.max(r.x0, o.x0)) * Math.max(0, Math.min(r.y1, o.y1) - Math.max(r.y0, o.y0))
    const total = (side) => {
      let t = 0
      for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) t += lap(rect(pts[i], side(pts[i])), rect(pts[j], side(pts[j])))
      return t
    }
    expect(total((p) => pos.get(p.id))).toBeLessThan(total(() => 'top') / 2)
  })
  it('keeps a label inside the plot: none to the left of a dot at the far left edge', () => {
    const pts = [{ id: 'a', nx: 0.02, ny: 0.5 }, { id: 'b', nx: 0.03, ny: 0.5 }, { id: 'c', nx: 0.03, ny: 0.52 }, { id: 'd', nx: 0.04, ny: 0.5 }]
    expect([...labelPositions(pts).values()]).not.toContain('left')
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
  const sheet = (g, open = false) => {
    ctx.current = { ...base }
    return renderToString(<MissionSheet g={g} open={open} today={{ y: 2027, m: 1, day: 5 }} onClose={() => {}} />).replace(/<!-- -->/g, '')
  }
  it('offers the mission\'s own past year so a re-date is not silently lost, and says the date has passed', () => {
    const html = sheet({ id: 'm', description: 'Elm Street fence', targetAmount: 3000, targetDate: { year: 2026, month: 11 }, status: 'lapsed', checked: false })
    expect(html).toContain('<option value="2026"')
    expect(html).toContain('already passed')
    expect(html).toMatch(/<option value="2026" selected|selected="" value="2026"|value="2026"[^>]*selected/)
  })
  it('offers Drop on a lapsed mission, and no Restore', () => {
    const html = sheet({ id: 'm', description: 'Elm Street fence', targetAmount: 3000, targetDate: { year: 2026, month: 11 }, status: 'lapsed', checked: false })
    expect(html).toContain('Drop this mission')
    expect(html).not.toContain('Put this mission back in play')
  })
  it('offers Restore on a dropped mission, and no Drop', () => {
    const html = sheet({ id: 'm', description: 'Elm Street fence', targetAmount: 3000, targetDate: { year: 2027, month: 6 }, status: 'abandoned', checked: false })
    expect(html).toContain('Put this mission back in play')
    expect(html).not.toContain('Drop this mission')
  })
  it('offers neither on an achieved mission', () => {
    const html = sheet({ id: 'm', description: 'Elm Street fence', targetAmount: 3000, targetDate: { year: 2026, month: 11 }, status: 'achieved', checked: false })
    expect(html).not.toContain('Drop this mission')
    expect(html).not.toContain('Put this mission back in play')
  })
  it('a closed new-mission sheet renders nothing, so the next test is not vacuous', () => {
    expect(sheet(null)).toBe('')
  })
  it('an open new-mission sheet starts with no complaint showing (the past-month complaint is planMissionSave\'s, tested there)', () => {
    const html = sheet(null, true)
    expect(html).toContain('New mission')
    expect(html).toContain('>Add<')
    expect(html).not.toContain('role="alert"')
    expect(html).not.toContain('already passed')
  })
  it('a dropped mission past its month does not say it will stay dropped above the button that puts it back', () => {
    const html = sheet({ id: 'm', description: 'Elm Street fence', targetAmount: 3000, targetDate: { year: 2026, month: 11 }, status: 'abandoned', checked: false })
    expect(html).toContain('Put this mission back in play')
    expect(html).toContain('already passed')
    expect(html).not.toContain('will stay dropped')
    expect(html).toContain('returns unticked')
  })
  it('a lapsed or achieved mission past its month still says it will stay as it is', () => {
    const g = { id: 'm', description: 'Elm Street fence', targetAmount: 3000, targetDate: { year: 2026, month: 11 }, checked: false }
    expect(sheet({ ...g, status: 'lapsed' })).toContain('will stay lapsed')
    expect(sheet({ ...g, status: 'achieved' })).toContain('will stay achieved')
  })
  it('stays quiet and starts at this year for a future date', () => {
    const html = sheet({ id: 'm', description: 'Harbor Flat deposit', targetAmount: 3000, targetDate: { year: 2027, month: 6 }, status: 'active', checked: true })
    expect(html).not.toContain('<option value="2026"')
    expect(html).not.toContain('already passed')
  })
})

// ------------------------------------------------------------- mission rows

describe('mission row dates (S27)', () => {
  const row = (month, year, extra = {}) => renderToString(
    <MissionRow g={{ id: 'g', description: 'Elm Street fence', targetAmount: 3000, targetDate: { year, month }, checked: false, status: 'active', ...extra }}
      r={undefined} today={{ y: 2026, m: 12, day: 3 }} onOpen={() => {}} onToggle={() => {}} />)

  it('says how long a past date has been overdue, not "this month"', () => {
    const html = row(3, 2026)
    expect(html).toContain('overdue 9 mo')
    expect(html).not.toContain('this month')
    expect(html).toContain('re-date it or drop it')     // never ticked, so nothing will settle it
  })
  it('keeps "this month" for this month and a plain count for a future one', () => {
    expect(row(12, 2026)).toContain('this month')
    expect(row(12, 2026)).not.toContain('overdue')
    expect(row(5, 2027)).toContain('5 mo')
  })
  it('does not tell a ticked mission to be re-dated: it will settle itself', () => {
    const html = row(3, 2026, { checked: true })
    expect(html).toContain('overdue 9 mo')
    expect(html).not.toContain('re-date it or drop it')
  })
})

// ------------------------------------------------- the headline and the toggle

describe('headline card (S55, S24)', () => {
  const templates = [
    { key: 'pay', name: 'PAY', type: 'Income', category: 'Income', active: true, frequency: 'monthly', amount: 0 },
    { key: 'bill', name: 'BILL', type: 'Expense', category: 'Bill', active: true, frequency: 'monthly', amount: 0 },
    { key: 'chk', name: 'MAIN CHECKING BALANCE', type: 'Balance', category: 'Balance', active: true, frequency: 'monthly', amount: 0 },
    { key: 'sv', name: 'RAINY DAY SAVINGS', type: 'Balance', category: 'Balance', accountKind: 'savings', active: true, frequency: 'monthly', amount: 0 },
  ]
  const ledger = (estimatedNow) => {
    const rows = []
    let id = 0
    const add = (key, y, m, type, amount, extra = {}) => rows.push({ id: `r${id++}`, templateKey: key, year: y, month: m, type, amount, paid: true, ...extra })
    for (let m = 1; m <= 8; m++) {
      add('pay', 2026, m, 'Income', 4000); add('bill', 2026, m, 'Expense', -1500); add('chk', 2026, m, 'Balance', 3000)
      add('sv', 2026, m, 'Balance', 1000 * m, m === 8 ? { estimated: estimatedNow } : {})
    }
    return rows
  }
  const m = (id, amount) => ({ id, description: id, targetAmount: amount, targetDate: { year: 2027, month: 8 }, checked: true, status: 'active' })
  const two = [m('Alpha', 12000), m('Bravo', 12000)]

  it('says what the figure is when Individual is on, with the toggle inside the card', () => {
    localStorage.setItem('bt.projMode', 'individual')
    const html = render({ templates, instances: ledger(false), missions: two })
    expect(html).toContain('Largest single mission needs')
    expect(html).not.toContain('covers 2 missions')
    expect(html).toContain('together need')
    // The switch now sits in the headline card, ahead of the chart's legend.
    expect(html.indexOf('Cumulative')).toBeGreaterThan(-1)
    expect(html.indexOf('Cumulative')).toBeLessThan(html.indexOf('On track'))
    localStorage.setItem('bt.projMode', 'cumulative')
    const cum = render({ templates, instances: ledger(false), missions: two })
    expect(cum).toContain('Save this much every month')
    expect(cum).toContain('covers 2 missions')
  })

  it('marks a headline that rests on an estimated savings balance, and not one that does not', () => {
    localStorage.setItem('bt.projMode', 'cumulative')
    const est = render({ templates, instances: ledger(true), missions: two })
    expect(est).toContain('Based on an estimated')
    expect(est).toContain('hollow dot')
    expect(render({ templates, instances: ledger(false), missions: two })).not.toContain('Based on an estimated')
  })
})

// ----------------------------------------- Saved in a month a mission fell due (S54)

describe('Saved tile in a mission month (S54)', () => {
  const tpl = (key, name, type, extra = {}) => ({ key, name, type, category: type, active: true, frequency: 'monthly', amount: 0, ...extra })
  const templates = [
    tpl('pay', 'PAY', 'Income'), tpl('bill', 'BILL', 'Expense'),
    tpl('chk', 'MAIN CHECKING BALANCE', 'Balance'),
    tpl('sv', 'RAINY DAY SAVINGS', 'Balance', { accountKind: 'savings' }),
    tpl('go', 'TO SAVINGS', 'Transfer', { amount: -500, savingsContribution: true }),
  ]
  // Today is Aug 2026. July's saving is Aug minus Jul, both recorded.
  const ledger = (augBalance) => {
    const rows = []
    let id = 0
    const add = (key, m, type, amount) => rows.push({ id: `s${id++}`, templateKey: key, year: 2026, month: m, type, amount, paid: true })
    for (let m = 1; m <= 8; m++) {
      add('pay', m, 'Income', 4000); add('bill', m, 'Expense', -1500); add('chk', m, 'Balance', 3000)
      add('sv', m, 'Balance', m === 8 ? augBalance : 20000)
    }
    return rows
  }
  const trip = { id: 't', description: 'Trip', targetAmount: 12000, targetDate: { year: 2026, month: 7 }, checked: false, status: 'achieved' }

  it('still says so, in amber, when less than the commitment went in even counting the mission as spent', () => {
    // 20,000 -> 5,000: Saved -15,000. The 12,000 trip explains 12,000 of it; the
    // other 3,000 is a real fall, so -3,000 went in against 500 committed.
    const html = render({ templates, instances: ledger(5000), missions: [trip] })
    const text = html.replace(/<!-- -->/g, '')
    expect(text).toContain('$3,500 less went in during JUL 26 than you set out to save, even counting the mission money as spent')
    expect(text).toMatch(/text-amber-300">\$3,500 less went in/)
  })

  it('a balance that held gets both readings, in neutral, not a verdict', () => {
    // 20,000 -> 20,000: Saved 0 against 500 committed, with the 12,000 trip due.
    const text = render({ templates, instances: ledger(20000), missions: [trip] }).replace(/<!-- -->/g, '')
    expect(text).toContain('If it came out of savings, $12,000 went in, which covers what you set out to save.')
    expect(text).toContain('If it was paid from elsewhere, $500 less went in than you set out to save.')
    expect(text).not.toContain('less went in during')
    expect(text).not.toMatch(/text-amber-300">[^<]*less went in/)
  })

  it('with nothing set to save, a fall beyond the mission money is said in amber and worded as a fall', () => {
    const none = templates.filter((t) => t.key !== 'go')
    // 20,000 -> 5,000 with the 12,000 trip due: savings fell 3,000 either way.
    const text = render({ templates: none, instances: ledger(5000), missions: [trip] }).replace(/<!-- -->/g, '')
    expect(text).toMatch(/text-amber-300">Savings fell by \$3,000 during JUL 26, even counting the mission money as spent\./)
    expect(text).not.toContain('than you set out to save')
    // 20,000 -> 8,500: a fall only if the trip was paid from elsewhere.
    const soft = render({ templates: none, instances: ledger(8500), missions: [trip] }).replace(/<!-- -->/g, '')
    expect(soft).toContain('If it came out of savings, $500 went in. If it was paid from elsewhere, savings fell by $11,500.')
    expect(soft).not.toMatch(/text-amber-300">Savings fell/)
  })

  it('with nothing set to save, cents either side of a dollar read the way the tile prints them', () => {
    const none = templates.filter((t) => t.key !== 'go')
    // The Saved tile: its figure and colour, as rendered.
    const tile = (html) => html.replace(/<!-- -->/g, '').match(/font-mono font-bold (text-[a-z]+-\d+)">([^<]*)<\/div><div[^>]*>Saved in[^<]*</)
    // Down 60 cents prints as -$1: treated as a one-dollar fall, with both readings, in neutral.
    const down = render({ templates: none, instances: ledger(19999.4), missions: [trip] })
    expect(tile(down).slice(1)).toEqual(['text-slate-300', '-$1'])
    expect(down.replace(/<!-- -->/g, '')).toContain('If it was paid from elsewhere, savings fell by $1.')
    // Down 40 cents prints as $0: nothing fell, so no sentence and no red.
    const flat = render({ templates: none, instances: ledger(19999.6), missions: [trip] })
    expect(tile(flat).slice(1)).toEqual(['text-emerald-400', '$0'])
    expect(flat.replace(/<!-- -->/g, '')).not.toContain('fell due in')
  })

  it('the line under the tiles is worked out from the dollars the tiles print', () => {
    // Set to save prints $499 and Saved prints $501 both times: the line says $2 more both times.
    const page = (go, aug) => render({ templates: templates.map((t) => (t.key === 'go' ? { ...t, amount: go } : t)), instances: ledger(aug), missions: [trip] }).replace(/<!-- -->/g, '')
    for (const text of [page(-499.4, 20500.6), page(-499, 20501)]) {
      expect(text).toContain('$2 more went in during JUL 26 than you set out to save.')
      expect(text).not.toContain('$1 more went in')
    }
  })

  it('is quiet about a shortfall when the commitment went in once the mission money is set aside', () => {
    // 20,000 -> 8,500: Saved -11,500, 500 went in after the 12,000 trip.
    const text = render({ templates, instances: ledger(8500), missions: [trip] }).replace(/<!-- -->/g, '')
    expect(text).toContain('fell due in JUL 26')
    expect(text).not.toContain('less went in during')
  })
})

// -------------------------------------------- the screen does not redo the history

describe('ticking a mission does not re-scan the ledger (S61)', () => {
  // renderToString renders once, so call the component with a stand-in for the
  // hooks that keeps useMemo's cache between calls, as React does between renders.
  const cache = []
  const renderAgain = () => {
    const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher
    const prev = internals.current
    let at = 0
    internals.current = {
      useState: (init) => { const i = at++; if (!(i in cache)) cache[i] = typeof init === 'function' ? init() : init; return [cache[i], () => {}] },
      useMemo: (fn, deps) => {
        const i = at++
        if (cache[i] && cache[i].deps.length === deps.length && cache[i].deps.every((d, k) => Object.is(d, deps[k]))) return cache[i].value
        cache[i] = { deps, value: fn() }
        return cache[i].value
      },
      useEffect: () => { at++ },
      useRef: (v) => { const i = at++; return (cache[i] ??= { current: v }) },
    }
    try { Projections({ onNavigate: () => {} }) } finally { internals.current = prev }
  }

  it('re-runs the history only when the ledger, basis or the lean-spending inputs change', () => {
    const templates = [{ key: 'pay', name: 'PAY', type: 'Income', category: 'Income', active: true, frequency: 'monthly', amount: 0 }]
    const instances = []
    for (let m = 1; m <= 7; m++) instances.push({ id: `p${m}`, templateKey: 'pay', year: 2026, month: m, type: 'Income', amount: 4000, paid: true })
    const prefs = { regimeAnchor: { year: 2026, month: 2 } }
    const mission = { id: 'm', description: 'Roof', targetAmount: 9000, targetDate: { year: 2027, month: 8 }, checked: false, status: 'active' }
    const set = (over) => { ctx.current = { ...base, templates, instances, prefs, missions: [], ...over } }
    localStorage.setItem('bt.projBasis', '12m')
    buildHistory.mockClear()

    set({}); renderAgain()
    expect(buildHistory).toHaveBeenCalledTimes(1)
    set({ missions: [{ ...mission, checked: true }] }); renderAgain()          // a tick
    set({ missions: [{ ...mission, checked: false }] }); renderAgain()         // and an untick
    // Every snapshot hands back a new prefs object with the same values.
    set({ prefs: { ...prefs, autoMarkAutopay: false } }); renderAgain()
    expect(buildHistory).toHaveBeenCalledTimes(1)
    set({ instances: [...instances] }); renderAgain()                          // the ledger itself changed
    expect(buildHistory).toHaveBeenCalledTimes(2)
    set({ instances: ctx.current.instances, prefs: { ...prefs, minBurnOverride: 900 } }); renderAgain()
    expect(buildHistory).toHaveBeenCalledTimes(3)
  })
})

// ------------------------------------------------- the savings contribution you mark

describe('Projections and the savings contribution', () => {
  const tpl = (key, name, type, extra = {}) => ({ key, name, type, category: type, active: true, frequency: 'monthly', amount: 0, ...extra })
  const household = (contribution) => [
    tpl('pay', 'PAY', 'Income'), tpl('bill', 'BILL', 'Expense'),
    tpl('chk', 'MAIN CHECKING BALANCE', 'Balance'),
    tpl('sv', 'RAINY DAY SAVINGS', 'Balance', { accountKind: 'savings' }),
    tpl('mv', 'OLD LINE', 'Transfer'),
    ...(contribution ? [contribution] : []),
  ]
  const ledger = () => {
    const rows = []
    let id = 0
    const add = (key, m, type, amount, extra = {}) => rows.push({ id: `c${id++}`, templateKey: key, year: 2026, month: m, type, amount, paid: true, ...extra })
    for (let m = 1; m <= 8; m++) {
      add('pay', m, 'Income', 4000); add('bill', m, 'Expense', -1500); add('chk', m, 'Balance', 3000)
      add('sv', m, 'Balance', 20000)
      add('mv', m, 'Transfer', -400)
    }
    return rows
  }
  const html = (templates, instances = ledger()) => render({ templates, instances }).replace(/<!-- -->/g, '')

  // The prompt opens from one line (Projections.setup.test.jsx opens it and
  // reads the card: the transfers named, its wraps, its two buttons).
  it('with nothing marked shows a dash and asks for the contribution, in one line', () => {
    const h = html(household())
    expect(h).toMatch(/>⚠️ No savings contribution marked<\/span><span[^>]*>Show ▸</)
    expect(h).not.toContain('Create contribution bill')
    expect(h).toMatch(/>—<\/div><div[^>]*>Set to save</)
    expect(h).not.toContain('No savings contribution biller')
  })

  it('a marked contribution is committed at its usual amount, and the prompt goes', () => {
    const h = html(household(tpl('go', 'TO SAVINGS', 'Transfer', { amount: -500, savingsContribution: true })))
    expect(h).not.toContain('No savings contribution marked')
    expect(h).toMatch(/>\$500<\/div><div[^>]*>Set to save</)
  })

  it('puts the tiles, then the chart, then Basis and Horizon, then how the figures are worked out', () => {
    const h = html(household(tpl('go', 'TO SAVINGS', 'Transfer', { amount: -500, savingsContribution: true })))
    const at = (re) => { const i = h.search(re); expect(i, String(re)).toBeGreaterThan(-1); return i }
    const tiles = at(/>Set to save</), chart = at(/<svg/), basis = at(/>Basis</), how = at(/Where Capacity comes from/)
    expect(tiles).toBeLessThan(chart)
    expect(chart).toBeLessThan(basis)
    expect(basis).toBeLessThan(how)
    expect(h.match(/>Set to save</g)).toHaveLength(1)
    expect(h.match(/Where Capacity comes from/g)).toHaveLength(1)
  })

  it('a marked contribution set to take money back out shows its minus', () => {
    const h = html(household(tpl('go', 'TO SAVINGS', 'Transfer', { amount: 200, savingsContribution: true })))
    expect(h).toMatch(/>-\$200<\/div><div[^>]*>Set to save</)
  })
})

describe('an explanation row with a wide figure', () => {
  it('puts its note on a line of its own, so the label keeps its width', async () => {
    const { Row } = await import('./Projections.jsx')
    const html = renderToString(<dl><Row k="NOV 26 on estimated balances" v="about -$1,000" note="a guess" below /></dl>)
      .replace(/<!-- -->/g, '')
    // label and figure share one line; the note comes after that line closes
    expect(html).toMatch(/<div class="flex[^"]*"><dt[^>]*>NOV 26 on estimated balances<\/dt><dd[^>]*whitespace-nowrap[^>]*>about -\$1,000<\/dd><\/div><dd[^>]*>a guess<\/dd>/)
    const inline = renderToString(<dl><Row k="Saved" v="$0" note="a note" /></dl>)
    expect(inline).toMatch(/<dt[^>]*>Saved<\/dt><dd[^>]*>a note<\/dd><dd[^>]*>\$0<\/dd>/)
  })
})
