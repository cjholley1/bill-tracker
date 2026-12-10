// The Trends screen's four views: the switcher, Health, Flow and Long view on a
// made-up household, on one with three months of history and on one with no
// balance rows. Rendered to markup; each chart shows its data, its yardstick
// lines and the tooltip of its last point as text. Synthetic data only.
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const ctx = { current: null }
const clock = vi.hoisted(() => ({ today: { y: 2027, m: 1, day: 10 } }))
// mount() (src/testing/mountForm.js) runs one component's hooks without a DOM. While `attach.el` is set,
// a ref made with useRef(null) holds it from the start, as React would hold the element the ref is on.
const attach = vi.hoisted(() => ({ el: null }))
vi.mock('react', async (orig) => {
  const shim = (await import('../testing/mountForm.js')).shimReact(await orig())
  return { ...shim, useRef: (v) => { const r = shim.useRef(v); if (attach.el && r.current === null) r.current = attach.el; return r } }
})
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current, DEFAULT_ENVELOPES: [] }))
vi.mock('../lib/useToday', () => ({ useToday: () => clock.today }))
vi.mock('recharts', async () => {
  const React = await import('react')
  const Tooltip = ({ content, __data }) => (content && __data?.length
    ? <div data-tip="">{React.cloneElement(content, { active: true, payload: [{ payload: __data[__data.length - 1] }] })}</div> : null)
  const chart = (name) => ({ data, children }) => (
    <>
      <pre data-chart={name}>{JSON.stringify(data)}</pre>
      {React.Children.map(children, (c) => (c && c.type === Tooltip ? React.cloneElement(c, { __data: data }) : c))}
    </>
  )
  const none = () => null
  // An axis with a fixed scale prints it, ticks formatted as drawn, so a test can read what the reader would.
  const YAxis = ({ domain, ticks, tickFormatter, hide, width }) => (Array.isArray(domain) && domain.every(Number.isFinite)
    ? <i data-yaxis={JSON.stringify({ domain, ticks: ticks ?? null, labels: (ticks || []).map((t) => (tickFormatter ? tickFormatter(t) : String(t))), hide: !!hide, width: width ?? null })} />
    // an axis recharts scales itself prints its width, and each end of its domain: a number as it is, a
    // function at -3.5, 3.5 and 250 (so a test can pin the scale the chart asks for)
    : <i data-yauto={JSON.stringify({ width: width ?? null, ends: Array.isArray(domain) ? domain.map((e) => (typeof e === 'function' ? [-3.5, 3.5, 250].map(e) : e)) : null })} />)
  return {
    ResponsiveContainer: ({ children, height }) => <div data-box-h={height}>{children}</div>, Tooltip,
    LineChart: chart('line'), BarChart: chart('bar'), ComposedChart: chart('composed'),
    ReferenceLine: ({ y, label }) => <i data-ref={y} data-label={label?.value ?? ''} data-pos={label?.position ?? ''} data-others={(label?.others ?? []).join(' ')} />,
    // a chart's yardsticks are drawn inside a Customized element, which recharts hands the chart's scale
    Customized: ({ component }) => component,
    Line: none, Bar: none, Cell: none, XAxis: none, YAxis, CartesianGrid: none, LabelList: none,
  }
})
const { Trends, VIEWS, textWidth } = await import('./Trends.jsx')
const { markerLefts } = await import('./trends/Flow.jsx')
const { mount, textOf } = await import('../testing/mountForm.js')
const { configureCategories } = await import('../lib/status.js')
const { addMonths } = await import('../lib/dates.js')
const A = await import('../lib/advisor.js')

const store = new Map()
beforeAll(() => {
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  configureCategories({ config: { groups: [{ name: 'Harbor Flat', rental: true }, { name: 'Elm Street', rental: true }, { name: 'Home', rental: false }] } })
})
afterAll(() => configureCategories({}))
beforeEach(() => store.clear())

const TEMPLATES = [
  { id: 'chk', key: 'chk', name: 'Cedar Checking Balance', type: 'Balance', category: 'Balance' },
  { id: 'sav', key: 'sav', name: 'Larkspur Savings Balance', type: 'Balance', category: 'Balance', accountKind: 'savings' },
]
function household({ months = 30, noBalances = false, vacant = 0 } = {}) {
  const rows = []
  const T = clock.today
  for (let k = months; k >= 0; k--) {
    const { y, m } = addMonths(T.y, T.m, -k)
    const r = (key, category, type, amount, more = {}) =>
      rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount, dueDay: 5, paid: true, ...more })
    r('Paycheck', 'Income', 'Income', y >= 2026 ? 6300 : 6000)
    r('Home Mortgage', 'Home', 'Expense', -1700)
    r('Phone', 'Bill', 'Expense', -85)
    r('Electric', 'Bill', 'Expense', -(120 + (m % 4) * 15))
    r('Orchard Rewards Card', 'Credit Card', 'Expense', -(700 + (m % 3) * 50) * (y >= 2026 ? 1.12 : 1))
    r('Groceries', 'Food', 'Expense', -(900 + (m % 2) * 60))
    if (k > vacant) r('Harbor Rent', 'Harbor Flat', 'Income', 1450)
    r('Harbor Mortgage', 'Harbor Flat', 'Expense', -980)
    r('Harbor HOA', 'Harbor Flat', 'Expense', -210)
    r('Elm Rent', 'Elm Street', 'Income', 1800)
    r('Elm Mortgage', 'Elm Street', 'Expense', -1150)
    r('To Larkspur Savings', 'Transfer', 'Transfer', -300)
    if (!noBalances) {
      r('chk', 'Balance', 'Balance', 3200 + (m % 5) * 100, { estimated: k === 0 })
      r('sav', 'Balance', 'Balance', 6000 + (months - k) * 300, { estimated: k === 0 })
    }
  }
  return rows
}
const MISSIONS = [
  { id: 'roof', description: 'New roof', targetAmount: 18000, targetDate: { year: 2028, month: 6 }, checked: true, status: 'active' },
  { id: 'trip', description: 'Lake trip', targetAmount: 3000, targetDate: { year: 2027, month: 7 }, checked: false, status: 'active' },
]
const use = (rows, missions = MISSIONS) => { ctx.current = { instances: rows, templates: TEMPLATES, missions } }
const html = (view) => { if (view) store.set('bt.trendsView', view); return renderToStaticMarkup(<Trends />) }
const text = (h) => h.replace(/<pre[^>]*>[^<]*<\/pre>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/<!-- -->/g, '')
  .replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const charts = (h) => [...h.matchAll(/data-chart="(\w+)">([^<]*)</g)].map((m) => ({ kind: m[1], data: JSON.parse(m[2].replace(/&quot;/g, '"')) }))
const refs = (h) => [...h.matchAll(/data-ref="([^"]*)" data-label="([^"]*)"/g)].map((m) => ({ y: Number(m[1]), label: m[2] }))
const ledger = (rows) => A.buildLedger({ instances: rows, templates: TEMPLATES, rentalGroups: ['Harbor Flat', 'Elm Street'], today: clock.today })
const BAD_TEXT = /NaN|undefined|Infinity|\$-|null/

// The property tests in this file check thousands of cases. Each takes a few hundred milliseconds on an idle
// machine and some seconds when the machine is busy (60 busy loops beside the suite: up to 10 s for one
// test before they were cut into slices). UNDER_LOAD is the room each slice gets in place of vitest's
// default 5 s, so a busy machine alone cannot fail one; the cases and checks are all still there.
const UNDER_LOAD = { timeout: 60_000 }

describe('the switcher', () => {
  it('four views under the title, Health first and the default; each a 44 px target', () => {
    use(household())
    const h = html()
    expect(VIEWS.map(([, n]) => n)).toEqual(['Health', 'Flow', 'Long view', 'All charts'])
    const tabs = [...h.matchAll(/<button[^>]*role="tab"[^>]*aria-selected="(true|false)"[^>]*class="([^"]*)"[^>]*>([^<]*)</g)]
    expect(tabs.map((t) => t[3])).toEqual(['Health', 'Flow', 'Long view', 'All charts'])
    expect(tabs.map((t) => t[1])).toEqual(['true', 'false', 'false', 'false'])
    for (const t of tabs) expect(t[2]).toContain('min-h-[44px]')
    expect(h.indexOf('📈 Trends')).toBeLessThan(h.indexOf('role="tablist"'))
  })
  it('the chosen view is remembered in browser storage, and a stored view that is no view falls back to Health', () => {
    use(household())
    for (const [k] of VIEWS) expect(html(k)).toMatch(new RegExp(`aria-selected="true"[^>]*>${VIEWS.find(([x]) => x === k)[1]}<`))
    store.set('bt.trendsView', 'nonsense')
    expect(html()).toMatch(/aria-selected="true"[^>]*>Health</)
  })
  it('every button on every view is at least 44 px', () => {
    use(household())
    for (const [k] of VIEWS) {
      for (const b of html(k).matchAll(/<button[^>]*class="([^"]*)"/g)) expect(b[1]).toMatch(/min-h-\[44px\]/)
    }
  })
})

describe('Health on the made-up household', () => {
  const rows = household({ vacant: 4 })
  const H = A.healthRead(ledger(rows))
  let h, t
  beforeAll(() => { use(rows); h = html('health'); t = text(h) })
  it('opens with the one-sentence verdict on what was kept of each dollar, against the 12 months before', () => {
    expect(t).toContain(`In the 12 months to December 2026 you kept ${H.kept.cents}¢ of every dollar that came in. In the 12 before, ${H.kept.prior}¢. Kept means moved to savings or left in the account.`)
  })
  it('six vital signs, each with a verdict chip that carries an icon and a word', () => {
    for (const title of ['Share of income kept', 'Cushion', 'Bills that do not move', 'Spending against the year before', 'Rentals after their costs', 'Share of income to debt payments']) {
      expect(t).toContain(title)
    }
    const chips = [...t.matchAll(/(✓ On track|◐ Watch|! Act|– None marked|– Not enough data|– No balance on record|– No rentals)/g)].map((m) => m[1])
    expect(chips).toHaveLength(6)
    expect(chips[5]).toBe('– None marked')
  })
  it('each figure is the library figure, and each card names its yardstick with its values', () => {
    expect(t).toContain(`${H.kept.cents}¢ of each $1`)
    expect(t).toContain(`${H.cushion.months} months`)
    expect(t).toContain(`${H.fixed.share}% of income`)
    expect(t).toContain('Yardstick: 15¢ or more of each dollar on track, 10 to 15¢ watch, under 10¢ act.')
    expect(t).toContain('Yardstick: 6 months of spending or more on track, 3 to 6 watch, under 3 act.')
    expect(t).toContain('Yardstick: 50% of income or less on track, 50 to 65% watch, above 65% act.')
    expect(t).toContain('Yardstick: Spending growing no faster than income on track, faster watch, more than 5 points faster act.')
    expect(t).toContain("Yardstick: On track when every rental's 12-month net is zero or better; watch when one is below zero; act when the rentals together are below zero.")
    expect(t).toContain('Counted as not moving: a bill that came due at least 2 times in the months read (up to 12), not on a card, at one amount each time to within 1%, or repriced now and then with each amount held 3 times or more in a row (the first and last amounts may show fewer times where the months read cut them off, as long as one amount held 3 times or more); it counts at what was paid.')
  })
  it('the yardsticks are drawn on the charts', () => {
    const ys = refs(h).map((r) => r.y)
    for (const y of [15, 10, 6, 3, 50, 65, 0]) expect(ys).toContain(y)
    expect(ys).toContain(H.growth.incomePct)
    expect(ys).toContain(H.growth.incomePct + 5)
  })
  it('the charts end on the figures their cards show', () => {
    const c = charts(h)
    expect(c[0].data.at(-1).value).toBe(H.kept.cents)
    expect(c[1].data.at(-1).value).toBe(H.cushion.months)
    expect(c[2].data.at(-1).value).toBe(H.fixed.share)
  })
  it('every chart tooltip names the month in full', () => {
    const tips = [...h.matchAll(/data-tip=""><div[^>]*><div class="text-slate-400">([^<]*)</g)].map((m) => m[1])
    expect(tips.length).toBe(charts(h).length)
    for (const name of tips) expect(name).toMatch(/^(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}$/)
  })
  it('"Look here first": up to three findings, each priced a month and a year, with the rule; and the not-advice line', () => {
    expect(t).toContain('Look here first')
    const found = [...h.matchAll(/data-finding="([^"]+)"/g)].map((m) => m[1])
    expect(found).toEqual(H.findings.map((f) => f.key))
    expect(found.length).toBeGreaterThan(0)
    expect(found.length).toBeLessThanOrEqual(3)
    for (const f of H.findings) {
      expect(t).toContain(`$${f.perMonth.toLocaleString()} a month $${f.perYear.toLocaleString()} a year`)
      expect(t).toContain(f.rule)
    }
    expect(t).toContain('These are rules of thumb, not financial advice.')
  })
  it('with no bill marked, the debt card says so and where to mark one', () => {
    expect(t).toContain('No bill is marked as a debt payment, so there is nothing to count. To mark one, open the bill under More, then Bills & Income, and turn on “This is a debt payment”.')
    expect(t).not.toContain('Not set up')
  })
  it('says nothing that is not a figure', () => { expect(t).not.toMatch(BAD_TEXT) })
})

