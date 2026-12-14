// The "Checking this month" card: what it says and draws for a made-up household, the tip a step
// opens, and where it sits on Trends. Rendered to markup, and the chart run under the test mount so
// a step's own handlers can be pressed. Synthetic data only.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const ctx = { current: null }
const clock = vi.hoisted(() => ({ today: { y: 2031, m: 3, day: 12 } }))
vi.mock('react', async (orig) => (await import('../../testing/mountForm.js')).shimReact(await orig()))
vi.mock('../../lib/DataContext', () => ({ useData: () => ctx.current, DEFAULT_ENVELOPES: [{ id: 'all', name: 'All', pct: 80 }] }))
vi.mock('../../lib/useToday', () => ({ useToday: () => clock.today }))
vi.mock('recharts', () => {
  const none = () => null, box = ({ children }) => <>{children}</>
  return { ResponsiveContainer: box, Tooltip: none, LineChart: none, BarChart: none, ComposedChart: none, AreaChart: none, PieChart: none,
    ReferenceLine: none, ReferenceArea: none, ReferenceDot: none, Customized: none, Line: none, Bar: none, Area: none, Pie: none, Cell: none,
    XAxis: none, YAxis: none, CartesianGrid: none, LabelList: none, Legend: none }
})
const { CheckingCard, CheckingCards, StepChart, tipOf, readingWords, countedWords, noteWords, axisStep, ord, RULE, DEFAULT_WIDTH } = await import('./CheckingMonth.jsx')
const { Trends } = await import('../Trends.jsx')
const { checkingMonth, lineOf, readingOf, zoneOf } = await import('../../lib/checkingMonth.js')
const { mount, textOf } = await import('../../testing/mountForm.js')
const { addMonths } = await import('../../lib/dates.js')

const store = new Map()
beforeAll(() => { globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } })
beforeEach(() => store.clear())

const templates = [
  { key: 'chk', name: 'Cedar Checking Balance', type: 'Balance', category: 'Balance' },
  { key: 'sav', name: 'Larkspur Savings Balance', type: 'Balance', category: 'Balance', accountKind: 'savings' },
  { key: 'pay', name: 'Mill Pay', type: 'Income', category: 'Income', active: true },
  { key: 'power', name: 'Power', type: 'Expense', category: 'Bill', active: true },
  { key: 'stream', name: 'Film Club', type: 'Expense', category: 'Subscription', active: true },
  { key: 'loan', name: 'Juniper Loan', type: 'Expense', category: 'Bill', debtPayment: true, active: true },
  { key: 'card', name: 'Harbor Card', type: 'Expense', category: 'Credit Card', active: true },
  { key: 'save', name: 'To savings', type: 'Transfer', category: 'Transfer', active: true },
]
const T = new Map(templates.map((t) => [t.key, t]))
const row = (key, y, m, amount, f = {}) => {
  const t = T.get(key)
  return { id: `${key}_${y}-${m}${f.seq ? `_${f.seq}` : ''}`, templateKey: key, name: t.name, type: t.type, category: t.category, year: y, month: m, amount, paid: true, ...f }
}
// 14 months to March 2031. March is in progress on the 12th: one pay in, one to come; the card paid;
// power still to pay; the film club has no figure yet; April's loan row is there, not ticked.
function household({ balances = true, landing = 3100 } = {}) {
  const rows = []
  for (let k = 14; k >= 0; k--) {
    const { y, m } = addMonths(2031, 3, -k)
    const now = k === 0
    if (balances) rows.push(row('chk', y, m, k === 0 ? landing : 4000 + 50 * k), row('sav', y, m, 9000))
    rows.push(row('pay', y, m, 2600, { dueDay: 5 }), row('pay', y, m, 2600, { dueDay: 20, seq: 2, paid: !now }))
    rows.push(row('power', y, m, -(140 + (m % 3) * 10), { dueDay: 18, paid: !now }))
    rows.push(row('stream', y, m, now ? 0 : -(12 + (k % 3)), { dueDay: 22, paid: !now, onCard: k >= 1 && k <= 3 ? { key: 'card', name: 'Harbor Card' } : undefined }))
    rows.push(row('loan', y, m, -900, { dueDay: 1 }))
    rows.push(row('card', y, m, -(700 + (m % 4) * 40), { dueDay: 9 }))
    rows.push(row('save', y, m, -300, { dueDay: 3 }))
  }
  const next = addMonths(2031, 3, 1)
  rows.push(row('loan', next.y, next.m, -925, { dueDay: 1, paid: false }))
  return rows
}
const march = (rows = household(), today = clock.today) => checkingMonth({ instances: rows, templates, today, y: 2031, m: 3 })
const february = (rows = household()) => checkingMonth({ instances: rows, templates, today: clock.today, y: 2031, m: 2 })
const ZONE = { ok: true, zone: 2400, left: 3000, pct: 80, cardEveryday: 700 }
const html = (d, zone = ZONE) => renderToStaticMarkup(<CheckingCard d={d} zone={zone} />)
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '\'').replace(/\s+/g, ' ')

