// The screen's name where a person reads it (Missions, on the tab and as the
// heading in every state the screen can be in), and the Saved tile naming its
// month in its own label, so it is never taken for a running total. The tab's
// id stays 'projections', so the tab a household was on is the tab it lands on.
// Made-up household; today is 4 August 2026.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToString } from 'react-dom/server'

const ctx = { current: null }
const { TODAY } = vi.hoisted(() => ({ TODAY: { y: 2026, m: 8, day: 4 } }))
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => TODAY }))

const { Projections, savedMonthLabel } = await import('./Projections.jsx')
const { NavBar } = await import('../components/NavBar.jsx')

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
  return renderToString(<Projections onNavigate={() => {}} />).replace(/<!-- -->/g, '')
}
const heading = (html) => html.match(/<h1[^>]*>([^<]*)<\/h1>/)[1]

const tpl = (key, name, type, extra = {}) => ({ key, name, type, category: type, active: true, frequency: 'monthly', amount: 0, ...extra })
const withSavings = [
  tpl('pay', 'PAY', 'Income'), tpl('bill', 'BILL', 'Expense'),
  tpl('chk', 'MAIN CHECKING BALANCE', 'Balance'),
  tpl('sv', 'RAINY DAY SAVINGS', 'Balance', { accountKind: 'savings' }),
  tpl('go', 'TO SAVINGS', 'Transfer', { amount: -500, savingsContribution: true }),
]
const noSavings = withSavings.filter((t) => t.key !== 'sv' && t.key !== 'go')
// Jan to Aug 2026. savings(m): the savings balance recorded for month m, or null for none.
const ledger = (savings) => {
  const rows = []
  let id = 0
  const add = (key, m, type, amount) => rows.push({ id: `n${id++}`, templateKey: key, year: 2026, month: m, type, amount, paid: true })
  for (let m = 1; m <= 8; m++) {
    add('pay', m, 'Income', 4000); add('bill', m, 'Expense', -1500); add('chk', m, 'Balance', 3000)
    const s = savings(m)
    if (s != null) add('sv', m, 'Balance', s)
  }
  return rows
}
const trip = { id: 't', description: 'Trip', targetAmount: 12000, targetDate: { year: 2026, month: 7 }, checked: false, status: 'achieved' }

// The Saved tile: [colour, figure, label, sub line or null], as rendered.
const savedTile = (html) => {
  const m = html.match(/font-mono font-bold (text-[a-z]+-\d+)">([^<]*)<\/div><div[^>]*>(Saved[^<]*)<\/div>(?:<div class="text-\[9px\][^"]*">([^<]*)<\/div>)?/)
  return m && [m[1], m[2], m[3], m[4] ?? null]
}

describe('the screen is called Missions', () => {
  it('on the bottom tab, which still opens the tab with the id it always had', () => {
    const picked = []
    const nav = NavBar({ tab: 'month', onChange: (id) => picked.push(id) })
    const html = renderToString(nav)
    expect(html).toContain('>Missions</span>')
    expect(html).not.toContain('Projections')
    const buttons = nav.props.children.props.children
    const missions = buttons.find((b) => b.props.children[1].props.children === 'Missions')
    missions.props.onClick()
    expect(picked).toEqual(['projections'])
    expect(buttons.map((b) => b.key)).toEqual(['month', 'plan', 'projections', 'trends', 'more'])
  })
  it('as the heading when there is too little history, whose reason names the forecasting, not the old name', () => {
    const html = render({})
    expect(heading(html)).toBe('🎯 Missions')
    expect(html).toContain('Not enough to forecast on yet')
    expect(html).not.toContain('Projections')
  })
  it('as the heading once set up', () => {
    const html = render({ templates: withSavings, instances: ledger(() => 20000) })
    expect(heading(html)).toBe('🎯 Missions')
    expect(html).not.toContain('Projections')
  })
  // The prompt's own words show only once its card is tapped open, which a string render cannot do.
  it('as the heading with no savings account', () => {
    const html = render({ templates: noSavings, instances: ledger(() => null) })
    expect(heading(html)).toBe('🎯 Missions')
    expect(html).toContain('No savings account yet')
    expect(html).not.toContain('Projections')
  })
})