describe('Flow on the made-up household', () => {
  const rows = household()
  const L = ledger(rows)
  let h, t
  beforeAll(() => { use(rows); h = html('flow'); t = text(h) })
  it('the typical month: every part in the legend, the shown dollars summing to the income shown', () => {
    const tm = A.typicalMonth(L)
    const parts = [...h.matchAll(/data-part="([^"]+)"[^>]*>.*?font-mono[^>]*>(?:▼ )?(-?)\$([\d,]+)</g)]
    expect(parts.map((p) => p[1])).toEqual(tm.parts.map((p) => p.key))
    const shown = parts.map((p) => (p[2] ? -1 : 1) * Number(p[3].replace(/,/g, '')))
    expect(shown.reduce((s, v) => s + v, 0)).toBe(Math.round(tm.income / 100))
    expect(t).toContain(`Income $${Math.round(tm.income / 100).toLocaleString()} 100%`)
    expect(parts.map((p) => p[1])).toContain('Rentals')
    expect(parts.map((p) => p[1])).not.toContain('Harbor Flat')
  })
  it('kept month by month with the 12-month average drawn over it', () => {
    const c = charts(h).find((x) => x.kind === 'composed')
    expect(c.data.map((p) => p.kept)).toEqual(A.lastWindow(L).map((r) => r.kept))
    expect(c.data.at(-1).avg).toBe(A.keptPace(L))
  })
  it('levers either side of zero, each with its year', () => {
    const lv = A.levers(L)
    expect(lv.length).toBeGreaterThan(0)
    const first = lv[0]
    const perMonth = Math.round(Math.abs(first.delta) / 100)
    expect(t).toContain(`${first.group} ${first.delta > 0 ? '▲' : '▼'} $${perMonth.toLocaleString()}/mo $${(perMonth * 12).toLocaleString()}/yr`)
  })
  it('each active mission against the savings balance now, with the pace it needs and the pace kept', () => {
    const ms = A.missionsRead(L, MISSIONS)
    // January's row is the app's estimate, moved from what was typed in December: said so, and not as today's
    expect(t).toContain(`Savings estimated for January 2027 from the balance last entered (December 2026): $${Math.round(ms.savings.savings / 100).toLocaleString()}. Every mission`)
    expect(t).not.toContain('Savings now')
    expect([...h.matchAll(/data-mission="([^"]+)"/g)].map((m) => m[1])).toEqual(['trip', 'roof'])
    expect(t).toContain('New roof $18,000 by June 2028, 17 months away')
    const roof = ms.rows.find((r) => r.id === 'roof')
    expect(t).toContain(`Needs $${Math.round(roof.need / 100).toLocaleString()}/mo`)
  })
  it('the months to a three- and a six-month cushion at the pace kept', () => {
    const r = A.cushionReach(L)
    for (const c of [r.three, r.six]) {
      const line = t.match(new RegExp(`${c.months} months \\(\\$[\\d,]+\\): ([^.]*)\\.`))
      expect(line).not.toBeNull()
      // already there follows the months Health prints; within a rounding, the dollars short are named
      if (c.monthsToGo === 0) {
        expect(A.healthRead(L).cushion.months).toBeGreaterThanOrEqual(c.months)
        expect(line[1]).toBe(c.within ? `✓ already there as Health rounds it; the cash is $${(A.dollars(c.target) - A.dollars(r.cash.cash)).toLocaleString('en-US')} short of it in dollars` : '✓ already there')
      }
      else if (c.monthsToGo != null) expect(line[1]).toContain(`${c.monthsToGo} month`)
    }
  })
  it('says nothing that is not a figure', () => { expect(t).not.toMatch(BAD_TEXT) })
})

describe('Long view on the made-up household', () => {
  const rows = household()
  const L = ledger(rows)
  let h, t
  beforeAll(() => { use(rows); h = html('long'); t = text(h) })
  it("each year's bar, and its squares summing to it", () => {
    const years = A.yearsRead(L)
    const bars = charts(h)[0].data
    expect(bars.map((b) => b.kept)).toEqual(years.map((y) => y.kept))
    for (const y of years) {
      const cells = [...h.matchAll(new RegExp(`data-cell="${y.y}-(\\d+)" data-band="(-?\\d)"`, 'g'))]
      expect(cells).toHaveLength(12)
      const sum = A.seasonsRead(L).rows.find((r) => r.y === y.y).cells.reduce((s, c) => s + (c.kept || 0), 0)
      expect(sum).toBe(y.kept)
    }
    expect(t).toContain('* Part of a year: 2024 has 6 complete months.')
  })
  it('the seasons name each square in full, mark short months, and name the ends of the scale', () => {
    expect(h).toMatch(/<title>(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}: (kept|short) \$[\d,]+<\/title>/)
    expect(t).toMatch(/short \$[\d,]+\+ 0 kept \$[\d,]+\+/)
    expect(t).toContain('Short months carry a − mark.')
    expect(t).toContain('December 2026: kept $') // the readout starts on the latest month
  })
  it('cash over time with the three- and six-month lines; its last point over spending is the cushion', () => {
    const H = A.healthRead(L)
    const cash = charts(h).find((c) => c.kind === 'line').data
    expect(cash.at(-1).cash).toBe(H.cushion.cash.cash)
    expect(Math.round((cash.at(-1).cash / H.cushion.avgSpend) * 10) / 10).toBe(H.cushion.months)
    const ys = refs(h).map((r) => r.y)
    expect(ys).toContain(3 * H.cushion.avgSpend)
    expect(ys).toContain(6 * H.cushion.avgSpend)
  })
  it('each rental as a business: net a month, months rent came in, spending as a share of rent, its own chart, no verdict', () => {
    for (const r of A.rentalBusiness(L)) {
      expect(t).toContain(`Rent came in ${r.monthsIn} of 12 months`)
      expect(t).toContain(`Spending ${r.costShare}% of rent`)
    }
    expect([...h.matchAll(/data-rental="([^"]+)"/g)].map((m) => m[1])).toEqual(['Harbor Flat', 'Elm Street'])
    expect(t).toContain('Spending as a share of rent is shown without a rule of thumb')
  })
  it('says nothing that is not a figure', () => { expect(t).not.toMatch(BAD_TEXT) })
})

describe('three months of history', () => {
  beforeAll(() => use(household({ months: 3 })))
  it('Health says how many months it has and that there is no year to compare', () => {
    const t = text(html('health'))
    expect(t).toContain('In the 3 complete months on record (October to December 2026) you kept')
    expect(t).toContain('There is no earlier year on record to set it against.')
    expect(t).toContain('This needs at least 3 months on record in both this year and the year before; there are 0.')
    expect(t).not.toMatch(BAD_TEXT)
  })
  it('Flow and Long view say what they lack, and nothing reads NaN', () => {
    const f = text(html('flow'))
    expect(f).toContain('This needs 3 complete months in each of the last two years')
    expect(f).not.toMatch(BAD_TEXT)
    const l = text(html('long'))
    expect(l).toContain('* Part of a year: 2026 has 3 complete months.')
    expect(l).toContain('a month (the last 3 complete months).')
    expect(l).toContain('The last 3 complete months, one bar a month.')
    expect(l).not.toMatch(/last 12/)
    expect(l).not.toMatch(BAD_TEXT)
  })
})

describe('no balance rows', () => {
  beforeAll(() => use(household({ noBalances: true })))
  it('the cushion says what it lacks rather than reading $0 or 0 months', () => {
    const t = text(html('health'))
    expect(t).toContain('– No balance on record')
    expect(t).toContain('No checking or savings balance is on record, so there is no cushion to measure.')
    expect(t).not.toContain('0 months')
    expect(t).not.toMatch(BAD_TEXT)
  })
  it('Flow with no mission says where to set one up', () => {
    use(household(), [])
    const t = text(html('flow'))
    expect(t).toContain('No active mission with a target and a month. Set one up on the Missions tab.')
    expect(t).not.toMatch(/Projections/)
    use(household({ noBalances: true }))
  })
  it('Flow cannot price the missions or the cushion, and says so', () => {
    const t = text(html('flow'))
    expect(t).toContain('No savings balance is on record, so the pace a mission needs cannot be worked out.')
    expect(t).toContain('No checking or savings balance is on record, so the months to a cushion cannot be worked out.')
    expect(t).not.toMatch(BAD_TEXT)
  })
  it('Long view has no cash chart and says why', () => {
    const t = text(html('long'))
    expect(t).toContain('No checking or savings balance is on record. Type a balance on the Month screen to see this.')
    expect(t).not.toMatch(BAD_TEXT)
  })
})

describe('nothing on record at all', () => {
  it('every view says so and none reads NaN', () => {
    use([], [])
    for (const v of ['health', 'flow', 'long']) {
      const t = text(html(v))
      expect(t).not.toMatch(BAD_TEXT)
    }
    expect(text(html('health'))).toContain('There is no complete month with income on record yet, so there is nothing to judge.')
  })
})

describe('yardstick labels', () => {
  // Each chart's yardstick lines, as [y, label, position]; a chart is its <pre> and what follows it.
  const perChart = (h) => h.split('<pre data-chart=').slice(1)
    .map((c) => [...c.matchAll(/data-ref="([^"]*)" data-label="([^"]*)" data-pos="([^"]*)"/g)].map((m) => [Number(m[1]), m[2], m[3]]))
    .filter((r) => r.length === 2)
  it('where a chart has two yardstick lines, the upper label sits above its line and the lower below its own, so they never meet', () => {
    use(household())
    const pairs = [...perChart(html('health')), ...perChart(html('long'))]
    expect(pairs.length).toBe(4) // kept, cushion and fixed bills on Health; cash on Long view
    for (const pair of pairs) {
      const [lower, upper] = [...pair].sort((a, b) => a[0] - b[0])
      expect(upper[2]).toMatch(/^insideBottom/) // Recharts draws "insideBottom" text above a horizontal line
      expect(lower[2]).toMatch(/^insideTop/) // and "insideTop" text below it
    }
  })
  it('each label in a pair is told where the other line is, so it can keep clear of it when the two lines run close', () => {
    use(household())
    const pairs = [...html('health').split('<pre data-chart='), ...html('long').split('<pre data-chart=')].slice(1)
      .map((c) => [...c.matchAll(/data-ref="([^"]*)" data-label="([^"]*)" data-pos="[^"]*" data-others="([^"]*)"/g)].map((m) => [m[1], m[2], m[3]]))
      .filter((r) => r.length === 2)
    expect(pairs.length).toBe(4)
    for (const [a, b] of pairs) expect([a[2], b[2]]).toEqual([b[0], a[0]])
  })
})

describe('the growth chart scale', () => {
  it('rounds each end outward to a whole percent, so no end tick reads like 30.9%', async () => {
    const { growthDomain } = await import('./trends/Health.jsx')
    const [lo, hi] = growthDomain({ incomePct: 1.1 })
    expect([lo(-1.1), hi(30.9)]).toEqual([-2, 31])
    expect([lo(2.5), hi(3)]).toEqual([0, 9]) // 0 at least; 1.1 + 5 + 2 = 8.1 rounds up to 9
    const [lo2] = growthDomain({ incomePct: -3.4 })
    expect(lo2(1)).toBe(-4) // income's own line below 0 stays on the scale
  })
})

describe("Flow's white mark is for spending greater than income, and parts below zero are drawn under the bar (reader S, D2 to D4)", () => {
  const saved = clock.today
  beforeAll(() => { clock.today = { y: 2027, m: 2, day: 10 } })
  afterAll(() => { clock.today = saved })
  // December 2025 to February 2027: income 5,000, housing 2,000, food 1,000, checking 3,000, savings 10,000 each month.
  const base = (extra = () => []) => {
    const rows = []
    for (let k = 14; k >= 0; k--) {
      const { y, m } = addMonths(2027, 2, -k)
      const r = (key, category, type, amount, more = {}) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount, ...more })
      r('pay', 'Pay', 'Income', 5000); r('rent', 'Housing', 'Expense', -2000); r('food', 'Food', 'Expense', -1000)
      r('chk', 'Balance', 'Balance', 3000); r('sav', 'Balance', 'Balance', 10000)
      extra(r)
    }
    return rows
  }
  const flow = (rows) => { use(rows, []); const h = html('flow'); return { h, t: text(h) } }
  const MARK = 'The white mark is where income ran out'
  it('S, spending 3,000 of 5,000 with 500 moved to savings: no mark, no strip', () => {
    const { h, t } = flow(base((r) => r('save', 'Transfer', 'Transfer', -500)))
    expect(t).not.toContain(MARK)
    expect(h).not.toContain('data-mark')
    expect(h).not.toContain('data-sources')
  })
  it('D2, 400 a month taken out of savings: no mark; the strip shows it in red and says so', () => {
    const { h, t } = flow(base((r) => r('save', 'Transfer', 'Transfer', 400)))
    expect(t).not.toContain(MARK)
    expect(h).not.toContain('data-mark=')
    expect(h).toContain('data-below="savings"')
    expect(t).toContain('The striped strip under the bar is what paid for it: income $5,000 + $400 taken out of savings = $5,400, the whole bar.')
    // without colour: the list's chip for the part below zero carries the strip's stripes, and the strip part has a gap before it
    expect(h).toMatch(/data-part="savings"(?:(?!<\/li>).)*#7f1d1d 4px 7px/)
    expect(h).toMatch(/data-below="savings" class="[^"]*border-l-2[^"]*"/)
    expect(t).toContain('In the list, a part below zero has ▼ and a minus sign, and the strip\'s stripes on its chip.')
    expect(h).toMatch(/data-part="savings"(?:(?!<\/li>).)*▼ (?:<!-- -->)?-/)
    // the below-zero stripes lean the other way from Moved to savings' green ones, so they differ without colour
    expect(h).toMatch(/data-below="savings"[^>]*repeating-linear-gradient\(45deg/)
  })
  it('a part above zero keeps its own colour on its chip, not the stripes', () => {
    const { h } = flow(base((r) => r('save', 'Transfer', 'Transfer', -500)))
    expect(h).not.toMatch(/data-part="savings"(?:(?!<\/li>).)*#7f1d1d 4px 7px/)
    expect(h).toMatch(/data-part="savings"(?:(?!<\/li>).)*repeating-linear-gradient\(135deg/)
  })
  it('a long group name in the typical month wraps whole instead of being cut', () => {
    const name = "Children's Activities, Lessons and Summer Camp"
    const { h, t } = flow(base((r) => r('camp', name, 'Expense', -300)))
    expect(t).toContain(name)
    expect(h).not.toMatch(/data-part="[^"]*"(?:(?!<\/li>).)*truncate/)
  })
  it('D3, a refund larger than its group: no mark; Other below zero is drawn and named', () => {
    const { h, t } = flow(base((r) => { r('shop', 'Shopping', 'Expense', -100); r('ref', 'Shopping', 'Expense', 600, { isCredit: true }) }))
    expect(t).not.toContain(MARK)
    expect(h).toContain('data-below="Other"')
    expect(t).toContain('income $5,000 + $500 from Other being below zero (refunds larger than its spending, or bills on cards with no card payment) = $5,500, the whole bar.')
  })
  it('D4, card bills with no card payment: no mark; Other below zero is drawn and named', () => {
    const { h, t } = flow(base((r) => r('sub', 'Subscription', 'Expense', -500, { onCard: true })))
    expect(t).not.toContain(MARK)
    expect(h).toContain('data-below="Other"')
    expect(t).toContain('income $5,000 + $500 from Other being below zero')
  })
  it('spending 5,600 of 5,000: the mark and its sentence, and the 600 that came out of the account in red under the bar', () => {
    const { h, t } = flow(base((r) => r('trip', 'Travel', 'Expense', -2600)))
    expect(t).toContain(`${MARK}: more went out than came in.`)
    expect(h).toContain('data-mark')
    expect(h).toContain('data-below="left"')
    expect(t).toContain('income $5,000 + $600 out of the account = $5,600, the whole bar.')
    // the mark sits at income's share of the bar: 5,000 of 5,600
    expect(h).toMatch(/data-mark="true" class="[^"]*" style="left:89\.28571428571429%"/)
  })
})

describe('the reader\'s wording lines', () => {
  let ht, ft
  beforeAll(() => { use(household()); ht = text(html('health')); ft = text(html('flow')) })
  it("Health's cushion card says what each reads when the missions' savings and the cushion's differ, and the same money only when they match", () => {
    // this month's savings row is the app's estimate, 300 above the last one typed
    expect(ht).toMatch(/Missions are measured against \$15,000 of savings \([A-Z][a-z]+ \d{4}, as on the Missions tab\); this cushion counts \$14,700 of savings\./)
    expect(ht).not.toContain('draw on the same money')
    use(household().map((r) => ({ ...r, estimated: false })))
    expect(text(html('health'))).toContain('Every mission and this cushion draw on the same money.')
    use(household())
  })
  it("Flow's missions panel says the Missions tab counts only ticked missions", () => {
    expect(ft).toContain('Every active mission is listed here; the figure to save each month on the Missions tab counts only the missions ticked there.')
  })
  it('the bills card says what the rule left out, a month', () => {
    expect(ht).toMatch(/Left out: \$[\d,]+ a month of steady bills paid by card, \$[\d,]+ a month of bills whose amount changed from one time to the next( \(largest: [^)]+\))?\./)
  })
})

describe('a rental on record part of the window says so, and the parts add to the total (reader N1, R1)', () => {
  it('Elm Street four months: +$400 over 4 months on Health and Long view', () => {
    const saved = clock.today
    clock.today = { y: 2027, m: 3, day: 10 }
    const rows = []
    for (let k = 24; k >= 1; k--) {
      const { y, m } = addMonths(2027, 3, -k)
      const r = (key, category, type, amount) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount })
      r('pay', 'Pay', 'Income', 5000); r('food', 'Food', 'Expense', -1000)
      if (k <= 4) { r('Elm Rent', 'Elm Street', 'Income', 1000); r('Elm Costs', 'Elm Street', 'Expense', -600) }
    }
    use(rows, [])
    const ht = text(html('health')), lt = text(html('long'))
    clock.today = saved
    expect(ht).toContain('+$400 a month')
    expect(ht).toContain('Elm Street +$400 over 4 months')
    expect(lt).toContain('Average over 4 months on record')
    expect(lt).toContain('Rent came in 4 of 4 months')
  })
})

describe('the seasons bands stay apart for red-green colour-blind readers', () => {
  // Machado 2009 at full severity, CIE76 difference: the reader's own check (cvd.ts).
  const M = {
    deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
    protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  }
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const lab = ([r, g, b]) => {
    const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
    const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b, Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
    return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))]
  }
  const seen = (hex, m) => { const l = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255)); return lab(m.map((row) => Math.min(1, Math.max(0, row[0] * l[0] + row[1] * l[1] + row[2] * l[2])))) }
  it('every neighbouring pair is at least 15 apart under deuteranopia and protanopia', async () => {
    const { BAND_COLORS } = await import('./trends/LongView.jsx')
    const order = [-3, -2, -1, 1, 2, 3]
    for (const m of Object.values(M)) {
      for (let i = 1; i < order.length; i++) {
        const a = seen(BAND_COLORS[order[i - 1]], m), b = seen(BAND_COLORS[order[i]], m)
        expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThanOrEqual(15)
      }
    }
  })
})