describe('the card for the month in progress (ISC-50)', () => {
  const d = march()
  const h = html(d)
  it('is titled with the month and shows the two ends', () => {
    expect(h).toContain('Checking · March 2031')
    expect(text(h)).toContain('$3,100 on the 1st')
    const { end } = lineOf(d)
    expect(h).toContain(`data-testid="checking-end">$${Math.round(end).toLocaleString()}<`)
    expect(text(h)).toContain('month end, bills only')
  })
  it('draws what is through solid, what is to come dashed, and marks today', () => {
    expect(h).toMatch(/data-line="through"/)
    expect(h).toMatch(/data-line="to-come"[^>]*|stroke-dasharray="5 4"[^>]*data-line="to-come"/)
    expect(h).toContain('>today<')
    expect(text(h)).toContain('Still to come')
  })
  it('states the zone at month end from the envelopes', () => {
    const { end } = lineOf(d)
    expect(text(h)).toContain(`Green zone at month end: $${Math.round(end - 2400).toLocaleString()} to $${Math.round(end).toLocaleString()} . The envelopes come to $2,400 a month.`)
    expect(h).toContain('data-zone=""')
  })
  it('rings and names a guessed amount (ISC-55)', () => {
    expect(h).toContain('data-guess=""')
    expect(text(h)).toContain('A guessed amount')
    expect(text(h)).toMatch(/Guessed: Film Club: no amount yet, drawn at \$\d+ \(the middle of its last 6\)\./)
  })
  it('keeps this household\'s figures in sight and folds only the rule', () => {
    const facts = text(h.match(/<ul[^>]*data-facts[^]*?<\/ul>/)[0])
    expect(facts).toContain('Starts from the 1 checking balance on the 1st: $3,100. Savings is not in it.')
    expect(facts).toContain('The $300 to savings is a step down like any bill.')
    expect(facts).toContain('Debt payments due on the 1st go out a few days early, so this month\'s 1 ($900) was already out of the balances on the 1st and is not a step here. Next month\'s 1 ($925) steps down on the 29th.')
    expect(facts).toMatch(/Card payments \(\$\d+\) are not on the bills line, apart from \$\d+ of bills marked as paid with a card\./)
    expect(facts).toContain('The envelopes are 80% of the $3,000 a typical month leaves after bills and savings')
    const fold = h.match(/<details[^]*?<\/details>/)[0]
    expect(fold).not.toMatch(/<details[^>]* open/)
    // the rule names no figure and no bill of this household: its only digit is "the 1st"
    expect(text(fold).replace(/\b1st\b/g, '')).not.toMatch(/\$|\d|Cedar|Mill|Harbor|Juniper|Film/)
    expect(text(fold)).toContain(RULE)
  })
  it('reads the pace from the card payments that are through (ISC-57)', () => {
    const r = readingOf(d, 2400)
    expect(r.state).toBe('on-pace')
    expect(text(h)).toContain('On pace')
    expect(text(h)).toContain(`Reading: ${readingWords(d, r).text}`)
  })
  it('says there is no zone when there is no typical month to size it from (ISC-56)', () => {
    const none = html(d, { ok: false })
    expect(text(none)).toContain('No green zone yet')
    expect(none).not.toContain('data-zone')
    expect(none).not.toContain('data-floor')
    expect(text(none)).toContain('In progress')
  })
})

