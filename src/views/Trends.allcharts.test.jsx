// All charts, the Trends screen as it was: its axis text is at least 11 px, and a chart with nothing to
// draw (no checking balance; no rental rows) says so in a line instead of an empty frame. Every other
// chart still gets the same data, in the same order. Rendered to markup with a chart stand-in that
// prints each chart's data and each axis's tick size. Synthetic data only.
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const ctx = { current: null }
const clock = vi.hoisted(() => ({ today: { y: 2027, m: 1, day: 10 } }))
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current, DEFAULT_ENVELOPES: [] }))
vi.mock('../lib/useToday', () => ({ useToday: () => clock.today }))
vi.mock('recharts', () => {
  const chart = (name) => ({ data, children }) => <div data-chart={name}><pre>{JSON.stringify(data)}</pre>{children}</div>
  // an x axis with its own label rule prints what it names for the first twelve months
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
  // a category axis given its own labels prints them, name and label, in order
  const axis = (which) => ({ tick, tickFormatter, interval, width }) => <i data-axis={which} data-width={width} data-font={tick?.fontSize ?? tick?.props?.fontSize ?? 'none'}
    data-names={which === 'x' && tickFormatter ? MONTHS.map((v, i) => tickFormatter(v, i)).join(',') : undefined} data-interval={which === 'x' ? String(interval) : undefined}
    data-labels={tick?.props?.labels ? JSON.stringify([...tick.props.labels]) : undefined} />
  const none = () => null
  return {
    ResponsiveContainer: ({ height, children }) => <div data-frame data-height={height}>{children}</div>,
    LineChart: chart('line'), BarChart: chart('bar'), XAxis: axis('x'), YAxis: axis('y'),
    Line: none, Bar: none, Cell: none, CartesianGrid: none, Tooltip: none, ReferenceLine: none, LabelList: none,
    Text: ({ children, x, y, textAnchor, verticalAnchor, fontSize }) => <text data-x={x} data-y={y} data-anchor={textAnchor} data-v={verticalAnchor} data-font={fontSize}>{children}</text>,
  }
})
const { Trends, everyOtherMonth, fitName, axisNames, endCuts, CategoryTick, moneyAxisWidth, textWidth } = await import('./Trends.jsx')
const { configureCategories } = await import('../lib/status.js')
const { addMonths } = await import('../lib/dates.js')

const store = new Map()
beforeAll(() => {
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  configureCategories({ config: { groups: [{ name: 'Harbor Flat', rental: true }, { name: 'Home', rental: false }] } })
})
afterAll(() => configureCategories({}))
beforeEach(() => { store.clear(); store.set('bt.trendsView', 'all') })