describe("a lever's group name is never cut short", () => {
  it('a long name of the owner\'s own is printed whole, on its own line that wraps', () => {
    const LONG = "Children's Activities, Lessons and Summer Camp"
    const rows = []
    for (let k = 24; k >= 1; k--) {
      const { y, m } = addMonths(2027, 1, -k)
      const r = (key, category, type, amount) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount })
      r('pay', 'Pay', 'Income', 6000); r('food', 'Food', 'Expense', -1000)
      r('kids', LONG, 'Expense', k > 12 ? -200 : -450)
    }
    use(rows, [])
    const h = html('flow')
    const li = h.match(/<li[^>]*data-lever="Children&#x27;s Activities, Lessons and Summer Camp"[\s\S]*?<\/li>/)
    expect(li).not.toBeNull()
    expect(li[0]).toMatch(/<span class="block break-words text-slate-200" data-lever-name="true">Children&#x27;s Activities, Lessons and Summer Camp<\/span>/)
    // nothing in any lever row may cut text off
    for (const row of h.match(/<li[^>]*data-lever=[\s\S]*?<\/li>/g)) expect(row).not.toMatch(/truncate|text-ellipsis|overflow-hidden/)
  })
  it("a long mission name is printed whole too, and nothing on Flow cuts text off", () => {
    const LONG = 'Second-hand camper van for the long summer road trip'
    use(household(), [{ id: 'van', description: LONG, targetAmount: 26000, targetDate: { year: 2029, month: 5 }, checked: true, status: 'active' }])
    const h = html('flow')
    const li = h.match(/<li[^>]*data-mission="van"[\s\S]*?<\/li>/)
    expect(li).not.toBeNull()
    expect(li[0]).toContain(LONG)
    expect(h).not.toMatch(/truncate|text-ellipsis/)
  })
})

// ------------------------------------------------------------------ second read: axes, zero lines, carried cash, left-out bills, rentals
const P = await import('./trends/parts.jsx')
/** Each chart in order, with the fixed scale its axis printed (null when its axis sets none). */
const chartAxes = (h) => {
  const out = []
  for (const m of h.matchAll(/data-chart="(\w+)">([^<]*)<|data-yaxis="([^"]*)"/g)) {
    if (m[1]) out.push({ kind: m[1], data: JSON.parse(m[2].replace(/&quot;/g, '"')), axis: null })
    else if (out.length) out[out.length - 1].axis = JSON.parse(m[3].replace(/&quot;/g, '"'))
  }
  return out
}
/** What a money axis must be: $0 on it and inside the plot (never its top edge), every value in range, ticks round, evenly spaced and distinct as printed. */
const sound = (axis, values) => {
  const v = values.filter(Number.isFinite)
  const [lo, hi] = axis.domain
  expect(lo).toBeLessThanOrEqual(0)
  expect(hi).toBeGreaterThan(0)
  expect(lo).toBeLessThanOrEqual(Math.min(0, ...v))
  expect(hi).toBeGreaterThanOrEqual(Math.max(0, ...v))
  // a value below zero never sits on the bottom edge, where the x-axis would hide a line drawn there
  if (v.some((x) => x < 0)) expect(lo).toBeLessThan(Math.min(...v))
  if (axis.ticks) {
    expect(axis.ticks).toContain(0)
    expect(axis.ticks[0]).toBe(lo)
    expect(axis.ticks[axis.ticks.length - 1]).toBe(hi)
    const gaps = new Set(axis.ticks.slice(1).map((t, i) => t - axis.ticks[i]))
    expect(gaps.size).toBe(1)
    expect(new Set(axis.labels).size).toBe(axis.labels.length)
    expect(axis.ticks.length).toBeLessThanOrEqual(9)
  }
}

describe("every money chart's scale holds $0, with distinct round ticks (lead, 03:51)", () => {
  const saved = clock.today
  beforeAll(() => { clock.today = { y: 2027, m: 2, day: 10 } })
  afterAll(() => { clock.today = saved })
  // Income 5,000, housing 2,000, food 1,000 a month, then whatever each case adds; `months` complete months before February 2027.
  const rowsOf = (extra = () => {}, months = 14) => {
    const rows = []
    for (let k = months; k >= 0; k--) {
      const { y, m } = addMonths(2027, 2, -k)
      const r = (key, category, type, amount, more = {}) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount, ...more })
      r('pay', 'Pay', 'Income', 5000); r('rent', 'Housing', 'Expense', -2000); r('food', 'Food', 'Expense', -1000)
      extra(r, k)
    }
    return rows
  }
  const keptAxis = (rows) => { use(rows, []); const h = html('flow'); return { h, c: chartAxes(h).find((x) => x.kind === 'composed') } }
  const keptValues = (c) => c.data.flatMap((p) => [p.kept, p.avg])
  it('all months the same, kept: from $0 up', () => {
    const { c } = keptAxis(rowsOf())
    sound(c.axis, keptValues(c))
    expect(c.axis.domain[0]).toBe(0)
  })
  it('all months short the same $250 (the over household): distinct ticks, $0 inside the plot, bars hang below it', () => {
    const { c, h } = keptAxis(rowsOf((r) => r('trip', 'Travel', 'Expense', -2250)))
    expect(c.data.filter((p) => p.kept != null).every((p) => p.kept === -25000)).toBe(true)
    sound(c.axis, keptValues(c))
    // the lowest value, -$250, sits on a step, so one more step goes under it: the average line is not lost in the x-axis
    expect(c.axis.labels).toEqual(['-$300', '-$250', '-$200', '-$150', '-$100', '-$50', '$0', '$50'])
    expect(h).not.toContain('data-zero-note')
  })
  it('all months zero: $0 to $1, and a line saying so', () => {
    const { c, h } = keptAxis(rowsOf((r) => r('more', 'Fun', 'Expense', -2000)))
    sound(c.axis, keptValues(c))
    expect(c.axis.labels).toEqual(['$0', '$1'])
    expect(h).toContain('data-zero-note="true">Every month kept exactly $0, so its bars have no height.</p>')
  })
  it('zeroScale, pinned: nothing, all zero, one value just under a step boundary', () => {
    expect(P.zeroScale([])).toEqual({ domain: [0, 100], ticks: [0, 100] })
    expect(P.zeroScale([0, null, 0])).toEqual({ domain: [0, 100], ticks: [0, 100] })
    expect(P.zeroScale([-599])).toEqual({ domain: [-600, 100], ticks: [-600, -500, -400, -300, -200, -100, 0, 100] })
    expect(P.zeroScale([45000, 120000])).toEqual({ domain: [0, 120000], ticks: [0, 20000, 40000, 60000, 80000, 100000, 120000] })
  })
  it('allZero: what prints as $0 is zero, what prints as $1 is not; no values is not all zero', () => {
    expect([[], [null], [0], [40], [-40], [50], [60], [0, 500], [0, 0]].map((v) => P.allZero(v)))
      .toEqual([false, false, true, true, true, false, false, false, true])
    expect([[0, 0], [0.1]].map((v) => P.allZero(v, (x) => x))).toEqual([true, false])
  })
  it("parts' money words at their edges: a sign only on what prints as a dollar or more, thousands as k", () => {
    expect([0, null, 40, -40, 0.4, 50, 100, -150, 123456].map(P.usdSigned)).toEqual(['$0', '$0', '$0', '$0', '$0', '+$1', '+$1', '-$2', '+$1,235'])
    expect([0, null, -123456].map(P.usd)).toEqual(['$0', '$0', '-$1,235'])
    expect([0, -123456].map(P.usdAbs)).toEqual(['$0', '$1,235'])
    expect([0, 50, -40, -60, 160, 99900, 100000, 105000, 150000, -150000, 1250000, 2000000].map(P.axisUsd))
      .toEqual(['$0', '$1', '$0', '-$1', '$2', '$999', '$1k', '$1.1k', '$1.5k', '-$1.5k', '$13k', '$20k'])
    expect([P.plural(1, 'month'), P.plural(2, 'month'), P.plural(0, 'month')]).toEqual(['1 month', '2 months', '0 months'])
    // chart text is 11 px: the smallest the screens allow, and what fits a 360 px phone
    expect([P.tick.fontSize, P.refLabel('x').fontSize]).toEqual([11, 11])
  })
  it('carriedWords sums what each account carried, to the cent before rounding', () => {
    const one = (name, v) => ({ name, v, from: { y: 2027, m: 1 } })
    expect(P.carriedWords([one('A', 100), one('B', 49)])).toBe(', of which $1 is carried: A $1 from January 2027; B $0 from January 2027')
  })
  it('carriedWords and missingWords, one account and two', () => {
    const a = { name: 'Larkspur Savings Balance', v: 1000000, from: { y: 2027, m: 1 } }, b = { name: 'Wren Savings', v: 50000, from: { y: 2026, m: 12 } }
    expect(P.carriedWords([])).toBe('')
    expect(P.carriedWords([a])).toBe(', of which $10,000 is Larkspur Savings Balance carried from January 2027')
    expect(P.carriedWords([a, b])).toBe(', of which $10,500 is carried: Larkspur Savings Balance $10,000 from January 2027; Wren Savings $500 from December 2026')
    const two = [{ name: 'Wren Savings', last: { y: 2026, m: 10 }, v: 50000 }, { name: 'Old Checking', last: null, v: 1049 }]
    expect(P.missingWords([])).toBe('')
    expect(P.missingWords(two))
      .toBe(" Wren Savings has no balance entered since October 2026, so it is left out. Old Checking has no balance entered yet, so it is left out. Enter this month's balance to count them again.")
    expect(P.missingWords(two, { cash: 251049, months: 0.8 })).toMatch(/count them again; at their last figures, \$510 in all, the cushion would be 0.8 months \(\$2,510\)\.$/)
    expect(P.missingWords([two[0]], { cash: 250000, months: null })).toMatch(/count it again; at its last figure, \$500, the cash would be \$2,500\.$/)
    expect(P.missingWords([two[0]], { cash: 250000, months: 0 })).toMatch(/the cushion would be 0 months \(\$2,500\)\.$/)
  })
  it('gapWords names each long gap with the month it used', () => {
    const g = (name, a, b, from) => ({ name, first: a, last: b, from })
    expect(P.gapWords([])).toBe('')
    expect(P.gapWords([g('Savings', { y: 2026, m: 6, idx: 1 }, { y: 2026, m: 9, idx: 4 }, { y: 2026, m: 5 }), g('Checking', { y: 2025, m: 11, idx: 1 }, { y: 2026, m: 2, idx: 4 }, { y: 2025, m: 10 })]))
      .toBe(' Savings had no balance entered from June to September 2026; those months use its May 2026 figure, and their dots are hollow. Checking had no balance entered from November 2025 to February 2026; those months use its October 2025 figure, and their dots are hollow.')
  })
  it('a single complete month', () => {
    const { c } = keptAxis(rowsOf(() => {}, 1))
    expect(c.data.length).toBe(1)
    sound(c.axis, keptValues(c))
  })
  it('a mix of kept and short months: $0 between, bars on both sides', () => {
    const { c } = keptAxis(rowsOf((r, k) => { if (k % 3 === 0) r('trip', 'Travel', 'Expense', -3100) }))
    const v = keptValues(c)
    expect(Math.min(...v.filter(Number.isFinite))).toBeLessThan(0)
    sound(c.axis, v)
  })
  it('every other money chart in the three views takes the same scale, for a household short every month with a rental losing every month', () => {
    const rows = rowsOf((r) => { r('trip', 'Travel', 'Expense', -2250); r('hr', 'Harbor Flat', 'Income', 900); r('hc', 'Harbor Flat', 'Expense', -1000)
      r('chk', 'Balance', 'Balance', -300) })
    use(rows, [])
    const all = ['health', 'flow', 'long'].flatMap((v) => chartAxes(html(v)))
    const money = all.filter((c) => c.axis)
    // kept (Flow), rentals (Health), years, cash and the rental's own bars (Long view)
    expect(money.length).toBe(5)
    const valuesOf = (c) => c.data.flatMap((p) => [p.kept, p.avg, p.value, p.income, p.spend, p.cash, p.net].filter((x) => x !== undefined))
    for (const c of money) sound(c.axis, valuesOf(c))
  })
  it('all-zero months under every bar chart say so: growth, rentals, years, cash, and a rental of its own', () => {
    const rows = []
    for (let k = 26; k >= 0; k--) {
      const { y, m } = addMonths(2027, 2, -k)
      const r = (key, category, type, amount) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount })
      r('pay', 'Pay', 'Income', 0); r('food', 'Food', 'Expense', 0); r('hr', 'Harbor Flat', 'Income', 0); r('hc', 'Harbor Flat', 'Expense', 0)
      r('chk', 'Balance', 'Balance', 0)
    }
    use(rows, [])
    const ht = text(html('health')), lt = text(html('long'))
    expect(lt).toContain('Nothing came in or went out in any year on record, so the bars have no height.')
    expect(lt).toContain('Every balance on record is $0, so the line runs along the zero line.')
    expect(lt).toContain('It came to exactly $0 after its costs every month on record, so its bars have no height.')
    expect(ht).toContain('The rentals came to exactly $0 after their costs every month, so the bars have no height.')
  })
  it('the growth chart at exactly 0% every month says so (reader note)', () => {
    use(rowsOf(() => {}, 26), [])
    const ht = text(html('health'))
    expect(ht).toContain('Spending matched the same month a year before in every month: each bar is 0%, so it has no height.')
  })
  it('zeroScale on any values: $0 held, values covered, ticks distinct as printed, never more than 9', UNDER_LOAD, () => {
    let seed = 7
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
    for (let n = 0; n < 3000; n++) {
      const size = 1 + Math.floor(rnd() * 13), mag = 10 ** Math.floor(rnd() * 9)
      const vals = Array.from({ length: size }, () => (rnd() < 0.1 ? null : Math.round((rnd() - (rnd() < 0.5 ? 0.5 : rnd())) * mag)))
      const s = P.zeroScale(vals)
      sound({ ...s, labels: s.ticks.map(P.axisUsd) }, vals)
    }
  })
})