describe('the card for a finished month (ISC-57)', () => {
  it('shows where checking landed and judges it against the zone', () => {
    const d = february()
    const { end } = lineOf(d)
    expect(d.landed).toBe(3100)
    const h = html(d, { ...ZONE, zone: Math.round(end - 3100) + 500 })
    expect(h).toContain('Checking · February 2031')
    expect(h).toContain('data-landed=""')
    expect(text(h)).toContain('In the zone')
    expect(text(h)).toContain('Checking held $3,100 on the 1st of March.')
    expect(h).not.toContain('data-line="to-come"')
    expect(text(h)).not.toContain('Still to come')
    const below = html(d, { ...ZONE, zone: 100 })
    expect(text(below)).toContain('Below the zone')
  })
  it('every verdict has its words', () => {
    const d = february()
    const w = (r) => readingWords(d, r)
    expect(w({ state: 'in-zone', landed: 5600, spent: 1400, zone: 2000 })).toMatchObject({ tone: 'green', word: 'In the zone', text: 'Checking held $5,600 on the 1st of March. Everyday spending came to $1,400 of the $2,000 the envelopes allow.' })
    expect(w({ state: 'below', landed: 4700, by: 300, spent: 2300, zone: 2000 })).toMatchObject({ tone: 'red', word: 'Below the zone', text: 'Checking held $4,700 on the 1st of March, $300 under the zone: everyday spending came to $2,300 against $2,000 in the envelopes.' })
    expect(w({ state: 'above', landed: 7250, by: 250 })).toMatchObject({ tone: 'red', word: 'Above the line', text: 'Checking held $7,250 on the 1st of March, $250 more than bills alone explain. Some money in is not on record.' })
    expect(w({ state: 'landed', landed: 5600, spent: 1400 })).toMatchObject({ tone: 'slate', word: 'Landed' })
    expect(w({ state: 'ahead', soFar: 1000, allowed: 968, day: 15 })).toMatchObject({ tone: 'amber', word: 'Ahead of pace', text: 'Card payments so far carry $1,000 of everyday spending. By day 15 the envelopes allow $968.' })
    expect(w({ state: 'open' })).toMatchObject({ tone: 'slate', word: 'No reading' })
    expect(readingWords(march(), { state: 'open' })).toMatchObject({ word: 'In progress' })
  })
})

describe('a month with no start (ISC-59)', () => {
  it('says what is missing and draws no line', () => {
    const d = march(household({ balances: false }))
    expect(d).toMatchObject({ ok: false, why: 'no-balance' })
    const h = html(d)
    expect(text(h)).toContain('No checking balance is on record for March.')
    expect(text(h)).toContain('No start')
    expect(h).not.toContain('<svg')
  })
})