describe('the Saved tile names its month in its label', () => {
  it('with a figure: "Saved in Jul", the month alone and never a day; the figure and colour as before, no line under it', () => {
    const t = savedTile(render({ templates: withSavings, instances: ledger((m) => (m === 8 ? 20750 : 20000)) }))
    expect(t).toEqual(['text-emerald-400', '$750', 'Saved in Jul', null])
  })
  it('with no figure (no two recorded balances): the label still names the month, and the line under it says why', () => {
    const t = savedTile(render({ templates: withSavings, instances: ledger((m) => (m === 8 ? 20000 : null)) }))
    expect(t).toEqual(['text-slate-600', '—', 'Saved in Jul', 'balance not recorded'])
  })
  it('in a month a mission fell due: the label names that month; the figure and its neutral colour as before', () => {
    const html = render({ templates: withSavings, instances: ledger((m) => (m === 8 ? 8500 : 20000)), missions: [trip] })
    expect(savedTile(html)).toEqual(['text-slate-300', '-$11,500', 'Saved in Jul', null])
    // the note under the tiles keeps its own month format
    expect(html).toContain('fell due in JUL 26')
  })
  it('the label is the only month that changes form: the notes under the tiles keep theirs', () => {
    const html = render({ templates: withSavings, instances: ledger((m) => (m === 8 ? 19000 : 20000)), prefs: { autoMarkAutopay: true } })
    expect(savedTile(html)[2]).toBe('Saved in Jul')
    expect(html).toMatch(/less went in during JUL 26 than you set out to save/)
    expect(html).not.toMatch(/Saved in (JUL|Jul)\u00a0?26/)
  })
  it('never the bare word "Saved" as the tile\'s label', () => {
    for (const savings of [() => 20000, (m) => (m === 8 ? 20000 : null)]) {
      const html = render({ templates: withSavings, instances: ledger(savings) })
      expect(html).not.toMatch(/<div class="text-\[10px\][^"]*">Saved<\/div>/)
    }
  })
})

// The month alone when it is one of the eleven before this one; with its four-digit year
// when older (or, which the screen never asks for, this month or later), so "Nov 26" can
// never be read as the 26th of November.
describe('the Saved label\'s month', () => {
  const t = (y, m) => ({ y, m, day: 15 })
  it('names a recent month by its short name alone', () => {
    expect(savedMonthLabel({ y: 2026, m: 7 }, t(2026, 8))).toBe('Jul')
    expect(savedMonthLabel({ y: 2026, m: 11 }, t(2026, 12))).toBe('Nov')
  })
  it('in January, names December by its name alone, across the year', () => {
    expect(savedMonthLabel({ y: 2026, m: 12 }, t(2027, 1))).toBe('Dec')
  })
  it('names the eleventh month back alone, and the twelfth with its year', () => {
    expect(savedMonthLabel({ y: 2025, m: 9 }, t(2026, 8))).toBe('Sep')
    expect(savedMonthLabel({ y: 2025, m: 8 }, t(2026, 8))).toBe('Aug\u00a02025')
    expect(savedMonthLabel({ y: 2026, m: 1 }, t(2026, 12))).toBe('Jan')
    expect(savedMonthLabel({ y: 2025, m: 12 }, t(2026, 12))).toBe('Dec\u00a02025')
  })
  it('names an older month with its four-digit year, held to it', () => {
    expect(savedMonthLabel({ y: 2025, m: 11 }, t(2027, 1))).toBe('Nov\u00a02025')
    expect(savedMonthLabel({ y: 2019, m: 3 }, t(2026, 8))).toBe('Mar\u00a02019')
  })
  it('names this month, or a later one, with its year', () => {
    expect(savedMonthLabel({ y: 2026, m: 8 }, t(2026, 8))).toBe('Aug\u00a02026')
    expect(savedMonthLabel({ y: 2026, m: 9 }, t(2026, 8))).toBe('Sep\u00a02026')
  })
  it('every month of the year, named the month after it, by its three-letter name in that case', () => {
    expect(Array.from({ length: 12 }, (_, i) => savedMonthLabel({ y: 2026, m: i + 1 }, i < 11 ? t(2026, i + 2) : t(2027, 1))))
      .toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'])
  })
})