describe("the reader's second read on screen: carried cash, left-out bills and the rentals headline", () => {
  const saved = clock.today
  beforeAll(() => { clock.today = { y: 2027, m: 3, day: 10 } })
  afterAll(() => { clock.today = saved })
  const rowsOf = (extra, from = 24) => {
    const rows = []
    for (let k = from; k >= 0; k--) {
      const { y, m } = addMonths(2027, 3, -k)
      const r = (key, category, type, amount, more = {}) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: more.name || key, category, type, year: y, month: m, amount, ...more })
      extra(r, k, y, m)
    }
    return rows
  }
  const cash = (r) => { r('pay', 'Pay', 'Income', 5000); r('food', 'Food', 'Expense', -3000); r('chk', 'Balance', 'Balance', 2000, { name: 'Cedar Checking Balance' }) }
  const sav = (r, amount) => r('sav', 'Balance', 'Balance', amount, { name: 'Larkspur Savings Balance' })
  it('B1: the half-entered month states the carried part', () => {
    use(rowsOf((r, k) => { cash(r); if (k > 0) sav(r, 10000) }), [])
    expect(text(html('health'))).toContain('Checking and savings: $12,000 in March 2027 (estimated), of which $10,000 is Larkspur Savings Balance carried from February 2027, over spending of $3,000 a month.')
  })
  it('C1: savings emptied and $0 entered reads $2,000, act', () => {
    use(rowsOf((r, k) => { cash(r); sav(r, k > 0 ? 10000 : 0) }), [])
    const t = text(html('health'))
    expect(t).toContain('Checking and savings: $2,000 in March 2027, over spending of $3,000 a month.')
    expect(t).toContain('0.7 months')
  })
  it('C3: rows stop in December; by March the account is left out and named missing, and Long view says so too', () => {
    use(rowsOf((r, k) => { cash(r); if (k >= 3) sav(r, 10000) }), [])
    const ht = text(html('health')), lt = text(html('long'))
    const said = 'Larkspur Savings Balance has no balance entered since December 2026, so it is left out.'
    expect(ht).toContain(`Checking and savings: $2,000 in March 2027, over spending of $3,000 a month. ${said}`)
    expect(lt).toContain(`The latest, $2,000 in March 2027. ${said}`)
    expect(ht).toContain("Enter this month's balance to count it again; at its last figure, $10,000, the cushion would be 4 months ($12,000).")
    expect(ht).toContain('A month whose balance was not typed (one the app filled in, marked estimated, or one with no row) uses the last balance typed. At the end of the record that lasts 2 months past the last one typed; after that the account is left out until a balance is entered. A balance entered as $0 counts as $0.')
    // the account drops out in the latest month itself: the words above the chart say so once, the facts do not repeat it
    expect(ht).not.toContain('From March 2027 on')
  })
  const van = [{ id: 'van', description: 'Van', targetAmount: 20000, targetDate: { year: 2028, month: 3 }, checked: true, status: 'active' }]
  it("Flow's missions say when the savings figure is from an older month, in words that are not today's", () => {
    use(rowsOf((r, k) => { cash(r); if (k >= 2) sav(r, 10000) }), van)
    expect(text(html('flow'))).toContain('Savings as last entered (January 2027): $10,000. Every mission is measured against this one balance, as on the Missions tab.')
    use(rowsOf((r) => { cash(r); sav(r, 10000) }), van)
    expect(text(html('flow'))).toContain('Savings now: $10,000 (March 2027). Every mission')
  })
  it('ssr6, on screen: savings typed once, then estimated rows: the cushion leaves it out and says what would count it; missions say so too', () => {
    // January 2026 is 14 months before March 2027; every later savings row is the app's estimate
    use(rowsOf((r, k) => { cash(r); r('sav', 'Balance', 'Balance', 10000, { name: 'Larkspur Savings Balance', estimated: k < 14 }) }), van)
    const ht = text(html('health')), ft = text(html('flow'))
    expect(ht).toContain("Checking and savings: $2,000 in March 2027, over spending of $3,000 a month. Larkspur Savings Balance has no balance entered since January 2026, so it is left out. Enter this month's balance to count it again; at its last figure, $10,000, the cushion would be 4 months ($12,000).")
    expect(ht).toContain('0.7 months')
    expect(ft).toContain('Savings as last entered (January 2026): $10,000. The cushion on Health leaves Larkspur Savings Balance out until a balance is entered.')
  })
  it("Long view's cash note: the months behind its lines, hollow dots and the latest figure only when they apply", () => {
    const note = () => text(html('long')).match(/(?:The lines are|There is no complete month of spending)[^]*?(?=How this is counted)/)[0]
    use(rowsOf((r) => { cash(r); sav(r, 10000) }), [])
    expect(note()).toContain('The lines are 3 and 6 times spending of $3,000 a month (the last 12 complete months).')
    expect(note()).not.toMatch(/hollow|The latest/)
    use(rowsOf((r, k) => { cash(r); if (k > 0) sav(r, 10000) }), [])
    expect(note()).toContain('A hollow dot is a month whose balance was not typed, using the last one typed. The latest, $12,000 in March 2027, of which $10,000 is Larkspur Savings Balance carried from February 2027.')
    use(rowsOf((r) => { cash(r); sav(r, 10000) }, 3), [])
    expect(note()).toContain('(the last 3 complete months).')
    use(rowsOf((r) => { cash(r); sav(r, 10000) }, 0), [])
    expect(note()).toContain('There is no complete month of spending to draw the cushion lines from.')
  })
  it('the fixed-bill note names the three largest bills counted, and none when none are', () => {
    const steady = [['al', 'Alder Loan', 900], ['bi', 'Birch Loan', 800], ['ce', 'Cedar Loan', 700], ['do', 'Dogwood Loan', 600]]
    use(rowsOf((r) => { r('pay', 'Pay', 'Income', 10000); for (const [k, name, v] of steady) r(k, 'Loans', 'Expense', -v, { name }) }), [])
    const t = text(html('health'))
    expect(t).toContain('it counts at what was paid. Of the bills left out')
    // the three largest are this household's own: outside the fold, which holds the rule
    expect(html('health')).toMatch(/<p class="mt-1 text-xs text-slate-400" data-facts="true">Largest: Alder Loan, Birch Loan, Cedar Loan\.<\/p><details/)
    use(rowsOf((r) => { r('pay', 'Pay', 'Income', 10000) }), [])
    expect(text(html('health'))).not.toContain('Largest:')
  })
  it('M, on screen: a gap in the middle is carried, and both cash notes say which months used an older figure', () => {
    // June to September 2026 are 9 to 6 months before March 2027
    use(rowsOf((r, k) => { cash(r); if (k < 6 || k > 9) sav(r, 10000) }), [])
    const said = 'Larkspur Savings Balance had no balance entered from June to September 2026; those months use its May 2026 figure, and their dots are hollow.'
    expect(text(html('health'))).toContain(said)
    expect(text(html('long'))).toContain(said)
  })
  it('Q1: the insurance named, and what counting the left-out bills would make the share', () => {
    use(rowsOf((r, k, y, m) => { r('pay', 'Pay', 'Income', 10000); r('rent', 'Housing', 'Expense', -4900)
      r('v', 'Food', 'Expense', -(1000 + ((y * 12 + m - 1) % 2) * 300), { name: 'Food' })
      if ((y * 12 + m - 1) % 3 === 0) r('ins', 'Insurance', 'Expense', -((y * 12 + m - 1) >= 2026 * 12 + 9 ? 1650 : 1500), { name: 'Insurance' }) }), [])
    const t = text(html('health'))
    expect(t).toContain('49% of income')
    expect(t).toContain('Left out: $0 a month of steady bills paid by card, $1,675 a month of bills whose amount changed from one time to the next (largest repriced now and then: Insurance $525). Counted, the share would change band: with Insurance, 54%, watch.')
    // the food alternates 1,000 and 1,300: it changes every time, so it is not named
    expect(t).not.toContain('Food $1,150')
    expect(t).toContain('Of the bills left out, only one repriced now and then (at most 3 runs at one amount) is named or weighed for a change of band; one that changes every time is in the left-out total only.')
  })
  it('Q2: the half-yearly premium named; counted, 55% watch', () => {
    use(rowsOf((r, k, y, m) => { r('pay', 'Pay', 'Income', 10000); r('rent', 'Housing', 'Expense', -4950)
      if ((y * 12 + m - 1) % 6 === 0) r('ins', 'Insurance', 'Expense', -((y * 12 + m - 1) >= 2026 * 12 + 8 ? 3300 : 3000), { name: 'Insurance' }) }), [])
    const t = text(html('health'))
    expect(t).toContain('50% of income')
    expect(t).toContain('(largest repriced now and then: Insurance $525). Counted, the share would change band: with Insurance, 55%, watch.')
  })
  it('Q5: groceries, utilities and fun that change every month stay in the total, unnamed, with no band sentence', () => {
    use(rowsOf((r, k, y, m) => { const i = y * 12 + m - 1; r('pay', 'Pay', 'Income', 6000); r('rent', 'Housing', 'Expense', -2800)
      r('food', 'Food', 'Expense', -(700 + ((i * 37) % 9) * 40)); r('util', 'Utilities', 'Expense', -(150 + ((i * 11) % 7) * 12)); r('fun', 'Fun', 'Expense', -(300 + ((i * 17) % 5) * 60)) }), [])
    const t = text(html('health'))
    expect(t).toMatch(/Left out: \$0 a month of steady bills paid by card, \$[\d,]+ a month of bills whose amount changed from one time to the next\./)
    expect(t).not.toContain('largest repriced')
    expect(t).not.toContain('Counted, the share would change band')
  })
  it('V: +$67 a month on Health, each rental at its own months on Health, Long view and the finding', () => {
    use(rowsOf((r, k) => { r('pay', 'Pay', 'Income', 5000); r('food', 'Food', 'Expense', -1000)
      if (k >= 1) { r('hr', 'Harbor Flat', 'Income', 900); r('hc', 'Harbor Flat', 'Expense', -1000) }
      if (k >= 1 && k <= 4) { r('er', 'Elm Street', 'Income', 1500); r('ec', 'Elm Street', 'Expense', -1000) } }, 13), [])
    const ht = text(html('health')), lt = text(html('long'))
    expect(ht).toContain('+$67 a month')
    expect(ht).toContain('Harbor Flat -$100 · Elm Street +$500 over 4 months')
    expect(ht).toContain('The figure is the rentals together, averaged over the 12 months any rental is on record, as the bars give it.')
    expect(ht).toContain('Each rental\'s own figure is averaged over its own months.')
    expect(ht).toContain('Over the last 12 months its bills came to $100 a month more than its rent, $1,200 a year.')
    expect(lt).toContain('+$500 a month')
    expect(lt).toContain('-$100 a month')
  })
  it('N1: a single rental owned four months still reads +$400, over 4 months', () => {
    use(rowsOf((r, k) => { r('pay', 'Pay', 'Income', 5000); r('food', 'Food', 'Expense', -1000)
      if (k >= 1 && k <= 4) { r('er', 'Elm Street', 'Income', 1000); r('ec', 'Elm Street', 'Expense', -600) } }), [])
    const ht = text(html('health'))
    expect(ht).toContain('+$400 a month')
    expect(ht).toContain('Elm Street +$400 over 4 months')
    expect(ht).toContain('averaged over the 4 months any rental is on record')
  })
})