describe('a step\'s tip (ISC-58)', () => {
  const d = march()
  const { groups } = lineOf(d)
  const steps = (c) => c.all((e) => e.props?.['data-step'] != null)
  const tip = (c) => c.all((e) => e.props?.['data-step-tip'] != null)
  it('there is one target per step, each named for a screen reader and reachable from a keyboard', () => {
    const c = mount(StepChart, { d, zone: 2400 })
    expect(steps(c)).toHaveLength(groups.length)
    for (const s of steps(c)) {
      expect(s.props.tabIndex).toBe(0)
      expect(s.props.role).toBe('button')
      expect(s.props['aria-label']).toMatch(/^Mar \d+/)
      expect(s.props.width).toBeGreaterThan(0)
    }
    expect(tip(c)).toHaveLength(0)
  })
  it('a tap opens the step\'s tip, a tap on another moves it, and a second tap on the same closes it', () => {
    const c = mount(StepChart, { d, zone: 2400 })
    const k = groups.findIndex((g) => g.events.some((e) => e.kind === 'card'))
    steps(c)[k].props.onClick({ nativeEvent: { pointerType: 'touch' } })
    expect(tip(c)).toHaveLength(1)
    const said = textOf(tip(c)[0])
    expect(said).toContain('Mar 9')
    expect(said).toContain('Harbor Card')
    expect(said).toMatch(/−\$\d+/)
    expect(said).toMatch(/paid · \$\d+ is bills on the card, \$\d+ is everyday spending/)
    expect(said).toContain('Bills line after')
    expect(said).toContain('After card payments')
    expect(steps(c)[k].props['aria-expanded']).toBe(true)
    steps(c)[0].props.onClick({ nativeEvent: { pointerType: 'touch' } })
    expect(textOf(tip(c)[0])).toContain(`Mar ${groups[0].day}`)
    steps(c)[0].props.onPointerDown({ pointerType: 'touch' })
    steps(c)[0].props.onClick({ nativeEvent: { pointerType: 'touch' } })
    expect(tip(c)).toHaveLength(0)
  })
  it('a mouse click on a step it is already hovering keeps the tip, whatever the click event carries', () => {
    const c = mount(StepChart, { d, zone: 2400 })
    steps(c)[1].props.onPointerEnter({ pointerType: 'mouse' })
    steps(c)[1].props.onPointerDown({ pointerType: 'mouse' })
    steps(c)[1].props.onClick({ nativeEvent: {} })        // no pointer type on the click, as some browsers send it
    expect(tip(c)).toHaveLength(1)
  })
  it('pressing anywhere off a step closes the tip, and pressing a step does not', () => {
    const heard = new Map()
    globalThis.document = { addEventListener: (t, fn) => heard.set(t, fn), removeEventListener: (t) => heard.delete(t) }
    try {
      const c = mount(StepChart, { d, zone: 2400 })
      expect(heard.has('pointerdown')).toBe(false)          // nothing to close, nothing listened for
      steps(c)[1].props.onFocus()
      expect(tip(c)).toHaveLength(1)
      heard.get('pointerdown')({ target: { closest: (sel) => (sel === '[data-step]' ? {} : null) } })
      expect(tip(c)).toHaveLength(1)
      heard.get('pointerdown')({ target: { closest: () => null } })
      expect(tip(c)).toHaveLength(0)
      expect(heard.has('pointerdown')).toBe(false)          // and the listener is taken away with it
    } finally { delete globalThis.document }
  })
  it('a mouse opens it by hovering and closes it by leaving; a finger passing over does neither', () => {
    const c = mount(StepChart, { d, zone: 2400 })
    steps(c)[1].props.onPointerEnter({ pointerType: 'touch' })
    expect(tip(c)).toHaveLength(0)
    steps(c)[1].props.onPointerEnter({ pointerType: 'mouse' })
    expect(tip(c)).toHaveLength(1)
    steps(c)[1].props.onPointerLeave({ pointerType: 'mouse' })
    expect(tip(c)).toHaveLength(0)
  })
  it('keyboard focus opens it, and leaving or Escape closes it', () => {
    const c = mount(StepChart, { d, zone: 2400 })
    steps(c)[2].props.onFocus()
    expect(tip(c)).toHaveLength(1)
    steps(c)[2].props.onKeyDown({ key: 'Escape' })
    expect(tip(c)).toHaveLength(0)
    steps(c)[2].props.onFocus()
    steps(c)[2].props.onBlur()
    expect(tip(c)).toHaveLength(0)
  })
  it('the tip stays inside the chart\'s width at either edge', () => {
    const c = mount(StepChart, { d, zone: 2400 })
    for (const k of [0, groups.length - 1]) {
      steps(c)[k].props.onClick({ nativeEvent: { pointerType: 'touch' } })
      const { left, width } = tip(c)[0].props.style
      expect(left).toBeGreaterThanOrEqual(0)
      expect(left + width).toBeLessThanOrEqual(DEFAULT_WIDTH)
    }
  })
  it('says each kind of row in its own words', () => {
    const said = (pred) => { const g = groups.find((x) => x.events.some(pred)); return tipOf(d, g).rows.find((r) => g.events.find(pred).id === r.id) }
    expect(said((e) => e.kind === 'income' && !e.future)).toMatchObject({ name: 'Mill Pay', amount: '+$2,600', up: true, note: 'received' })
    expect(said((e) => e.kind === 'income' && e.future)).toMatchObject({ amount: '+$2,600', note: 'expected' })
    expect(said((e) => e.kind === 'savings')).toMatchObject({ amount: '−$300', note: 'moved to savings' })
    expect(said((e) => e.nextMonth)).toMatchObject({ name: 'Juniper Loan', amount: '−$925', note: 'to pay · due Apr 1, paid a few days early' })
    expect(said((e) => e.guess)).toMatchObject({ name: 'Film Club', note: 'to pay · amount guessed from its history' })
    const power = groups.find((x) => x.events.some((e) => e.name === 'Power'))
    expect(tipOf(d, power).head).toBe('Mar 18 · still to come')
    // a row drawn off its own date says the date it carries
    const late = march(household(), { y: 2031, m: 3, day: 25 })
    const moved = lineOf(late).groups.find((x) => x.events.some((e) => e.name === 'Power'))
    expect(tipOf(late, moved).rows.find((r) => r.name === 'Power').note).toBe('to pay · due the 18th')
  })
})