const TEMPLATES = [
  { id: 'chk', key: 'chk', name: 'Cedar Checking Balance', type: 'Balance', category: 'Balance' },
  { id: 'sav', key: 'sav', name: 'Larkspur Savings Balance', type: 'Balance', category: 'Balance', accountKind: 'savings' },
]
// 26 months to January 2027: pay, a mortgage, groceries; a checking balance and a rental when asked
function household({ balances = true, rental = true } = {}) {
  const rows = []
  for (let k = 25; k >= 0; k--) {
    const { y, m } = addMonths(2027, 1, -k)
    const r = (key, category, type, amount, more = {}) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount, dueDay: 5, paid: true, ...more })
    r('Paycheck', 'Income', 'Income', 6000 + (k % 3) * 100)
    r('Home Mortgage', 'Home', 'Expense', -1700)
    r('Groceries', 'Food', 'Expense', -(900 + (m % 2) * 60))
    if (rental) { r('Harbor Rent', 'Harbor Flat', 'Income', 1450); r('Harbor Mortgage', 'Harbor Flat', 'Expense', -980) }
    if (balances) r('chk', 'Balance', 'Balance', 3200 + (m % 5) * 100, { estimated: k === 0 })
  }
  return rows
}
const render = (rows) => { ctx.current = { instances: rows, templates: TEMPLATES, missions: [] }; return renderToStaticMarkup(<Trends />) }
const cards = (h) => [...h.matchAll(/<div class="mb-3 text-sm font-black uppercase tracking-wide text-slate-300">([^<]+)<\/div>(.*?)(?=<div class="mb-3 text-sm font-black|$)/gs)]
  .map((m) => ({ title: m[1], body: m[2] }))
const card = (h, title) => cards(h).find((c) => c.title.includes(title))

describe('All charts: axis text', () => {
  it('every axis on the screen draws its ticks at 11 px: the smallest asked for, so the charts keep their room', () => {
    const fonts = [...render(household()).matchAll(/data-axis="([xy])"[^>]*? data-font="([^"]*)"/g)].map((m) => Number(m[2]))
    expect(fonts.length).toBe(10) // five charts, two axes each
    expect(new Set(fonts)).toEqual(new Set([11]))
  })
  it('the chart frames keep their heights', () => {
    expect([...render(household()).matchAll(/data-frame="true" data-height="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([200, 210, 210, 210, 180]) // as on 422d74f
  })
})

describe('All charts: twelve month names that do not run into each other', () => {
  it('this year against last keeps a tick on every month and names every other one, the latest always', () => {
    const h = render(household())
    const yoy = card(h, 'Spend this year vs last').body
    expect(yoy).toContain('data-names=",FEB,,APR,,JUN,,AUG,,OCT,,DEC" data-interval="0"')
    expect(everyOtherMonth(12)('DEC', 11)).toBe('DEC')
    expect(everyOtherMonth(12)('JAN', 0)).toBe('')
    expect(everyOtherMonth(3)('MAR', 2)).toBe('MAR')
    expect(everyOtherMonth(3)('FEB', 1)).toBe('')
    expect(everyOtherMonth(3)('JAN', 0)).toBe('JAN')
  })
  it('no other axis on the screen skips names: the one other x axis with a rule of its own is the dollar axis', () => {
    const names = [...render(household()).matchAll(/data-names="([^"]*)"/g)].map((m) => m[1])
    expect(names.length).toBe(2)
    expect(names.filter((n) => n.split(',').some((x) => x === ''))).toEqual([',FEB,,APR,,JUN,,AUG,,OCT,,DEC'])
  })
})

describe('All charts: a chart with nothing to draw', () => {
  it('no checking balance in the range: a line, and no chart frame', () => {
    const c = card(render(household({ balances: false })), 'Checking balance')
    expect(c.body).toContain('<p class="text-xs text-slate-400" data-chart-empty="true">No checking balance is on record in this range.</p>')
    expect(c.body).not.toContain('data-frame')
  })
  it('no rental rows in the range: a line, and no chart frame', () => {
    const c = card(render(household({ rental: false })), 'Rental portfolio cash flow')
    expect(c.body).toContain('<p class="text-xs text-slate-400" data-chart-empty="true">No rental rows are on record in this range.</p>')
    expect(c.body).not.toContain('data-frame')
  })
  it('with balances and a rental, both charts draw and neither line shows', () => {
    const h = render(household())
    expect(card(h, 'Checking balance').body).toMatch(/<div data-frame="true" data-height="210"><div data-chart="line">/)
    expect(card(h, 'Rental portfolio cash flow').body).toMatch(/<div data-frame="true" data-height="210"><div data-chart="bar">/)
    expect(h).not.toMatch(/data-chart-empty/)
  })
  it('a rental that nets exactly $0 every month is still a rental on record: its chart draws', () => {
    const rows = household({ rental: false })
    for (const r of household().filter((x) => x.category === 'Harbor Flat')) rows.push({ ...r, amount: r.amount > 0 ? 980 : -980 })
    const c = card(render(rows), 'Rental portfolio cash flow')
    expect(c.body).toContain('data-frame')
    expect(c.body).not.toContain('No rental rows')
  })
  it('a balance or a rental on record in only some months of the range is still drawn', () => {
    const rows = household({ balances: false, rental: false })
    const late = (r) => r.year === 2026 && r.month >= 10
    rows.push(...household().filter((r) => late(r) && (r.templateKey === 'chk' || r.category === 'Harbor Flat')))
    const h = render(rows)
    expect(card(h, 'Checking balance').body).toContain('data-frame')
    expect(card(h, 'Rental portfolio cash flow').body).toContain('data-frame')
    expect(h).not.toMatch(/data-chart-empty/)
  })
  it('the charts that do draw keep their order', () => {
    const titles = cards(render(household())).map((c) => c.title.replace(/^\S+\s/, ''))
    expect(titles).toEqual(['Spend this year vs last', 'Checking balance', 'Monthly net cash flow', 'Rental portfolio cash flow', 'Avg monthly spend by category (12mo)'])
  })
})

describe('All charts, the sixth read (VERDICT6 S2, S3, S4)', () => {
  it('S2: with nothing in the range, the net and category charts each say so in a line, and the screen draws no frame at all', () => {
    // rows only from March to September 2025; today January 2027, range 12m
    const old = household().filter((r) => r.year === 2025 && r.month >= 3 && r.month <= 9)
    const h = render(old)
    expect(card(h, 'Monthly net cash flow').body).toContain('<p class="text-xs text-slate-400" data-chart-empty="true">No income or spending is on record in this range.</p>')
    expect(card(h, 'Avg monthly spend by category').body).toContain('<p class="text-xs text-slate-400" data-chart-empty="true">No spending is on record in the last 12 months.</p>')
    expect(h).not.toContain('data-frame')
    // in the 24-month range the same rows are drawn: net and category frames come back
    store.set('bt.trendsRange', '24m')
    const h24 = render(old)
    expect(card(h24, 'Monthly net cash flow').body).toContain('data-frame')
  })
  it('S3: a checking balance of $0 every month is on record, so the line never says none is; the chart leaves $0 out (as on 422d74f), and says so', () => {
    const rows = household().map((r) => (r.templateKey === 'chk' ? { ...r, amount: 0 } : r))
    const c = card(render(rows), 'Checking balance')
    expect(c.body).toContain('<p class="text-xs text-slate-400" data-chart-empty="true">Every checking balance in this range is $0, and this chart leaves $0 out, so it has nothing to draw.</p>')
    expect(c.body).not.toContain('No checking balance is on record')
    expect(c.body).not.toContain('data-frame')
    // one month of $0 among typed ones: the chart draws, the $0 month a gap as before
    const one = household().map((r) => (r.templateKey === 'chk' && r.year === 2026 && r.month === 6 ? { ...r, amount: 0 } : r))
    expect(card(render(one), 'Checking balance').body).toContain('data-frame')
  })
  it('S4: a category name keeps one line: whole when it fits, else cut with an ellipsis, and listed in full under the chart', () => {
    const long = 'Entertainment, outings and eating out with the whole extended family'
    const word = 'Supercalifragilisticexpialidociouslyexpensive'
    for (const name of ['Housing', 'Food', 'Credit Card', 'Subscription']) expect(fitName(name)).toBe(name)
    for (const name of [long, word, 'Kids school trips and lessons']) {
      const s = fitName(name)
      expect(s.endsWith('…')).toBe(true)
      expect(name.startsWith(s.slice(0, -1))).toBe(true)
      expect(s.length).toBeLessThan(18)
    }
    // the tick draws the cut name on one line, centred on its bar, at 11 px
    const tick = renderToStaticMarkup(<svg><CategoryTick payload={{ value: long }} x={92} y={40} width={92} textAnchor="end" verticalAnchor="start" fontSize={11} fill="#64748b" /></svg>)
    expect(tick).toContain(`data-x="92" data-y="40" data-anchor="end" data-v="middle" data-font="11">${fitName(long)}</text>`)
    // the full names, under the chart, beside the cut ones
    const rows = household()
    for (const r of household().filter((x) => x.templateKey === 'Groceries')) rows.push({ ...r, id: r.id + 'x', templateKey: 'Fun', category: long, amount: -200 })
    const c = card(render(rows), 'Avg monthly spend by category')
    expect(c.body).toContain(`data-full-names="true">Names cut short on the chart: ${fitName(long)} is ${long}.</p>`)
    // with no long name, no such line
    expect(card(render(household()), 'Avg monthly spend by category').body).not.toContain('data-full-names')
  })
})

describe('All charts: a money axis is as wide as its widest label', () => {
  it('stays 44 px where every label fits, and widens where a label at 11 px would run past the chart edge', () => {
    expect(moneyAxisWidth([1200, 3400, 5000])).toBe(44)
    expect(moneyAxisWidth([-1580, 600])).toBe(44) // ticks -1,800 to 600: "-$1.8k" fits
    expect(moneyAxisWidth([null, null])).toBe(44)
    // ticks -1,650, -1,100, -550, 0, 550: "-$1.65k" needs more than 44 px leaves
    expect(moneyAxisWidth([-1650, 400])).toBeGreaterThan(44)
    expect(moneyAxisWidth([-1650, 400])).toBeLessThan(56)
  })
})

describe('All charts, what the sixth round\'s mutants found untested', () => {
  const cat = (h) => card(h, 'Avg monthly spend by category').body
  it('fitName at its edges: a name exactly as wide as the room stays whole; a cut keeps at least one letter; the cut is the longest that fits', () => {
    expect(textWidth('abc')).toBe(textWidth('abc', 11))
    expect(textWidth('abc', 22)).toBeCloseTo(2 * textWidth('abc', 11))
    expect(fitName('Housing', textWidth('Housing'))).toBe('Housing')
    expect(fitName('Housing', 1)).toBe('H…')
    for (const keep of ['Entertainmen', 'Entertai', 'Enter', 'Ente']) expect(fitName('Entertainment and outings', textWidth(`${keep}…`))).toBe(`${keep}…`)
    // the default room is 90 px: a name a little wider is cut, one a little narrower is not
    let wide = 'a', narrow = 'a'
    while (textWidth(wide) <= 90) wide += 'a'
    while (textWidth(narrow + 'a') <= 90) narrow += 'a'
    expect(fitName(wide)).not.toBe(wide)
    expect(fitName(narrow)).toBe(narrow)
    // and one between 90 and 91 px is cut: the room is 90, not a pixel more
    let edge = null
    for (let i = 0; i < 20 && !edge; i++) for (let j = 0; j < 30 && !edge; j++) { const s = 'a'.repeat(i) + 'i'.repeat(j); if (textWidth(s) > 90 && textWidth(s) <= 91) edge = s }
    expect(edge).not.toBe(null)
    expect(fitName(edge)).not.toBe(edge)
  })
  it('the category axis is 92 px wide, as before', () => {
    const h = render(household())
    expect(cat(h)).toMatch(/data-axis="y" data-width="92"/)
  })
  it('a money axis widens by exactly what its widest label needs', () => {
    expect(moneyAxisWidth([-1650, 400])).toBe(Math.ceil(textWidth('-$1.65k')) + 4)
    expect(moneyAxisWidth([0, 0])).toBe(44)
  })
  it('the card footer keeps its sums, and nothing is drawn under the chart when there is nothing to say', () => {
    expect(cat(render(household()))).not.toContain('text-[10px] text-slate-500')
    const carded = household().map((r) => (r.templateKey === 'Home Mortgage' ? { ...r, onCard: true } : r))
    const c = cat(render(carded))
    expect(c).toContain('💳 $1,700/mo of bills go on cards.')
    expect(c).toContain('That is $1,700/mo more than the card payments here')
    expect(c).not.toContain('data-full-names')
  })
  it('$0 checking in some months and no checking row in the others is still a $0 balance on record', () => {
    const rows = household().filter((r) => r.templateKey !== 'chk' || r.month % 2 === 0).map((r) => (r.templateKey === 'chk' ? { ...r, amount: 0 } : r))
    expect(card(render(rows), 'Checking balance').body).toContain('Every checking balance in this range is $0')
  })
  it('a savings balance of $0 is not a checking balance: with no checking row the line says none is on record', () => {
    const rows = household({ balances: false })
    for (const r of household().filter((x) => x.templateKey === 'chk')) rows.push({ ...r, id: r.id.replace('chk', 'sav'), templateKey: 'sav', name: 'sav', amount: 0 })
    expect(card(render(rows), 'Checking balance').body).toContain('No checking balance is on record in this range.')
  })
})

describe('All charts, the seventh read (VERDICT7 M1, S3)', () => {
  const ROOM = 90
  const shared = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i }
  /** Whatever the names: every label differs from every other, fits the room on one line, and stands for its own name. */
  const sound = (names, room = ROOM) => {
    const labels = axisNames(names, room)
    const shown = names.map((n) => labels.get(n))
    expect(new Set(shown).size).toBe(names.length)
    for (const n of names) {
      const l = labels.get(n)
      if (textWidth(n) <= room) { expect(l).toBe(n); continue }
      expect(textWidth(l)).toBeLessThanOrEqual(room)
      const at = l.indexOf('…')
      expect(at).toBeGreaterThan(0)
      expect(n.startsWith(l.slice(0, at))).toBe(true)
      const after = l.slice(at + 1)
      // after the ellipsis: nothing, the name's own end, or a number in brackets
      if (after && !/^ \(\d+\)$/.test(after)) expect(n.trim().endsWith(after)).toBe(true)
    }
    return labels
  }
  const L1 = 'Entertainment, outings and eating out with the whole extended family'
  const L2 = 'Entertainment, outings and eating out with friends and neighbours'
  it('M1: two long names sharing a start (the reader\'s household L) get two different labels, each keeping its own last word', () => {
    expect(fitName(L1)).toBe(fitName(L2)) // the same stub, as on 00cdf95
    const labels = sound([L1, L2])
    expect(labels.get(L1)).toMatch(/^Ent[^…]*…family$/)
    expect(labels.get(L2)).toMatch(/^Ent[^…]*…neighbours$/)
  })
  it('M1: names sharing 13 letters, 30 letters, all but the last word; three sharing a start', () => {
    const p13 = ['Entertainment concerts and plays', 'Entertainment games and puzzles']
    const p30 = ['Household repairs and upkeep: plumbing and drains', 'Household repairs and upkeep: roofing and gutters']
    const word = ['Kids school trips and lessons in spring', 'Kids school trips and lessons in autumn']
    const three = ['Car running costs: fuel and oil', 'Car running costs: insurance', 'Car running costs: repairs and tyres']
    expect(shared(...p13)).toBe(14) // "Entertainment " (13 letters and the space)
    expect(shared(...p30)).toBe(30)
    expect(shared(...word)).toBe(word[0].lastIndexOf(' ') + 1)
    // the page's font cuts "Entertainment" to "Entertainmen…" (the reader's picture); the estimate here
    // is narrower, so the 13-letter pair is tried at the room that gives that same cut
    const r13 = textWidth('Entertainmen…')
    for (const [set, room] of [[p13, r13], [p30, ROOM], [word, ROOM], [three, ROOM]]) {
      expect(new Set(set.map((n) => fitName(n, room))).size).toBe(1) // each set cuts to one stub without the fix
      const labels = sound(set, room)
      expect(set.every((n) => !/ \(\d+\)$/.test(labels.get(n)))).toBe(true) // each told apart by its own end
    }
    expect(axisNames(p13, r13).get(p13[0])).toMatch(/…plays$/)
    sound([...p13, ...p30, ...word, ...three, L1, L2, 'Housing', 'Food'])
  })
  it('M1: a name that is another\'s stub keeps its label; the long name takes another', () => {
    const stub = fitName(L1)
    const labels = sound([L1, stub])
    expect(labels.get(stub)).toBe(stub)
    expect(labels.get(L1)).not.toBe(stub)
    // the stub named first or last, the same
    expect(sound([stub, L1]).get(L1)).toBe(labels.get(L1))
  })
  it('M1: names alike at both ends take a number; a name equal to the label one would take pushes it on to the next', () => {
    const a = 'Entertainment at home for the kids', b = 'Entertainment away from home for the kids'
    const labels = sound([a, b])
    expect(labels.get(a)).toBe(`${fitName(a, ROOM - textWidth(' (1)'))} (1)`)
    expect(labels.get(b)).toBe(`${fitName(b, ROOM - textWidth(' (2)'))} (2)`)
    // whole names that are the very labels the long ones would take: the long ones take others
    const taken = [labels.get(a), labels.get(b)].filter((l) => textWidth(l) <= ROOM)
    const again = sound([a, b, ...taken])
    for (const t of taken) expect(again.get(t)).toBe(t)
    // and the same for the reader's pair
    const lab = axisNames([L1, L2])
    const both = sound([L1, L2, lab.get(L1), lab.get(L2)])
    expect(both.get(L1)).not.toBe(lab.get(L1))
    expect(both.get(L2)).not.toBe(lab.get(L2))
  })
  it('M1: five names cut alike beside a group named as their cut: each set apart by its own end where one does, only the pair alike at both ends numbered', () => {
    const r = textWidth('Entertainmen…')
    const five = [L1, L2, 'Entertainment concerts and plays', 'Entertainment at home for the kids', 'Entertainment away from home for the kids']
    expect(new Set(five.map((n) => fitName(n, r)))).toEqual(new Set(['Entertainmen…']))
    const labels = sound([...five, 'Entertainmen…'], r)
    expect(labels.get('Entertainmen…')).toBe('Entertainmen…')
    expect(labels.get(L1)).toMatch(/…family$/)
    expect(labels.get(L2)).toMatch(/…eighbours$/)
    expect(labels.get(five[2])).toMatch(/…plays$/)
    expect(labels.get(five[3])).toMatch(/… \(1\)$/)
    expect(labels.get(five[4])).toMatch(/… \(2\)$/)
  })
  it('M1: 400 made-up sets of names that share starts, ends and middles: every label different, each within the room', () => {
    const W = ['Entertainment', 'outings', 'and', 'eating', 'out', 'with', 'the', 'family', 'friends', 'neighbours', 'school', 'trips',
      'lessons', 'Supercalifragilisticexpialidocious', 'Car', 'running', 'costs:', 'fuel', 'Household', 'repairs', '-', 'kids', 'home']
    let seed = 7
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
    for (let s = 0; s < 400; s++) {
      const start = Array.from({ length: 1 + rnd(5) }, () => W[rnd(W.length)]).join(' ')
      const end = Array.from({ length: rnd(3) }, () => W[rnd(W.length)]).join(' ')
      const names = new Set()
      for (let k = 2 + rnd(5); names.size < k;) names.add([start, ...Array.from({ length: rnd(3) }, () => W[rnd(W.length)]), end].filter(Boolean).join(' '))
      const list = [...names]
      if (rnd(4) === 0) list.push(fitName(list[0]))
      sound([...new Set(list)])
    }
  })
  it('M1: on the screen, household L: the axis gets the distinct labels, and the list under the chart ties each to one full name', () => {
    const rows = household()
    for (const r of household().filter((x) => x.templateKey === 'Groceries')) {
      rows.push({ ...r, id: r.id + 'a', templateKey: 'FunA', category: L1, amount: -300 })
      rows.push({ ...r, id: r.id + 'b', templateKey: 'FunB', category: L2, amount: -200 })
    }
    const body = card(render(rows), 'Avg monthly spend by category').body
    const foot = body.match(/data-full-names="true">([^<]*)<\/p>/)[1].replace(/&amp;/g, '&')
    // the list: each long name once, after a label of its own that no other entry has
    const listed = [L1, L2].map((n) => foot.slice(0, foot.indexOf(` is ${n}`)).split('; ').at(-1).replace(/^Names cut short on the chart: /, ''))
    expect(new Set(listed).size).toBe(2)
    for (const l of listed) expect(foot.split(`${l} is `).length).toBe(2)
    const drawn = JSON.parse(body.match(/data-axis="y" data-width="92"[^>]*data-labels="([^"]*)"/)[1].replace(/&quot;/g, '"'))
    const labels = new Map(drawn)
    expect(new Set(drawn.map(([, l]) => l)).size).toBe(drawn.length)
    for (const n of [L1, L2]) {
      const l = labels.get(n)
      expect(l).not.toBe(n)
      expect(foot.split(`${l} is `).length).toBe(2) // the label is listed once
      expect(foot).toContain(`${l} is ${n}`)
    }
    // the tick draws the label it is given
    const tick = renderToStaticMarkup(<svg><CategoryTick payload={{ value: L2 }} labels={labels} x={92} y={40} textAnchor="end" fontSize={11} fill="#64748b" /></svg>)
    expect(tick).toContain(`>${labels.get(L2)}</text>`)
  })
  it('S3: months that hold only balance rows: the net chart says so in its line; a month whose income and spending net to $0 is drawn', () => {
    const only = household().filter((r) => r.templateKey === 'chk')
    const c = card(render(only), 'Monthly net cash flow').body
    expect(c).toContain('<p class="text-xs text-slate-400" data-chart-empty="true">No income or spending is on record in this range.</p>')
    expect(c).not.toContain('data-frame')
    // income and spending that net to exactly $0, every month: drawn, as the rental chart draws a rental netting $0
    const even = household().map((r) => (r.templateKey === 'Paycheck' ? { ...r, amount: 1700 + 900 + (r.month % 2) * 60 } : r))
      .filter((r) => !r.templateKey.startsWith('Harbor'))
    expect(card(render(even), 'Monthly net cash flow').body).toContain('data-frame')
    // a rental netting exactly $0 stays drawn
    const rental = household().map((r) => (r.templateKey === 'Harbor Mortgage' ? { ...r, amount: -1450 } : r))
    expect(card(render(rental), 'Rental portfolio cash flow').body).toContain('data-frame')
    // transfers alone are not income or spending either
    const moved = household().filter((r) => r.templateKey === 'chk')
      .map((r) => ({ ...r, id: r.id + 't', templateKey: 'move', name: 'move', category: 'Transfer', type: 'Expense', amount: -500 }))
    expect(card(render([...only, ...moved]), 'Monthly net cash flow').body).toContain('No income or spending is on record in this range.')
  })
})

describe('All charts, what the seventh round\'s mutants found untested', () => {
  it('endCuts, pinned: the last word, the last two words, then the last 12 letters down to 3; a start of three letters at least; null where a way does not fit', () => {
    expect(endCuts('Kids school trips and lessons in spring', 90)).toEqual(['Kids scho…spring', 'Kids s…in spring', 'Kid…ns in spring', 'Kids…s in spring',
      'Kids s…in spring', 'Kids s…in spring', 'Kids sc…n spring', 'Kids scho…spring', 'Kids scho…spring', 'Kids schoo…pring', 'Kids school…ring', 'Kids school…ing'])
    // a single word has no words to keep, and its longest tails leave no room for three letters of the start
    expect(endCuts('Supercalifragilisticexpialidociouslyexpensive', 90)).toEqual([null, null, null, 'Sup…lyexpensive', 'Sup…yexpensive', 'Super…expensive',
      'Superc…xpensive', 'Superca…pensive', 'Supercali…ensive', 'Supercalif…nsive', 'Supercalifr…sive', 'Supercalifra…ive'])
    // spaces at either end are not part of the name's end
    expect(endCuts('  Kids school trips: spring term  ', 90)).toEqual(endCuts('Kids school trips: spring term', 90))
    expect(endCuts('  Kids school trips: spring term  ', 90)[1]).toBe('Kids…spring term')
    // three letters of the start is enough; two is not
    const r = textWidth('Entertainmen…')
    expect(endCuts('Entertainment, outings and eating out with friends and neighbours', r).slice(4, 7)).toEqual([null, 'Ent…eighbours', 'Ente…ighbours'])
    // a label exactly as wide as the room fits, keeping all the start it can
    const room = textWidth('Kids…spring')
    expect(endCuts('Kids school trips and lessons in spring', room)[0]).toBe('Kids…spring')
    expect(endCuts('Kids school trips and lessons in spring', room - 0.01)[0]).toBe('Kid…spring')
    // two words: the last word is a way, the last two (the whole name) is not; three words: both are
    expect(endCuts('Supercalifragilistic expenses', 90).slice(0, 2)).toEqual(['Super…expenses', null])
    expect(endCuts('Supercalifragilistic spring fees', 90).slice(0, 2)).toEqual(['Supercalifr…fees', 'Supe…spring fees'])
    // a label that would leave out nothing but spaces is no cut: null
    const all = textWidth('Kids school trips:…term')
    expect(textWidth('Kids school trips:    term')).toBeGreaterThan(all)
    expect(endCuts('Kids school trips:    term', all)[0]).toBe(null)
    // nothing fits: every way null
    expect(endCuts('Car insurance', 40).every((x) => x === null)).toBe(true)
  })
  it('S3: months with income and no spending, or spending and no income, are drawn', () => {
    const income = household({ balances: false, rental: false }).filter((r) => r.type === 'Income')
    expect(card(render(income), 'Monthly net cash flow').body).toContain('data-frame')
    const spend = household({ balances: false, rental: false }).filter((r) => r.type === 'Expense')
    expect(card(render(spend), 'Monthly net cash flow').body).toContain('data-frame')
  })
})