describe("the shared drawing pieces: what the mutants of parts.jsx found", () => {
  const { renderToStaticMarkup: render } = { renderToStaticMarkup }
  it('no text on any view starts with a stray "=", on the made-up household and a short one', () => {
    for (const rows of [household(), household({ months: 3, noBalances: true })]) {
      use(rows)
      for (const v of ['health', 'flow', 'long']) expect(html(v)).not.toMatch(/>=/)
    }
  })
  it("a vital sign's sub-line, chart, yardstick and note each sit in their own element", () => {
    use(household())
    const h = html('health')
    expect(h).toMatch(/<p class="mt-1 text-xs text-slate-400">Over [^<]+ kept of [^<]+ that came in\.<\/p>/)
    expect(h).toMatch(/<div class="mt-3"><div data-box-h="150"><pre data-chart="line">/)
    expect(h).toMatch(/<details class="group mt-1" data-fold="true"><summary [^>]*>.*?How this is counted<\/summary><p class="pb-1 text-xs text-slate-500">Cash is every checking and savings balance row/)
    // a card with no sub-line, no chart, no facts or no rule draws no empty element for it
    expect(h).not.toMatch(/<p class="mt-1 text-xs text-slate-400"><\/p>|<div class="mt-3"><\/div>|<p class="mt-1 text-xs text-slate-400" data-facts="true"><\/p>|<p class="pb-1 text-xs text-slate-500"><\/p>/)
  })
  it('chart heights: 150 on Health, 190 for the kept chart, 200 on Long view, 64 for each rental', () => {
    use(household())
    const heights = (v) => [...html(v).matchAll(/data-box-h="(\d+)"/g)].map((m) => Number(m[1]))
    expect(new Set(heights('health'))).toEqual(new Set([150]))
    expect(heights('flow')).toEqual([190])
    expect(new Set(heights('long'))).toEqual(new Set([200, 64]))
  })
  it("a legend key is a filled square unless it says hollow or line", () => {
    expect(render(<P.Key color="#34d399">Kept</P.Key>)).toContain('<span class="inline-block h-3 w-3 rounded-sm" style="background:#34d399"></span>Kept')
    expect(render(<P.Key color="#34d399" hollow>Left</P.Key>)).toContain('style="border:2px dashed #34d399"')
    expect(render(<P.Key color="#e2e8f0" line>Avg</P.Key>)).toContain('<span class="inline-block h-0.5 w-4" style="background:#e2e8f0"></span>Avg')
  })
  it('a tooltip draws nothing when inactive or with nothing under it', () => {
    const lines = () => [['Kept', '$1']]
    const p = [{ payload: { y: 2027, m: 1 } }]
    expect(render(<P.MonthTip active={false} payload={p} lines={lines} />)).toBe('')
    expect(render(<P.MonthTip active payload={[]} lines={lines} />)).toBe('')
    expect(render(<P.MonthTip active payload={p} lines={lines} />)).toContain('January 2027')
    expect(P.tipBox).toEqual({ background: '#0f172a', border: '1px solid #334155', borderRadius: 12, padding: '8px 10px', fontSize: 12 })
  })
  it('a reading dot: none without a place or a value; hollow and larger for an estimate', () => {
    const dot = (o) => render(<svg><P.ReadingDot dataKey="v" {...o} /></svg>)
    expect(dot({ cx: null, cy: 5, payload: { v: 1 } })).toBe('<svg></svg>')
    expect(dot({ cx: 5, cy: null, payload: { v: 1 } })).toBe('<svg></svg>')
    expect(dot({ cx: 5, cy: 5, payload: { v: null } })).toBe('<svg></svg>')
    expect(dot({ cx: 5, cy: 5, payload: { v: 1 } })).toContain('r="2"')
    expect(dot({ cx: 5, cy: 5, payload: { v: 1, estimated: true } })).toMatch(/r="3.5" fill="#0f172a" stroke="#38bdf8" stroke-width="2"/)
  })
})

const F = await import('./trends/Flow.jsx')
const LV = await import('./trends/LongView.jsx')
describe('a figure stated as the difference or sum of figures printed beside it equals that difference (lead, 06:03)', () => {
  it("a mission's shortfall is the printed need less the printed pace, where the unrounded difference rounds the other way", () => {
    // tight household's "Newer car": needs $1,016.40 (prints $1,016), kept $826.60 (prints +$827): $189.80 unrounded reads $190
    expect(F.paceWords(101640, 82660)).toBe('! Short by $189 a month at the pace kept.')
    // the pace prints $500 and so does the need, though the pace is 99 cents less: covered, as printed
    expect(F.paceWords(50049, 49950)).toBe('✓ The pace kept covers it on its own.')
    expect(F.paceWords(50000, 49949)).toBe('! Short by $1 a month at the pace kept.')
    // a pace below zero adds its own shortfall; no pace on record covers nothing
    expect(F.paceWords(10000, -5000)).toBe('! Short by $150 a month at the pace kept.')
    expect(F.paceWords(10000, null)).toBe('! There is no complete month on record yet, so no pace kept to set against it.')
  })
  it('on screen, every mission row: Short by = Needs less Being kept, as printed', () => {
    use(household(), [...MISSIONS, { id: 'big', description: 'Boat', targetAmount: 900000, targetDate: { year: 2027, month: 7 }, status: 'active' }])
    const rows = [...text(html('flow')).matchAll(/Needs \$([\d,]+)\/mo\s+Being kept ([+-]?)\$([\d,]+)\/mo\s+(?:! Short by \$([\d,]+)|(✓) The pace kept covers it)/g)]
    expect(rows.length).toBeGreaterThan(1)
    const n = (s) => Number(s.replace(/,/g, ''))
    for (const [, need, sign, pace, short, ok] of rows) {
      const p = sign === '-' ? -n(pace) : n(pace)
      if (ok) expect(p).toBeGreaterThanOrEqual(n(need))
      else expect(n(short)).toBe(n(need) - p)
    }
    expect(rows.some((r) => r[4] != null)).toBe(true)
  })
  it("a year's kept is its printed in less its printed out; the table on screen holds it on every row", () => {
    expect(LV.keptPrinted({ income: 100060, spend: 40 })).toBe(100100)
    expect(LV.keptPrinted({ income: 40, spend: 100060 })).toBe(-100100)
    use(household())
    const rows = [...html('long').matchAll(/<tr data-year="(\d+)">(?:<td[^>]*>[^<]*<\/td>)((?:<td[^>]*>[^<]*<\/td>){3})<\/tr>/g)]
    expect(rows.length).toBeGreaterThan(1)
    const n = (s) => Number(s.replace(/[▼ $,]/g, ''))
    for (const [, , cells] of rows) {
      const [i, o, k] = [...cells.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1])
      expect(n(k)).toBe(n(i) - n(o))
    }
  })
  it('carried parts add to the total printed before them; the what-if total is the printed cash plus the printed figure', () => {
    const one = (name, v) => ({ name, v, from: { y: 2027, m: 1 } })
    expect(P.carriedWords([one('A', 50), one('B', 50)])).toBe(', of which $1 is carried: A $1 from January 2027; B $0 from January 2027')
    // cash $2,000.60 prints $2,001; the left-out figure $10,000.60 prints $10,001; together they print $12,002, not $12,001
    expect(P.missingWords([{ name: 'Savings', last: { y: 2026, m: 1 }, v: 1000060 }], { cash: 1200120, months: 4 }))
      .toMatch(/at its last figure, \$10,001, the cushion would be 4 months \(\$12,002\)\.$/)
  })
})