describe('small parts', () => {
  it('the money axis takes a round step with at most five intervals', () => {
    expect([400, 2500, 9000, 12400, 26000, 180000].map((r) => axisStep(r))).toEqual([100, 500, 2000, 5000, 10000, 50000])
  })
  it('ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 29, 31].map(ord)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '29th', '31st'])
  })
  it('each guess is said in words', () => {
    expect(noteWords({ name: 'Water', what: 'no-date' })).toBe('Water: no date, drawn on the last day.')
    expect(noteWords({ name: 'Water', what: 'past-due', due: 4 })).toBe('Water: due the 4th and not marked yet, drawn as still to come.')
  })
  it('the facts name rows left out for want of a figure, and bills on a card', () => {
    const d = { ...march(), noFigure: 2, onCards: 1, carried: 1 }
    const said = countedWords(d, { ok: false }).join(' ')
    expect(said).toContain('2 rows with no figure yet and too little history to draw them from are not in the line.')
    expect(said).toContain('1 bill on a card this month is in next month\'s card payment, not here.')
    expect(said).toContain('It is carried forward from last month, not recorded yet.')
    expect(said).not.toContain('The envelopes are')
  })
  it('card payments that hold no bills are said without an empty figure', () => {
    const said = countedWords({ ...march(), cardTotal: 700, cardEveryday: 700 }, { ok: false }).join(' ')
    expect(said).toContain('Card payments ($700) are not on the bills line: all of it is everyday spending, so it is drawn inside the zone.')
    expect(said).not.toContain('apart from')
  })
  it('says a next-month debt payment with no figure is not drawn, and compares with the Plan tab only when they differ', () => {
    const d = march()
    const said = (dd, zone) => countedWords(dd, zone).join(' ')
    expect(said({ ...d, early: { ...d.early, blank: 1 } }, { ok: false })).toContain('1 debt payment due on the 1st of next month has no figure yet, so it is not drawn.')
    expect(said(d, { ok: false })).not.toContain('has no figure yet, so')
    const zone = { ok: true, zone: 800, left: 1000, pct: 80, cardEveryday: 0 }
    expect(said(d, zone)).toContain('The envelopes are 80% of the $1,000 a typical month leaves after bills and savings.')
    expect(said(d, zone)).not.toContain('Plan tab counts')
    expect(said(d, { ...zone, cardEveryday: 300 })).toContain('with the cards\' everyday spending not counted as a bill. The Plan tab counts card payments as bills, so its envelopes total less.')
  })
  it('a card payment of a cent does not repeat the line after it', () => {
    const g = { day: 9, future: false, after: 4000, afterCard: 3999.99, events: [] }
    expect(tipOf(march(), g).afterCard).toBe(null)
    expect(tipOf(march(), { ...g, afterCard: 3300 }).afterCard).toBe('$3,300')
  })
  it('a debt payment taken as out early in a finished month says its row is not marked', () => {
    const d = { ...march(), rel: -1 }
    const g = { day: 29, future: false, after: 0, afterCard: 0, events: [{ id: 'x', day: 29, delta: -925, name: 'Juniper Loan', kind: 'bill', future: false, paid: true, ticked: false, due: 1, nextMonth: true }] }
    expect(tipOf(d, g).rows[0].note).toBe('taken as paid, not marked yet · due Apr 1, paid a few days early')
    g.events[0].ticked = true
    expect(tipOf(d, g).rows[0].note).toBe('paid · due Apr 1, paid a few days early')
  })
  it('the fold says where the early step is drawn, and the hint names both ways in', () => {
    expect(RULE).toContain('two days before the end of the month before, not on its due date.')
    expect(renderToStaticMarkup(<CheckingCard d={march()} zone={{ ok: false }} />)).toContain('Tap or hover on a step to see what it is.')
  })
})