describe("the reader's fourth read on screen: typed zeros, nothing counted, drop-outs, the same money (VERDICT4)", () => {
  const saved = clock.today
  beforeAll(() => { clock.today = { y: 2027, m: 3, day: 10 } })
  afterAll(() => { clock.today = saved })
  // Pay 5,000 and food 3,000 a month from March 2025 to March 2027; balances as each case gives them
  const rowsOf = (bals) => {
    const rows = []
    for (let k = 24; k >= 0; k--) {
      const { y, m } = addMonths(2027, 3, -k)
      const r = (key, category, type, amount, more = {}) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: more.name || key, category, type, year: y, month: m, amount, ...more })
      r('pay', 'Pay', 'Income', 5000); r('food', 'Food', 'Expense', -3000)
      const at = y * 12 + m - 1
      for (const [key, name, amount, estimated] of bals(at)) r(key, 'Balance', 'Balance', amount, { name, estimated })
    }
    return rows
  }
  const mo = (y, m) => y * 12 + m - 1
  const CHK = 'Cedar Checking Balance', SAV = 'Larkspur Savings Balance'
  const van = [{ id: 'van', description: 'Van', targetAmount: 20000, targetDate: { year: 2028, month: 3 }, checked: true, status: 'active' }]
  const cushionCard = (h) => text(h).match(/Cushion [^]*?(?=Bills that do not move)/)[0]
  it('Z: savings typed $0 in November 2026: the card asks for nothing and prints no "$0" figure to restore; missions say what is still read for them', () => {
    use(rowsOf((i) => [['chk', CHK, 2000, false], ['sav', SAV, i <= mo(2026, 10) ? 10000 : 0, i > mo(2026, 11)]]), van)
    const c = cushionCard(html('health'))
    expect(c).toMatch(/Checking and savings: \$2,000 in March 2027, over spending of \$3,000 a month\. (?![^.]*has no balance)/)
    expect(c).not.toMatch(/Enter this month|at its last figure|left out:|carried from/)
    expect(c).toContain('Missions are measured against $10,000 of savings (October 2026, as on the Missions tab); this cushion counts $0 of savings.')
    expect(text(html('flow'))).toContain('Savings were entered as $0 in November 2026; missions are still measured against $10,000 from October 2026. Every mission is measured against this one balance, as on the Missions tab.')
  })
  it('Z2: a $0 typed after an estimated chain never prints a "last entered" month later than the month the figure is for', () => {
    use(rowsOf((i) => [['chk', CHK, 2000, false], ['sav', SAV, i < mo(2027, 2) ? 10000 : 0, i > mo(2026, 10) && i !== mo(2027, 2)]]), van)
    const f = text(html('flow'))
    expect(f).toContain('Savings were entered as $0 in February 2027; missions are still measured against $10,000 from January 2027.')
    expect(f).not.toMatch(/last entered \((typed )?February 2027\)/)
  })
  it('N: nothing ever typed: "No balance counts now" and a neutral chip, not 0 months and Act; which accounts and what entering would show; no line', () => {
    use(rowsOf(() => [['chk', CHK, 4000, true], ['sav', SAV, 1500, true]]), van)
    const h = html('health'), c = cushionCard(h)
    expect(c).toMatch(/^Cushion – Not measured No balance counts now No checking or savings balance counts in March 2027\./)
    expect(c).not.toMatch(/0 months|Act|\$0 in/)
    expect(c).toContain(`${CHK} has no balance entered yet, so it is left out. ${SAV} has no balance entered yet, so it is left out. Enter this month's balance to count them again; at their last figures, $5,500 in all, the cushion would be 1.8 months ($5,500).`)
    expect(h).toMatch(/">No balance has been typed for these accounts, so there is no line to draw\./)
    expect(c).not.toMatch(/From March 2025 on/)
    expect(html('long')).toMatch(/">No checking or savings balance has been typed, so there is no line to draw\./)
    expect(html('flow')).toMatch(/">No checking or savings balance counts now \(Health&#x27;s cushion says which accounts need one\)/)
  })
  it('N2: every account stale: no headline figure; the chart ends where they dropped out, and the notes say from when', () => {
    use(rowsOf((i) => [['chk', CHK, 2000, i > mo(2026, 10)], ['sav', SAV, 10000, i > mo(2026, 10)]]), van)
    const h = html('health'), c = cushionCard(h)
    expect(c).toMatch(/^Cushion – Not measured No balance counts now /)
    const line = charts(h).filter((x) => x.kind === 'line').map((x) => x.data).find((d) => d.some((p) => p.value === 4))
    expect(line.slice(-1)[0]).toMatchObject({ y: 2026, m: 12, value: 4, estimated: true })
    expect(c).toContain(`From January 2027 on, ${CHK} is left out. From January 2027 on, ${SAV} is left out.`)
    expect(text(html('long'))).toContain("Nothing counts in March 2027, so the line stops before it.")
  })
  it('E: savings typed once in January 2026: the points from April 2026 on are marked, and the note names the month', () => {
    use(rowsOf((i) => [['chk', CHK, 2000, false], ['sav', SAV, i <= mo(2026, 1) ? 10000 : 10000 + 500 * (i - mo(2026, 1)), i > mo(2026, 1)]]), van)
    const h = html('health')
    const line = charts(h).filter((x) => x.kind === 'line').map((x) => x.data).find((d) => d.some((p) => p.value === 0.7))
    expect(line.filter((p) => p.partial).map((p) => `${p.y}-${p.m}`)).toEqual(line.filter((p) => p.y * 12 + p.m - 1 >= mo(2026, 4)).map((p) => `${p.y}-${p.m}`))
    expect(line.filter((p) => p.partial).length).toBeGreaterThan(0)
    expect(line.find((p) => p.y === 2026 && p.m === 3)).toMatchObject({ estimated: true, partial: false })
    const c = cushionCard(h)
    expect(c).toContain('A square dot is a month that leaves an account out.')
    expect(c).toContain(`From April 2026 on, ${SAV} is left out.`)
    expect(c).toContain(`${SAV} has no balance entered since January 2026, so it is left out.`)
    expect(c).toContain(`Missions are measured against $17,000 of savings (March 2027, as on the Missions tab); this cushion counts $0 of savings and leaves ${SAV} out.`)
    const lv = text(html('long'))
    expect(lv).toContain(`A square dot is a month that leaves an account out. From April 2026 on, ${SAV} is left out. The latest, $2,000 in March 2027. ${SAV} has no balance entered since January 2026, so it is left out.`)
  })
  it('a square dot is drawn for a month that leaves an account out, hollow when part of it is carried', () => {
    const at = { cx: 10, cy: 20, dataKey: 'v' }
    const sq = renderToStaticMarkup(<svg><P.ReadingDot {...at} payload={{ v: 1, partial: true }} /></svg>)
    expect(sq).toMatch(/<rect x="6.5" y="16.5" width="7" height="7" fill="(?!#0f172a)[^"]+" data-dot="left-out"/)
    const hollow = renderToStaticMarkup(<svg><P.ReadingDot {...at} payload={{ v: 1, partial: true, estimated: true }} /></svg>)
    expect(hollow).toMatch(/<rect x="6.5" y="16.5" width="7" height="7" fill="#0f172a" stroke="[^"]+" stroke-width="2" data-dot="left-out"/)
    expect(renderToStaticMarkup(<svg><P.ReadingDot {...at} payload={{ v: 1, estimated: true }} /></svg>)).toMatch(/<circle [^>]*r="3.5"/)
    expect(renderToStaticMarkup(<svg><P.ReadingDot {...at} payload={{ v: 1 }} /></svg>)).toMatch(/<circle [^>]*r="2"/)
  })
  it('a left-out checking account is never named in the missions line (reader mutant)', () => {
    use(rowsOf((i) => [['chk', CHK, 2000, i > mo(2026, 10)], ['sav', SAV, 10000, false]]), van)
    const f = text(html('flow'))
    expect(f).toContain('Savings now: $10,000 (March 2027). Every mission is measured against this one balance, as on the Missions tab.')
    expect(f).not.toContain(`leaves ${CHK}`)
    expect(text(html('health'))).toContain('Every mission and this cushion draw on the same money.')
  })
  it('the missions line for savings with no balance ever typed (reader mutant)', () => {
    use(rowsOf(() => [['chk', CHK, 2000, false], ['sav', SAV, 1500, true]]), van)
    expect(text(html('flow'))).toContain(`Savings as the app filled it in for March 2027, with no balance typed yet: $1,500. The cushion on Health leaves ${SAV} out until a balance is entered. Every mission is measured against this one balance, as on the Missions tab.`)
  })
  it('the same-money sentence in words: what differs, or nothing with no savings figure', () => {
    expect(P.sameMoneyWords(null)).toBe('')
    expect(P.sameMoneyWords({ same: true, missions: 100, cushion: 100, at: { y: 2027, m: 3 } })).toBe(' Every mission and this cushion draw on the same money.')
    expect(P.sameMoneyWords({ same: false, missions: 1100000, cushion: 1000000, at: { y: 2027, m: 2 } }, []))
      .toBe(' Missions are measured against $11,000 of savings (February 2027, as on the Missions tab); this cushion counts $10,000 of savings.')
    expect(P.dropWords([{ name: 'Savings', from: { y: 2026, m: 4 }, last: { y: 2026, m: 1 } }, { name: 'Pine', from: { y: 2026, m: 5 }, last: null }]))
      .toBe(' From April 2026 on, Savings is left out. From May 2026 on, Pine is left out.')
    // one that drops out in the latest month is said by the missing words alone
    expect(P.dropWords([{ name: 'Savings', from: { y: 2027, m: 3 }, last: { y: 2026, m: 12 } }, { name: 'Pine', from: { y: 2026, m: 5 }, last: null }], { y: 2027, m: 3 }))
      .toBe(' From May 2026 on, Pine is left out.')
  })
})

describe('the follow-up batch: the small print folds, and four edges the reader found (VERDICT5)', () => {
  const saved = clock.today
  beforeAll(() => { clock.today = { y: 2027, m: 3, day: 10 } })
  afterAll(() => { clock.today = saved })
  // Pay 5,000 and food 3,000 a month for `from`+1 months to March 2027; balances as each case gives them
  const rowsOf = (bals, from = 24) => {
    const rows = []
    for (let k = from; k >= 0; k--) {
      const { y, m } = addMonths(2027, 3, -k)
      const r = (key, category, type, amount, more = {}) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: more.name || key, category, type, year: y, month: m, amount, ...more })
      r('pay', 'Pay', 'Income', 5000); r('food', 'Food', 'Expense', -3000)
      for (const [key, name, amount, estimated] of bals(y * 12 + m - 1)) r(key, 'Balance', 'Balance', amount, { name, estimated })
    }
    return rows
  }
  const mo = (y, m) => y * 12 + m - 1
  const CHK = 'Cedar Checking Balance', SAV = 'Larkspur Savings Balance'
  // every grey paragraph on a tab that is not inside a fold, by its first words
  const loose = (h) => [...h.replace(/<details[^]*?<\/details>/g, '').matchAll(/<p class="[^"]*text-slate-500[^"]*"[^>]*>([^<]{0,40})/g)].map((m) => m[1])
  it('each card\'s rule sits behind a closed "How this is counted" control, 44 px tall; no grey rule paragraph is left outside one', () => {
    use(household())
    for (const v of ['health', 'flow', 'long']) {
      const h = html(v)
      const folds = [...h.matchAll(/<details class="group mt-1" data-fold="true">(<summary class="([^"]*)">.*?How this is counted<\/summary>)/g)]
      expect(folds.length).toBeGreaterThan(1)
      for (const f of folds) expect(f[2]).toContain('min-h-[44px]')
      expect(h).not.toMatch(/<details[^>]* open/)
      // what stays out: the disclaimer under Health, the part-year line and the seasons legend on Long view
      for (const p of loose(h)) expect(p).toMatch(/^(These are rules of thumb|\* Part of a year|Each step is )/)
    }
    // opening a fold stores nothing: the only key is the view chosen
    expect([...store.keys()]).toEqual(['bt.trendsView'])
  })
  it('the words about this household\'s own figures stay outside the fold; the general rule goes inside', () => {
    // savings typed once in January 2026: carried, then left out, with square and hollow dots drawn
    use(rowsOf((i) => [['chk', CHK, 2000, i === mo(2027, 3)], ['sav', SAV, i <= mo(2026, 1) ? 10000 : 10500, i > mo(2026, 1)]]))
    const h = html('health')
    const cushion = h.match(/data-panel="Cushion"[^]*?(?=data-panel="Bills that do not move")/)[0]
    const outside = text(cushion.replace(/<details[^]*?<\/details>/g, ''))
    const inside = text(cushion.match(/<details[^]*?<\/details>/)[0])
    expect(outside).toContain(`${SAV} has no balance entered since January 2026, so it is left out. Enter this month's balance to count it again`)
    expect(outside).toContain('A hollow dot is a month whose balance was not typed, using the last one typed. A square dot is a month that leaves an account out.')
    expect(outside).toContain(`From April 2026 on, ${SAV} is left out.`)
    expect(outside).toMatch(/Missions are measured against \$[\d,]+ of savings/)
    expect(outside).toContain('Yardstick:')
    // the visible facts start with their first word, not a space left by the sentence joins
    expect(h).toMatch(/data-facts="true">A hollow dot/)
    expect(html('long')).toMatch(/data-facts="true">The lines are/)
    expect(inside).toMatch(/^ ?› How this is counted Cash is every checking and savings balance row/)
    expect(inside).not.toMatch(/Larkspur|hollow dot|square dot|Missions are/)
  })
  it('no dot legend for dots that are not drawn', () => {
    use(rowsOf(() => [['chk', CHK, 2000, false], ['sav', SAV, 10000, false]]))
    const t = text(html('health'))
    expect(t).not.toMatch(/hollow dot|square dot/)
  })
  it('reader 1: 5.95 months prints "6 months, on track" on Health, and Flow\'s reach card agrees, naming the dollars short', () => {
    use(rowsOf(() => [['chk', CHK, 17850, false]]), [])
    const ht = text(html('health'))
    expect(ht).toMatch(/Cushion ✓ On track 6 months Checking and savings: \$17,850 in March 2027/)
    expect(text(html('flow'))).toContain('6 months ($18,000): ✓ already there as Health rounds it; the cash is $150 short of it in dollars.')
    // a whole $1 under, printed months 5.9: a month to go on both
    use(rowsOf(() => [['chk', CHK, 17700, false]]), [])
    expect(text(html('health'))).toMatch(/Cushion ◐ Watch 5\.9 months/)
    expect(text(html('flow'))).toMatch(/6 months \(\$18,000\): 1 month at the pace kept/)
  })
  it('reader 2: the no-count headline is true both for accounts never typed and for accounts typed but past the limit', () => {
    use(rowsOf(() => [['chk', CHK, 4000, true]]), [])
    expect(text(html('health'))).toMatch(/Cushion – Not measured No balance counts now/)
    use(rowsOf((i) => [['chk', CHK, 2000, i > mo(2026, 12)]]), [])
    expect(text(html('health'))).toMatch(/Cushion – Not measured No balance counts now No checking or savings balance counts in March 2027\. Cedar Checking Balance has no balance entered since December 2026/)
    expect(text(html('health'))).not.toContain('No balance entered ')
  })
  it('reader 3: a mission never reads "Needs $0/mo … Short by $0"; with no complete month it says there is no pace yet', () => {
    expect(F.paceWords(40, null)).toBe('✓ Under $1 a month is still needed.')
    expect(F.paceWords(40, 0)).toBe('✓ Under $1 a month is still needed.')
    expect(F.paceWords(49, -100000)).toBe('! Short by $1,000 a month at the pace kept.')
    expect(F.paceWords(50, null)).toBe('! There is no complete month on record yet, so no pace kept to set against it.')
    // the current month only: no complete month, no pace; savings $9,999 against a $10,000 van two years out
    const van = [{ id: 'van', description: 'Van', targetAmount: 10000, targetDate: { year: 2029, month: 3 }, checked: true, status: 'active' }]
    use(rowsOf(() => [['sav', SAV, 9999, false]], 0), van)
    const ft = text(html('flow'))
    expect(ft).toMatch(/Needs \$0\/mo/)
    expect(ft).toContain('✓ Under $1 a month is still needed.')
    expect(ft).not.toMatch(/Short by \$0\b/)
  })
  it('reader 4: Long view says an account is left out once (T: both typed to December 2026, the app\'s rows since)', () => {
    use(rowsOf((i) => [['chk', CHK, 2000, i > mo(2026, 12)], ['sav', SAV, 10000, i > mo(2026, 12)]]), [])
    const lv = text(html('long'))
    expect(lv.split(`${CHK} has no balance entered since December 2026`).length).toBe(2)
    expect(lv.split(`${SAV} has no balance entered since December 2026`).length).toBe(2)
    expect(lv).not.toContain('From March 2027 on')
    expect(lv).toContain('Nothing counts in March 2027, so the line stops before it.')
  })
})

describe('the sixth read (VERDICT6): what a fold may hold, a losing pace, and the gaps it found', () => {
  const saved = clock.today
  beforeAll(() => { clock.today = { y: 2027, m: 3, day: 10 } })
  afterAll(() => { clock.today = saved })
  // `back` complete months to March 2027 and the current month; each month's rows from `make(r, k)`, k months back
  const rowsBack = (back, make) => {
    const rows = []
    for (let k = back; k >= 0; k--) {
      const { y, m } = addMonths(2027, 3, -k)
      make((key, category, type, amount, more = {}) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: more.name || key, category, type, year: y, month: m, amount, ...more }), k)
    }
    return rows
  }
  const closed = (h) => text(h.replace(/<details[^]*?<\/details>/g, ''))
  const panel = (h, title) => h.match(new RegExp(`data-panel="${title}"[^]*?(?=data-panel=|$)`))[0]
  it('M1: Levers states the months it compares outside the fold, and says "the months before" when a side is short of a year', () => {
    use(rowsBack(18, (r, k) => { r('pay', 'Pay', 'Income', 5000); r('food', 'Food', 'Expense', k > 12 ? -600 : -800) }), [])
    const h = html('flow')
    const out = closed(h)
    expect(out).toContain('Levers: what moved against the months before')
    expect(out).not.toContain('against the year before')
    expect(out).toContain('The last 12 complete months against the 6 months before them: not a full year on both sides.')
    expect(out).toMatch(/Food ▲ \$200\/mo \$2,400\/yr/)
    // the fold keeps only the general rule
    const fold = text(panel(h, 'Levers: what moved against the months before').match(/<details[^]*?<\/details>/)[0])
    expect(fold).not.toMatch(/\d/)
    // a full year on both sides: the title says so, and the line says twelve against twelve
    use(rowsBack(26, (r, k) => { r('pay', 'Pay', 'Income', 5000); r('food', 'Food', 'Expense', k > 12 ? -600 : -800) }), [])
    const full = closed(html('flow'))
    expect(full).toContain('Levers: what moved against the year before')
    expect(full).toContain('The last 12 complete months against the 12 months before them.')
    expect(F.leverWindowWords({ n: 12, priorN: 12 })).toBe('The last 12 complete months against the 12 months before them.')
    expect(F.leverWindowWords({ n: 11, priorN: 12 })).toBe('The last 11 complete months against the 12 months before them: not a full year on both sides.')
    expect(F.leverWindowWords({ n: 12, priorN: 11 })).toBe('The last 12 complete months against the 11 months before them: not a full year on both sides.')
  })
  it('the pass over every fold: no folded text holds a figure, a count or a name from this household', () => {
    use(rowsBack(18, (r, k) => { r('pay', 'Pay', 'Income', 5000); r('food', 'Food', 'Expense', k > 12 ? -600 : -800)
      if (k >= 1 && k <= 4) { r('er', 'Elm Street', 'Income', 1000); r('ec', 'Elm Street', 'Expense', -600) }
      r('chk', 'Balance', 'Balance', 4000, { name: 'Cedar Checking Balance' }) }), MISSIONS)
    for (const v of ['health', 'flow', 'long']) {
      const h = html(v)
      for (const d of h.match(/<details[^]*?<\/details>/g)) {
        // the one dollar figure a fold holds is the rule for a typed $0, the same for every household
        const t = text(d).replace('A balance entered as $0 counts as $0.', '')
        expect(t).not.toMatch(/\$|Cedar|Elm Street|Food|New roof|Lake trip/)
        // numbers left are the rules' own constants: 12, 2, 1%, 3, 15¢ and the like, never a count of this household's months
        expect(t).not.toMatch(/\b(4|6|18) (complete )?months?\b/)
      }
    }
    // the months the rentals figure covers, and the months Long view's rental bars cover, are outside
    expect(closed(html('health'))).toContain('The figure is the rentals together, averaged over the 4 months any rental is on record, as the bars give it.')
    expect(closed(html('long'))).toMatch(/The last 12 complete months, one bar a month\./)
  })
  it('S1: a need that prints $0 beside a pace kept below zero is short by the pace, as 422d74f said', () => {
    expect(F.paceWords(40, -200000)).toBe('! Short by $2,000 a month at the pace kept.')
    expect(F.paceWords(0, -200000)).toBe('! Short by $2,000 a month at the pace kept.')
    expect(F.paceWords(40, -49)).toBe('✓ Under $1 a month is still needed.') // -$0.49 prints $0: not below the need
    expect(F.paceWords(40, -50)).toBe('! Short by $1 a month at the pace kept.')
    // the three the reader found right stay right
    expect(F.paceWords(100, null)).toBe('! There is no complete month on record yet, so no pace kept to set against it.')
    expect(F.paceWords(40, null)).toBe('✓ Under $1 a month is still needed.')
    expect(F.paceWords(40, 0)).toBe('✓ Under $1 a month is still needed.')
    expect(F.paceWords(40, 500000)).toBe('✓ Under $1 a month is still needed.')
    expect(F.paceWords(100, 100)).toBe('✓ The pace kept covers it on its own.')
    expect(F.paceWords(100, null)).not.toContain('Under $1')
    // on screen: $7,000 spent on $5,000, a $10,000 mission with $9,999 saved
    const canoe = [{ id: 'canoe', description: 'Cedar strip canoe', targetAmount: 10000, targetDate: { year: 2029, month: 3 }, checked: true, status: 'active' }]
    use(rowsBack(14, (r) => { r('pay', 'Pay', 'Income', 5000); r('food', 'Food', 'Expense', -7000); r('sav', 'Balance', 'Balance', 9999, { name: 'Larkspur Savings Balance' }) }), canoe)
    const ft = text(html('flow'))
    expect(ft).toMatch(/Needs \$0\/mo/)
    expect(ft).toContain('! Short by $2,000 a month at the pace kept.')
    expect(ft).not.toContain('Under $1 a month is still needed')
  })
  it('S3: the findings fold numbers each rule as the list numbers its finding, and is not drawn when nothing stands out', () => {
    use(household())
    const h = html('health')
    const look = panel(h, 'Look here first')
    const n = (look.match(/data-finding=/g) || []).length
    expect(n).toBeGreaterThan(1)
    const fold = text(look.match(/<details[^]*?<\/details>/)[0])
    const nums = [...fold.matchAll(/ (\d)\. Shown /g)].map((m) => Number(m[1]))
    expect(nums).toEqual(Array.from({ length: n }, (_, i) => i + 1))
    // kept 40¢, 20 months of cushion, nothing growing, no rentals: nothing stands out, and no fold explains nothing
    use(rowsBack(25, (r) => { r('pay', 'Pay', 'Income', 5000); r('food', 'Food', 'Expense', -3000); r('chk', 'Balance', 'Balance', 60000, { name: 'Cedar Checking Balance' }) }), [])
    const quiet = panel(html('health'), 'Look here first')
    expect(text(quiet)).toContain('Nothing stands out by these rules right now.')
    expect(quiet).not.toContain('<details')
    // one finding (the cushion at 4 months): its rule is in the fold, numbered 1
    use(rowsBack(25, (r) => { r('pay', 'Pay', 'Income', 5000); r('food', 'Food', 'Expense', -3000); r('chk', 'Balance', 'Balance', 12000, { name: 'Cedar Checking Balance' }) }), [])
    const one = panel(html('health'), 'Look here first')
    expect((one.match(/data-finding=/g) || []).length).toBe(1)
    expect(text(one.match(/<details[^]*?<\/details>/)[0])).toContain(' 1. Shown when the cushion is under 6 months')
  })
})

// ------------------------------------------------------------------ the seventh read (VERDICT7)
describe('the seventh read: Long view money axes as wide as their widest label (S1)', () => {
  const saved = clock.today
  beforeAll(() => { clock.today = { y: 2027, m: 2, day: 10 } })
  afterAll(() => { clock.today = saved })
  // income 5,000, housing 2,000, food 1,000 a month for 26 months, then whatever a case adds
  const rowsOf = (extra = () => {}) => {
    const rows = []
    for (let k = 26; k >= 0; k--) {
      const { y, m } = addMonths(2027, 2, -k)
      const r = (key, category, type, amount) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount })
      r('pay', 'Pay', 'Income', 5000); r('rent', 'Housing', 'Expense', -2000); r('food', 'Food', 'Expense', -1000)
      extra(r, k)
    }
    return rows
  }
  const longAxes = (rows) => { use(rows, []); return chartAxes(html('long')).filter((c) => c.axis && !c.axis.hide) }
  const need = (labels) => Math.ceil(Math.max(...labels.map((s) => textWidth(s)))) + 8
  it('balances of $20 million and a year keeping $24 million: both axes widen to the widest label, past the 8 px of tick and gap', () => {
    const axes = longAxes(rowsOf((r) => { r('big', 'Pay', 'Income', 2000000); r('chk', 'Balance', 'Balance', 20000000) }))
    expect(axes.length).toBe(2) // what each year kept; cash you could reach
    for (const c of axes) {
      expect(c.axis.labels.some((s) => s.length >= 7)).toBe(true) // "$20000k" and the like
      expect(c.axis.width).toBe(need(c.axis.labels))
      expect(c.axis.width).toBeGreaterThan(44)
    }
  })
  it('where every label already fits, both axes stay 44 px, as before', () => {
    const axes = longAxes(rowsOf((r) => r('chk', 'Balance', 'Balance', 12000)))
    expect(axes.length).toBe(2)
    for (const c of axes) {
      expect(need(c.axis.labels)).toBeLessThanOrEqual(44)
      expect(c.axis.width).toBe(44)
    }
  })
  it('axisWidthFor: 44 at the least, else the widest label and the room asked for', () => {
    expect(P.axisWidthFor([], 8)).toBe(44)
    expect(P.axisWidthFor(['$0', '$5k'], 8)).toBe(44)
    const wide = '$20000k'
    expect(P.axisWidthFor(['$0', wide], 8)).toBe(Math.ceil(P.textWidth(wide)) + 8)
    expect(P.axisWidthFor(['$0', wide], 4)).toBe(Math.ceil(P.textWidth(wide)) + 4)
  })
})