describe('on the Trends screen (ISC-50, ISC-60)', () => {
  const page = (rows) => { ctx.current = { instances: rows, templates, missions: [], plan: { envelopes: [{ id: 'a', name: 'Food', pct: 60 }, { id: 'b', name: 'Fuel', pct: 20 }] }, prefs: {} }; return renderToStaticMarkup(<Trends />) }
  it('Health opens with this month\'s card, then last month\'s, above the verdict', () => {
    const h = page(household())
    const at = (s) => h.indexOf(s)
    expect(at('Checking · March 2031')).toBeGreaterThan(-1)
    expect(at('Checking · March 2031')).toBeLessThan(at('Checking · February 2031'))
    expect(at('Checking · February 2031')).toBeLessThan(at('data-testid="verdict"'))
    // nothing on Health comes before it: the first card heading on the page is this one
    expect(text(h.slice(h.indexOf('<h2'), h.indexOf('</h2>')))).toContain('Checking · March 2031')
  })
  it('the zone on the page is the envelopes\' share of the Plan tab\'s typical month', async () => {
    const { typicalFigures } = await import('../../lib/projections.js')
    const rows = household()
    const figures = typicalFigures({ templates, instances: rows, today: clock.today })
    const zone = zoneOf(figures, [{ pct: 60 }, { pct: 20 }])
    expect(zone.ok).toBe(true)
    expect(zone.zone).toBeGreaterThan(0)
    expect(text(page(rows))).toContain(`The envelopes come to $${Math.round(zone.zone).toLocaleString()} a month.`)
  })
  it('with no plan stored it uses the default envelopes, and with no balances it says so once', () => {
    ctx.current = { instances: household({ balances: false }), templates, missions: [] }
    const h = renderToStaticMarkup(<CheckingCards />)
    expect(text(h)).toContain('No checking balance is on record for March.')
    expect(h).not.toContain('Checking · February 2031')
  })
  it('the other views do not show it, and looking stores nothing but the view', () => {
    for (const v of ['flow', 'long', 'all']) { store.set('bt.trendsView', v); expect(page(household())).not.toContain('Checking · March') }
    expect([...store.keys()]).toEqual(['bt.trendsView'])
  })
})