// ------------------------------------------------------------------ the leftover batch (release/trends-3)
describe('Health and Flow: every axis as wide as its widest label, at any size of figure', () => {
  const saved = clock.today
  beforeAll(() => { clock.today = { y: 2027, m: 2, day: 10 } })
  afterAll(() => { clock.today = saved })
  // 26 months to January 2027, each with what `month` gives for k months back
  const rowsOf = (month) => {
    const rows = []
    for (let k = 26; k >= 0; k--) {
      const { y, m } = addMonths(2027, 2, -k)
      const r = (key, category, type, amount) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount })
      month(r, k)
    }
    return rows
  }
  const ordinary = rowsOf((r) => { r('pay', 'Pay', 'Income', 5000); r('rent', 'Housing', 'Expense', -2000); r('food', 'Food', 'Expense', -1000)
    r('hr', 'Harbor Flat', 'Income', 1400); r('hc', 'Harbor Flat', 'Expense', -1000); r('chk', 'Balance', 'Balance', 12000) })
  // $100 a month coming in, a $1 million rent and a rental losing $2 million a month, $3 trillion in the bank
  // (a 0% growth bar each month: that axis is tried at -100% below)
  const huge = rowsOf((r) => { r('pay', 'Pay', 'Income', 100); r('rent', 'Housing', 'Expense', -1000000)
    r('hr', 'Harbor Flat', 'Income', 100); r('hc', 'Harbor Flat', 'Expense', -2000000); r('chk', 'Balance', 'Balance', 3000000000000) })
  const widths = (h) => [...h.matchAll(/data-yauto="([^"]*)"|data-yaxis="([^"]*)"/g)].map((m) => JSON.parse((m[1] ?? m[2]).replace(/&quot;/g, '"')))
  it('on an ordinary household every Health axis keeps its width: 40 px for the shares, 44 for the rentals; Flow\'s kept axis 44', () => {
    use(ordinary, [])
    expect(widths(html('health')).map((a) => a.width)).toEqual([40, 40, 40, 40, 44])
    expect(widths(html('flow')).filter((a) => !a.hide).map((a) => a.width)).toEqual([44])
  })
  it('Health\'s kept axis is worked on the months its chart shows (the last 24), not on older history', () => {
    // 40 months to January 2027, one of them spending $1 million on $100 coming in. Each point of the
    // kept history is a 12-month figure, so that month moves the 12 points from it; 40 months back,
    // those are all before the chart's last 24 (the history holds 37 points here)
    const oneBad = (back) => {
      const rows = []
      for (let k = 40; k >= 0; k--) {
        const { y, m } = addMonths(2027, 2, -k)
        const r = (key, category, type, amount) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount })
        r('pay', 'Pay', 'Income', k === back ? 100 : 5000); r('rent', 'Housing', 'Expense', k === back ? -1000000 : -2000); r('chk', 'Balance', 'Balance', 12000)
      }
      return rows
    }
    use(oneBad(40), [])
    const old = widths(html('health'))[0]
    expect(old.width).toBe(40)
    // the same month among the 24 shown widens it, so the month 40 back would have, had it been counted
    use(oneBad(3), [])
    expect(widths(html('health'))[0].width).toBeGreaterThan(40)
  })
  it('Health\'s share axes ask recharts for the same scales as before: from 0 or the lowest value (cushion months floored) to the yardstick\'s room or the highest (rounded up)', () => {
    use(ordinary, [])
    const Y = A.YARDSTICKS
    const [kept, cushion, fixed] = widths(html('health'))
    expect(kept.ends).toEqual([[-3.5, 0, 0], [Y.kept.onTrack + 5, Y.kept.onTrack + 5, 250]])
    expect(cushion.ends).toEqual([[-4, 0, 0], [Y.cushion.onTrack + 1, Y.cushion.onTrack + 1, 250]])
    expect(fixed.ends).toEqual([0, [Y.fixed.watch + 10, Y.fixed.watch + 10, 250]])
  })
  it('Flow, months to a cushion, on the page, before the bar is measured: each line at its target along a bar 5% longer than cash or six months, whichever is more, the labels centred', () => {
    const bar = (h) => {
      const at = h.indexOf('aria-label="Cash ')
      const part = h.slice(at, h.indexOf('</ul>', at))
      return { cash: Number(part.match(/style="width:([\d.e-]+)%/)[1]), lines: [...part.matchAll(/style="left:([\d.e-]+)%"/g)].map((m) => Number(m[1])), centred: (part.match(/-translate-x-1\/2 whitespace-nowrap/g) || []).length }
    }
    use(ordinary, [])
    const o = bar(html('flow'))
    expect(o.lines.length).toBe(2)
    expect(o.centred).toBe(2)
    expect(o.lines[1]).toBeCloseTo(2 * o.lines[0], 6)
    expect(Math.max(o.cash, o.lines[1])).toBeCloseTo(100 / 1.05, 6)
    // $3 trillion of cash: the lines sit at a sliver of the bar, not pushed to 1%
    use(huge, [])
    const g = bar(html('flow'))
    expect(g.cash).toBeCloseTo(100 / 1.05, 6)
    expect(g.lines[0]).toBeGreaterThan(0)
    expect(g.lines[1]).toBeLessThan(0.01)
    expect(g.lines[1]).toBeCloseTo(2 * g.lines[0], 9)
  })
  it('the debt card\'s percent axis (main, 0d8260c): 40 px, as on main, where its labels fit; as wide as its widest label and 8 px where they do not', () => {
    const marked = (rows) => { use(rows, []); ctx.current = { ...ctx.current, templates: [...ctx.current.templates, { key: 'loan', name: 'Bridge Loan', type: 'Expense', category: 'Loan', active: true, debtPayment: true }] } }
    const debtAxis = () => widths(html('health')).filter((a) => a.labels?.length && a.labels.every((s) => s.endsWith('%')))
    // a loan of $450 a month on $5,000 of income: 9%, its scale to 50%
    marked(rowsOf((r) => { r('pay', 'Pay', 'Income', 5000); r('loan', 'Loan', 'Expense', -450); r('chk', 'Balance', 'Balance', 9000) }))
    const small = debtAxis()
    expect(small.length).toBe(1)
    expect(small[0].labels.at(-1)).toBe('50%')
    expect(small[0].width).toBe(40)
    // $30,000 a month on $100 of income: 30000%, its labels five digits and more
    marked(rowsOf((r) => { r('pay', 'Pay', 'Income', 100); r('loan', 'Loan', 'Expense', -30000); r('chk', 'Balance', 'Balance', 9000) }))
    const big = debtAxis()
    expect(big.length).toBe(1)
    expect(big[0].width).toBeGreaterThan(40)
    expect(big[0].width).toBe(Math.ceil(Math.max(...big[0].labels.map((s) => textWidth(s)))) + 8)
  })
  it('figures of any size: every Health axis and Flow\'s kept axis widen past the old widths, by the widest label and 8 px', () => {
    use(huge, [])
    const health = widths(html('health'))
    expect(health.length).toBe(5)
    // kept (¢), cushion (months), bills that do not move (%), growth, rentals ($)
    expect(health[3].width).toBe(40)
    for (const i of [0, 1, 2]) expect(health[i].width).toBeGreaterThan(40)
    expect(health[4].width).toBeGreaterThan(44)
    // the rentals axis has its own ticks: exactly the widest and 8
    expect(health[4].width).toBe(Math.ceil(Math.max(...health[4].labels.map((s) => textWidth(s)))) + 8)
    const kept = widths(html('flow')).filter((a) => !a.hide)
    expect(kept.length).toBe(1)
    expect(kept[0].width).toBe(Math.ceil(Math.max(...kept[0].labels.map((s) => textWidth(s)))) + 8)
    expect(kept[0].labels.some((s) => s.startsWith('-$'))).toBe(true)
  })
  it('spending at -100% against the year before: the growth axis is wide enough for "-100%" whole', () => {
    // food and rent only in the year before the last 12 months; nothing spent since
    use(rowsOf((r, k) => { r('pay', 'Pay', 'Income', 5000); if (k > 12) { r('rent', 'Housing', 'Expense', -2000); r('food', 'Food', 'Expense', -1000) } }), [])
    const h = html('health')
    expect(h).toContain('−100% spending')
    // no balance and no rental: kept, bills that do not move, growth
    const axes = widths(h)
    expect(axes.length).toBe(3)
    expect(axes[2].width).toBeGreaterThanOrEqual(Math.ceil(textWidth('-100%')) + 8)
    // the ticks recharts draws there: -100%, -70%, -40% and the domain's top, 7%
    expect(axes[2].width).toBe(Math.ceil(Math.max(...['-100%', '-70%', '-40%', '7%'].map((s) => textWidth(s)))) + 8)
  })
  it('autoAxisLabels: the domain\'s ends applied to the data, then recharts\' ticks: from the low end and the high end itself where both are set, five nice ones with an auto end', () => {
    expect(P.autoAxisLabels([], [0, 10], String)).toEqual([])
    // both ends set (Health's axes): a round step from the low end, then the high end itself
    expect(P.autoAxisLabels([3, 7], [0, (d) => Math.max(10, d)], String, false)).toEqual(['0', '3', '6', '10'])
    expect(P.autoAxisLabels([-100, 4], [(d) => Math.floor(Math.min(0, d)), (d) => Math.ceil(Math.max(d, 12))], (v) => `${v}%`, false))
      .toEqual(['-100%', '-70%', '-40%', '12%'])
    expect(P.autoAxisLabels([13000, 13291.6], [(d) => Math.min(0, Math.floor(d)), (d) => Math.max(7, Math.ceil(d))], String, false))
      .toEqual(['0', '3500', '7000', '13292'])
    // a number end reaches at least that far, as recharts does without allowDataOverflow
    expect(P.autoAxisLabels([-4, 7], [0, (d) => d], String, false)).toEqual(['-4', '-1', '2', '7'])
    expect(P.autoAxisLabels([5, 5], [5, 5], String)).toEqual(['5'])
    // an auto end (recharts' default, [0, 'auto']): five nice ticks, around the one value where the ends meet
    expect(P.autoAxisLabels([3, 7], [0, 'auto'], String)).toEqual(['0', '2', '4', '6', '8'])
    expect(P.autoAxisLabels([-5, -5], [0, 'auto'], String)).toEqual(['-7', '-6', '-5', '-4', '-3'])
    expect(P.axisWidthFor(['1'], 8, 40)).toBe(40)
    // decimals allowed unless asked otherwise (recharts' own default, and All charts' money axes)
    expect(P.autoAxisTicks([0, 1], [0, 'auto'])).toEqual([0, 0.25, 0.5, 0.75, 1])
    expect(P.autoAxisTicks([0, 1], [0, (d) => d])).toEqual([0, 0.25, 0.5, 0.75, 1])
    expect(P.autoAxisLabels([0, 1], [0, 'auto'], String)).toEqual(['0', '0.25', '0.5', '0.75', '1'])
    expect(P.autoAxisTicks([0, 1], [0, 'auto'], false)).toEqual([0, 1, 2, 3, 4])
  })
  it('the labels follow allowDecimals as recharts does: whole numbers when decimals are not allowed, quarter steps when they are', () => {
    // Health's percent and cents axes ask for whole numbers; the labels measured for their width must be the whole ones
    expect(P.autoAxisLabels([0, 1], [0, 'auto'], String, false)).toEqual(['0', '1', '2', '3', '4'])
    expect(P.autoAxisLabels([0, 1], [0, (d) => d], String, false)).toEqual(['0', '1'])
    expect(P.autoAxisLabels([0, 1], [0, 'auto'], String, true)).toEqual(['0', '0.25', '0.5', '0.75', '1'])
  })
  it('a number high end reaches at least that far, and as far as the data goes past it, as recharts draws it (no axis passes one today)', () => {
    // recharts 2 without allowDataOverflow: the larger of the number and the data's highest value
    expect(P.autoAxisTicks([3, 7], [0, 10], false).at(-1)).toBe(10)
    expect(P.autoAxisTicks([3, 12], [0, 10], false).at(-1)).toBe(12)
    expect(P.autoAxisLabels([3, 12], [0, 10], String, false)).toEqual(P.autoAxisLabels([3, 12], [0, (d) => d], String, false))
  })
})

describe('Flow, months to a cushion: the 3 mo and 6 mo labels never meet', () => {
  const words = ['3 mo', '6 mo']
  const w = words.map((s) => textWidth(s))
  it('where centred labels keep 6 px apart (a clear gap, as when set apart), they stay centred, as always (and before the bar is measured)', () => {
    expect(markerLefts([30, 60], words, 300)).toBe(null)
    expect(markerLefts([1, 2], words, 0)).toBe(null)
    // exactly 6 px between centred labels: still centred; any closer (2 or 4 px, as the reader measured and
    // as a first try had it): set apart
    const d = (w[0] + w[1]) / 2 + 6
    expect(markerLefts([30, 30 + (d / 300) * 100], words, 300)).toBe(null)
    expect(markerLefts([30, 30 + ((d - 0.5) / 300) * 100], words, 300)).not.toBe(null)
  })
  it('closer: 3 mo ends 3 px left of its line, 6 mo starts 3 px right of its own', () => {
    const lefts = markerLefts([20, 25], words, 300)
    expect(lefts[0]).toBeCloseTo(-3 - w[0])
    expect(lefts[1]).toBeCloseTo(3)
  })
  it('lines on top of each other at the bar\'s left end (cash far past six months): 3 mo starts at the bar\'s left end, 6 mo 6 px after it', () => {
    const x = [0.02, 0.04].map((p) => (p / 100) * 300)
    const lefts = markerLefts([0.02, 0.04], words, 300)
    expect(lefts[0] + x[0]).toBeCloseTo(0)
    expect(lefts[1] + x[1]).toBeCloseTo(w[0] + 6)
  })
  it('labels of different widths: the gap is between one label\'s end and the next one\'s start, wherever each is centred or set', () => {
    const ws = ['3 mo', '12 months'], wd = ws.map((s) => textWidth(s))
    // centred, 6 px apart exactly at a line gap of half the two widths and 6
    const d = (wd[0] + wd[1]) / 2 + 6
    expect(markerLefts([20, 20 + ((d + 0.5) / 300) * 100], ws, 300)).toBe(null)
    expect(markerLefts([20, 20 + ((d - 0.5) / 300) * 100], ws, 300)).not.toBe(null)
    // set apart: the first ends 3 px left of its line
    const lefts = markerLefts([20, 21], ws, 300)
    expect(lefts[0]).toBeCloseTo(-3 - wd[0])
    expect(lefts[1] + (21 / 100) * 300 - (lefts[0] + (20 / 100) * 300 + wd[0])).toBeGreaterThanOrEqual(6 - 1e-9)
  })
  // the first line at every half per cent from 0 to 95 (191 places), each checked against 121 gaps at
  // three widths, in eight slices of 24 places
  const STARTS = Array.from({ length: 191 }, (_, k) => k * 0.5)
  for (let from = 0; from < STARTS.length; from += 24) {
    const part = STARTS.slice(from, from + 24)
    it(`wherever the lines are (the first at ${part[0]} to ${part.at(-1)}%), the labels are 6 px or more apart, centred or set, none starting left of the bar`, UNDER_LOAD, () => {
      for (const a of part) for (let gap = 0; gap <= 30; gap += 0.25) for (const width of [240, 290, 340]) {
        const p = [a, Math.min(100, a + gap)]
        const lefts = markerLefts(p, words, width)
        const abs = (lefts ?? w.map((wi) => -wi / 2)).map((l, i) => l + (p[i] / 100) * width)
        expect(abs[1] - (abs[0] + w[0])).toBeGreaterThanOrEqual(6 - 1e-9)
        if (lefts) expect(abs[0]).toBeGreaterThanOrEqual(0)
      }
    })
  }
  it('the sweep covers every half per cent from 0 to 95 for the first line', () => {
    expect(STARTS.length).toBe(191)
    expect(STARTS.at(-1)).toBe(95)
  })
})

describe('Flow, months to a cushion, with the bar measured: its own ResizeObserver run on a stand-in bar', () => {
  const W = 300
  const words = ['3 mo', '6 mo']
  let saved
  beforeAll(() => {
    saved = globalThis.ResizeObserver
    // reports the stand-in element's width as soon as it is watched, as the browser does on observe
    globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb } observe(el) { this.cb([{ contentRect: { width: el.width } }]) } disconnect() {} }
  })
  afterAll(() => { globalThis.ResizeObserver = saved; attach.el = null })
  // the bar as Flow draws it: Flow mounted on a household, then its CushionReach mounted on `reach` with
  // a bar `width` px wide
  const cushionReach = () => {
    use(household(), [])
    store.set('bt.trendsView', 'flow')
    const flow = mount(Trends).find((e) => e.type?.name === 'Flow')
    return mount(flow.type, flow.props).find((e) => e.type?.name === 'CushionReach').type
  }
  const draw = (reach, width = W) => {
    const CushionReach = cushionReach()
    attach.el = { width }
    try { return mount(CushionReach, { reach }) } finally { attach.el = null }
  }
  const read = (page) => ({
    at: page.all((e) => e.props?.className === 'absolute -top-5 bottom-0').map((e) => e.props.style.left),
    labels: page.all((e) => /^\d+ mo$/.test(textOf(e)) && /whitespace-nowrap/.test(e.props?.className ?? '')),
  })
  const target = (months, target) => ({ months, target, monthsToGo: 0, within: false, at: null })
  // cash ten times six months: both lines in the bar's first tenth, 3 mo and 6 mo too close to centre
  const rich = { cash: { cash: 6000000 }, avgSpend: 100000, three: target(3, 300000), six: target(6, 600000), pace: 50000 }
  it('lines too close to centre their labels: each label where markerLefts puts it for the measured width', () => {
    const { at, labels } = read(draw(rich))
    const pcts = at.map((l) => Number(l.replace('%', '')))
    expect(pcts).toHaveLength(2)
    const want = markerLefts(pcts, words, W)
    // (the case is one the measured width decides: centred before it is known, set apart after, and
    // apart differently at a width 40 px more)
    expect(want).not.toBe(null)
    expect(markerLefts(pcts, words, W + 40)).not.toEqual(want)
    expect(labels.map(textOf)).toEqual(words)
    labels.forEach((l, i) => {
      expect(l.props.className).not.toContain('-translate-x-1/2')
      expect(l.props.style.left).toBeCloseTo(want[i], 9)
    })
    expect(want[0]).not.toBeCloseTo(want[1], 3)
  })
  it('lines far enough apart keep their labels centred, at the same measured width', () => {
    const ordinary = { cash: { cash: 300000 }, avgSpend: 100000, three: target(3, 300000), six: target(6, 600000), pace: 50000 }
    const { at, labels } = read(draw(ordinary))
    expect(markerLefts(at.map((l) => Number(l.replace('%', ''))), words, W)).toBe(null)
    labels.forEach((l) => { expect(l.props.className).toContain('-translate-x-1/2'); expect(l.props.style).toBe(undefined) })
  })
  it('a line never past the bar\'s end: overdrawn cash and refunds over spending put every marker at 100% at most', () => {
    // cash -$10 and six months at -$18,000: the bar's length is from cash, and the lines would sit far past it
    const odd = { cash: { cash: -1000 }, avgSpend: -300000, three: target(3, -900000), six: target(6, -1800000), pace: 0 }
    const { at } = read(draw(odd))
    expect(at).toEqual(['100%', '100%'])
  })
})
