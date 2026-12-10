// Health's debt card on screen: with no bill marked, marked and on track, watch
// and act; the line under the figure (parts that add to the payments printed),
// the chart with its yardstick lines, the rule paragraph, and the finding.
// Rendered to markup with the charts drawn as their data. Made-up figures only.
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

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
  // An axis with a fixed scale prints it, ticks formatted as drawn.
  const YAxis = ({ domain, ticks, tickFormatter }) => (Array.isArray(domain) && domain.every(Number.isFinite)
    ? <i data-yaxis={JSON.stringify({ domain, ticks: ticks ?? null, labels: (ticks || []).map((t) => (tickFormatter ? tickFormatter(t) : String(t))) })} />
    : null)
  return {
    ResponsiveContainer: ({ children, height }) => <div data-box-h={height}>{children}</div>, Tooltip,
    LineChart: chart('line'), BarChart: chart('bar'), ComposedChart: chart('composed'),
    ReferenceLine: ({ y, label }) => <i data-ref={y} data-label={label?.value ?? ''} data-pos={label?.position ?? ''} />,
    Customized: ({ component }) => component,
    Line: none, Bar: none, Cell: none, XAxis: none, YAxis, CartesianGrid: none, LabelList: none,
  }
})
const { Health, debtScale } = await import('./Health.jsx')
const { buildLedger, healthRead } = await import('../../lib/advisor.js')
const { addMonths } = await import('../../lib/dates.js')

const TODAY = { y: 2027, m: 1, day: 10 }
const tpl = (key, name, extra = {}) => ({ key, name, type: 'Expense', category: 'Bill', active: true, ...extra })
const BASE = [
  tpl('pay', 'Paycheck', { type: 'Income', category: 'Income' }), tpl('mortgage', 'Home Mortgage', { category: 'Home' }),
  tpl('truck', 'Truck Loan', { category: 'Auto' }), tpl('visa', 'Orchard Visa', { category: 'Credit Card' }),
  tpl('phone', 'Phone'), tpl('groceries', 'Groceries', { category: 'Food' }),
]
const mark = (templates, ...keys) => templates.map((t) => (keys.includes(t.key) ? { ...t, debtPayment: true } : t))
function household({ months = 14, extra = () => [] } = {}) {
  const rows = []
  for (let k = months; k >= 0; k--) {
    const { y, m } = addMonths(TODAY.y, TODAY.m, -k)
    const r = (key, category, type, amount) => rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount, paid: true })
    r('pay', 'Income', 'Income', 5000)
    r('mortgage', 'Home', 'Expense', -1400)
    r('truck', 'Auto', 'Expense', -450)
    r('visa', 'Credit Card', 'Expense', -600)
    r('phone', 'Bill', 'Expense', -80)
    r('groceries', 'Food', 'Expense', -700)
    rows.push(...extra(y, m, k))
  }
  return rows
}
const ledger = (rows, templates) => buildLedger({ instances: rows, templates, rentalGroups: ['Harbor Flat'], today: TODAY })
const text = (h) => h.replace(/<pre[^>]*>[^<]*<\/pre>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/<!-- -->/g, '')
  .replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
// The debt card's own markup: from its panel to the next one.
const card = (h) => {
  const a = h.indexOf('data-panel="Share of income to debt payments"')
  const b = h.indexOf('data-panel=', a + 10)
  return h.slice(a, b < 0 ? undefined : b)
}
const draw = (rows, templates) => {
  const L = ledger(rows, templates)
  const h = renderToStaticMarkup(<Health L={L} />)
  return { h, c: card(h), t: text(card(h)), all: text(h), H: healthRead(L) }
}
const refs = (h) => [...h.matchAll(/data-ref="([^"]*)" data-label="([^"]*)" data-pos="([^"]*)"/g)].map((m) => ({ y: Number(m[1]), label: m[2], pos: m[3] }))
const chartData = (h) => JSON.parse(h.match(/data-chart="line">([^<]*)</)[1].replace(/&quot;/g, '"'))
const YARD = 'Yardstick: 36% of income or less on track, 36 to 43% watch, above 43% act. This is the lenders\' common rule of thumb, measured here against the income on record.'

describe('no bill marked', () => {
  const { c, t } = draw(household(), BASE)
  it('says so, says where to mark one, and has no verdict', () => {
    expect(t).toContain('– None marked')
    expect(t).toContain('No bill is marked as a debt payment, so there is nothing to count. To mark one, open the bill under More, then Bills & Income, and turn on “This is a debt payment”.')
    expect(t).not.toContain('Not set up')
    expect(t).toMatch(/Share of income to debt payments – None marked —/)
    expect(c).not.toContain('data-chart')
  })
  it('names its yardstick, and states it is a rule of thumb measured against the income on record', () => {
    expect(t).toContain(YARD)
    expect(t).not.toContain('Counted:')
  })
})

describe('one bill marked, on track', () => {
  const { c, t } = draw(household(), mark(BASE, 'mortgage'))
  it('the figure, its verdict, and the line under it', () => {
    expect(t).toContain('✓ On track')
    expect(t).toContain('28% of income')
    expect(t).toContain('$1,400 a month to bills marked as debt, against $5,000 of income on record (not income before tax), over January to December 2026. The marked bill: Home Mortgage $1,400.')
  })
  it('a chart with both yardstick lines labelled, each pointing away from the other, ending on the figure', () => {
    expect(refs(c)).toEqual([{ y: 36, label: '36% on track', pos: 'insideTopLeft' }, { y: 43, label: '43% act above', pos: 'insideBottomRight' }])
    expect(chartData(c).at(-1)).toMatchObject({ y: 2026, m: 12, value: 28, label: 'Dec 26' })
    expect(t).toContain('Share of income to debt, 12 months to here: 28%')
  })
  it('the rule paragraph states each counting rule', () => {
    for (const s of ['at what was paid each month', 'counts once: at its own figure, or inside the card\'s payment when the card is marked too',
      'A marked card counts at its whole payment', 'made dormant counts for the months it was paid', 'in a rental group counts like any other, as its rent counts in income',
      'A lender reads income before tax', 'With fewer than 12 complete months, the share reads the months there are',
      'income paid onto a card, or filed under Transfer, is not counted', 'and has a payment that month', 'more refunded than paid reads as 0%']) expect(t).toContain(s)
  })
})

describe("the chart's scale: evenly spaced round ticks from 0, past both lines and the data (lead, 08:25)", () => {
  const axis = (c) => JSON.parse(c.match(/data-yaxis="([^"]*)"/)[1].replace(/&quot;/g, '"'))
  const even = (t) => t.every((x, i) => i === 0 || x - t[i - 1] === t[1] - t[0])
  const holds = ({ domain, ticks }, values) => {
    const hi = Math.max(43, ...values)
    expect(domain[1] - hi).toBeGreaterThanOrEqual(Math.max(3, hi * 0.08))
    expect(even(ticks)).toBe(true)
    expect(ticks[0]).toBe(domain[0]); expect(ticks.at(-1)).toBe(domain[1])
    expect(ticks).toContain(0)
    expect(ticks.length).toBeLessThanOrEqual(6)
    expect(domain[1]).toBeGreaterThan(hi)
    expect(domain[0]).toBeLessThanOrEqual(Math.min(0, ...values))
    const step = ticks[1] - ticks[0]
    expect(step / 10 ** Math.floor(Math.log10(step))).toBeOneOf([1, 2, 2.5, 5])
    for (const t of ticks) expect(Math.abs(t % step)).toBe(0)
  }
  it('on the page: data at 28% reads 0, 10, 20, 30, 40, 50%, not a top tick at the data', () => {
    const { c } = draw(household(), mark(BASE, 'mortgage'))
    expect(axis(c)).toEqual({ domain: [0, 50], ticks: [0, 10, 20, 30, 40, 50], labels: ['0%', '10%', '20%', '30%', '40%', '50%'] })
  })
  it('on the page: at 49% the top is 60%, in steps of 20', () => {
    const { c } = draw(household(), mark(BASE, 'mortgage', 'truck', 'visa'))
    expect(axis(c).ticks).toEqual([0, 20, 40, 60])
  })
  it('at the act line, just over it, over 100% and far over it, and with a month below zero', () => {
    const cases = [[19], [43], [44], [47], [48], [49], [50], [53], [59], [60], [99], [100], [130], [250], [999], [4800], [-3, 20], [-10, 40]]
    for (const v of cases) holds(debtScale(v), v)
    expect(debtScale([19]).ticks).toEqual([0, 10, 20, 30, 40, 50])
    expect(debtScale([53]).ticks).toEqual([0, 20, 40, 60])
    expect(debtScale([130]).ticks).toEqual([0, 50, 100, 150])
    expect(debtScale([100]).ticks).toEqual([0, 25, 50, 75, 100, 125])
    expect(debtScale([-20, 30]).ticks).toEqual([-20, 0, 20, 40, 60])
    expect(debtScale([-10, 40]).ticks).toEqual([-20, 0, 20, 40, 60])
    expect(debtScale([]).ticks).toEqual([0, 10, 20, 30, 40, 50])
    expect(debtScale([46]).ticks).toEqual([0, 10, 20, 30, 40, 50])
    expect(debtScale([47]).ticks).toEqual([0, 20, 40, 60])
    expect(debtScale([48]).ticks).toEqual([0, 20, 40, 60])
    expect(debtScale([4800]).ticks).toEqual([0, 2000, 4000, 6000])
  })
})

describe('watch, and act', () => {
  it('two marked: 37%, watch', () => {
    const { t } = draw(household(), mark(BASE, 'mortgage', 'truck'))
    expect(t).toContain('◐ Watch')
    expect(t).toContain('37% of income')
    expect(t).toContain('Largest: Home Mortgage $1,400, Truck Loan $450.')
  })
  it('three marked: 49%, act; the finding is in "Look here first" with its two printed figures', () => {
    const { t, all, H } = draw(household(), mark(BASE, 'mortgage', 'truck', 'visa'))
    expect(t).toContain('! Act')
    expect(t).toContain('49% of income')
    expect(t).toContain('$2,450 a month to bills marked as debt, against $5,000 of income on record (not income before tax), over January to December 2026. Largest: Home Mortgage $1,400, Orchard Visa $600, Truck Loan $450.')
    expect(H.findings.map((f) => f.key)).toContain('debt')
    expect(all).toContain('Debt payments above 36% of income on record')
    expect(all).toContain('$650 a month $7,800 a year')
  })
})

describe('the line under the figure', () => {
  it('past three bills the rest are together, and every part adds to the payments printed', () => {
    const odd = [['a', 333.33], ['b', 212.71], ['c', 99.99], ['d', 45.45], ['e', 17.17]]
    const templates = [...BASE, ...odd.map(([k]) => tpl(k, `Loan ${k.toUpperCase()}`, { debtPayment: true }))]
    const rows = household({ extra: (y, m, k) => odd.map(([key, v]) => ({ id: `${key}_${y}-${m}`, templateKey: key, type: 'Expense', category: 'Bill', year: y, month: m, amount: -(v + (k % 3) * 0.37) })) })
    const { t } = draw(rows, templates)
    const line = t.match(/(\$[\d,]+) a month to bills marked as debt.*?Largest: (.*?)\./)
    const total = Number(line[1].replace(/[$,]/g, ''))
    expect(line[2]).toMatch(/^Loan A \$\d+, Loan B \$\d+, Loan C \$\d+, and 2 others \$\d+$/)
    const parts = [...line[2].matchAll(/\$([\d,]+)/g)].map((m) => Number(m[1].replace(/,/g, '')))
    expect(parts.reduce((s, v) => s + v, 0)).toBe(total)
  })
  it('a dormant marked bill is named as dormant', () => {
    const templates = [...mark(BASE, 'mortgage'), tpl('old-loan', 'Old Loan', { debtPayment: true, active: false })]
    const rows = household({ extra: (y, m, k) => (k >= 7 ? [{ id: `old_${y}-${m}`, templateKey: 'old-loan', type: 'Expense', category: 'Bill', year: y, month: m, amount: -240 }] : []) })
    expect(draw(rows, templates).t).toContain('Largest: Home Mortgage $1,400, Old Loan (dormant) $120.')
  })
  it('marked bills with no payment in these months: 0%, and it says so', () => {
    const templates = [...BASE, tpl('paid-off', 'Paid Off Loan', { debtPayment: true, active: false })]
    const { t } = draw(household(), templates)
    expect(t).toContain('0% of income')
    expect(t).toContain('$0 a month to bills marked as debt, against $5,000 of income on record (not income before tax), over January to December 2026. No marked bill had a payment in these months.')
  })
})

describe('a short history', () => {
  it('two complete months: the figure over those months, named; the chart says what it needs', () => {
    const { t } = draw(household({ months: 2 }), mark(BASE, 'mortgage', 'truck'))
    expect(t).toContain('37% of income')
    expect(t).toContain('over November to December 2026')
    expect(t).toContain('The chart needs 3 complete months on record.')
  })
  it('marked but no income on record: says there is no income to measure against and names the marked bills; no verdict', () => {
    const { c, t } = draw(household().filter((r) => r.templateKey !== 'pay'), mark(BASE, 'mortgage', 'truck'))
    expect(c).toMatch(/text-2xl[^>]*>No income on record</)
    expect(t).toContain('– No income')
    expect(t).toContain('No income on record in January to December 2026, so there is nothing to measure the payments against. Marked: Home Mortgage and Truck Loan.')
    expect(t).toContain('There is no income on record in these months, so there is no share to draw.')
    expect(t).not.toContain('Not enough data')
    expect(t).not.toContain('The chart needs')
    expect(t).not.toContain('a month to bills marked as debt')
  })
})

describe('on every state: readable, no colour alone, nothing that is not a figure', () => {
  const states = [BASE, mark(BASE, 'mortgage'), mark(BASE, 'mortgage', 'truck'), mark(BASE, 'mortgage', 'truck', 'visa')]
  it('no text class under 11 px in the card, and no NaN, undefined, Infinity or "$-"', () => {
    for (const s of states) {
      const { c, t } = draw(household(), s)
      expect(c).not.toMatch(/text-\[(\d|10)px\]/)
      expect(t).not.toMatch(/NaN|undefined|Infinity|\$-|null/)
    }
  })
  it('every verdict chip carries an icon and a word', () => {
    const chips = states.map((s) => draw(household(), s).t.match(/(✓ On track|◐ Watch|! Act|– None marked)/)?.[1])
    expect(chips).toEqual(['– None marked', '✓ On track', '◐ Watch', '! Act'])
  })
})

// The card's markup outside its fold (what shows without a tap), and inside it.
const shownOf = (c) => text(c.replace(/<details[\s\S]*?<\/details>/g, ' '))
const foldOf = (c) => text((c.match(/<details[\s\S]*?<\/details>/) || [''])[0])

describe('round 2: what shows, what folds, and the cases the reader found', () => {
  it('the general rule is folded under "How this is counted"; the line about this household is not', () => {
    const { c } = draw(household(), mark(BASE, 'mortgage'))
    expect(foldOf(c)).toContain('How this is counted')
    expect(foldOf(c)).toContain('Counted: every payment on a bill marked as a debt payment')
    expect(shownOf(c)).not.toContain('Counted: every payment')
    expect(shownOf(c)).toContain('of income on record (not income before tax)')
  })
  it('names, without a tap, how much is in a rental group whose rent is in income', () => {
    const templates = [...mark(BASE, 'mortgage'), tpl('flat-loan', 'Harbor Flat Mortgage', { category: 'Harbor Flat', debtPayment: true }), tpl('flat-rent', 'Harbor Flat Rent', { type: 'Income', category: 'Harbor Flat' })]
    const rows = household({ extra: (y, m) => [
      { id: `flat-loan_${y}-${m}`, templateKey: 'flat-loan', name: 'flat-loan', category: 'Harbor Flat', type: 'Expense', year: y, month: m, amount: -900, paid: true },
      { id: `flat-rent_${y}-${m}`, templateKey: 'flat-rent', name: 'flat-rent', category: 'Harbor Flat', type: 'Income', year: y, month: m, amount: 1200, paid: true }] })
    const { c } = draw(rows, templates)
    expect(shownOf(c)).toContain('$2,300 a month to bills marked as debt, against $6,200 of income on record (not income before tax), over January to December 2026. Largest: Home Mortgage $1,400, Harbor Flat Mortgage $900. Of it, $900 a month is in the rental group Harbor Flat, whose rent is in that income.')
    expect(shownOf(c)).toContain('37% of income')
  })
  it('more refunded than paid: 0%, said as a refund, never a negative payment or share', () => {
    const templates = [...BASE, tpl('refunds', 'Store Card Plan', { debtPayment: true })]
    const rows = household({ extra: (y, m) => [{ id: `refunds_${y}-${m}`, templateKey: 'refunds', name: 'refunds', category: 'Bill', type: 'Expense', year: y, month: m, amount: 428, isCredit: true, paid: true }] })
    const { c, t } = draw(rows, templates)
    expect(t).toContain('0% of income')
    expect(shownOf(c)).toContain('Refunds on the bills marked as debt came to $428 a month more than was paid on them, so no payment counts, against $5,000 of income on record (not income before tax), over January to December 2026.')
    expect(t).not.toMatch(/-\$|-\d+%|\$-/)
    expect(JSON.parse(c.match(/data-chart="line">([^<]*)</)[1].replace(/&quot;/g, '"')).every((p) => p.value >= 0)).toBe(true)
  })
  it('a marked bill inside a marked card, and a month the card has no payment, are said without a tap', () => {
    const onVisa = { onCard: { key: 'visa', name: 'Orchard Visa' } }
    const rows = household().filter((r) => !(r.templateKey === 'visa' && r.year === 2026 && r.month === 6))
      .map((r) => (r.templateKey === 'truck' ? { ...r, ...onVisa } : r))
    const { c } = draw(rows, mark(BASE, 'visa', 'truck'))
    expect(shownOf(c)).toContain('Truck Loan is paid with Orchard Visa, which is marked too: it counts inside its payment. Orchard Visa has no payment in June 2026, so Truck Loan counts at its own figure that month.')
    expect(c).toContain('data-facts')
  })
})

describe('round 2: a marked bill that was refunded more than paid, beside others that were paid', () => {
  it('is named as refunded, never as a negative payment, and the parts still add to the payments printed', () => {
    const templates = [...mark(BASE, 'mortgage'), tpl('refunds', 'Store Card Plan', { debtPayment: true })]
    const rows = household({ extra: (y, m) => [{ id: `refunds_${y}-${m}`, templateKey: 'refunds', name: 'refunds', category: 'Bill', type: 'Expense', year: y, month: m, amount: 100, isCredit: true, paid: true }] })
    const { t } = draw(rows, templates)
    expect(t).toContain('$1,300 a month to bills marked as debt')
    expect(t).toContain('Largest: Home Mortgage $1,400, Store Card Plan $100 refunded.')
    expect(t).not.toMatch(/-\$|\$-/)
  })
})

describe('round 3: what the re-read at d433e28 asked to see', () => {
  it('B: a marked card says, without a tap, that it counts at its whole payment, spending on it included', () => {
    const { c } = draw(household(), mark(BASE, 'visa', 'mortgage'))
    expect(shownOf(c)).toContain('Orchard Visa counts at its whole payment, new spending on it included.')
    expect(c).toContain('data-facts')
    const two = [...BASE, tpl('store', 'Store Card', { category: 'Credit Card' })]
    const rows = household({ extra: (y, m) => [{ id: `store_${y}-${m}`, templateKey: 'store', name: 'store', category: 'Credit Card', type: 'Expense', year: y, month: m, amount: -90, paid: true }] })
    expect(shownOf(draw(rows, mark(two, 'visa', 'store')).c)).toContain('Orchard Visa and Store Card count at their whole payments, new spending on them included.')
    // no marked card: nothing of the kind
    expect(shownOf(draw(household(), mark(BASE, 'mortgage')).c)).not.toContain('whole payment')
  })

  it('A: a month the marked card has only a refund is said like a month with no payment', () => {
    const onVisa = { onCard: { key: 'visa', name: 'Orchard Visa' } }
    const rows = household().map((r) => (r.templateKey === 'visa' && r.year === 2026 && r.month === 6 ? { ...r, amount: 40, isCredit: true } : r))
      .map((r) => (r.templateKey === 'truck' ? { ...r, ...onVisa } : r))
    const { c } = draw(rows, mark(BASE, 'visa', 'truck'))
    expect(shownOf(c)).toContain('Orchard Visa has no payment in June 2026, so Truck Loan counts at its own figure that month.')
  })

  it('C: the finding\'s income is the income printed on the card, and every dollar in it follows from that', () => {
    const rows = household().map((r) => (r.templateKey === 'pay' ? { ...r, amount: 4998.6 } : r))
    const { c, all, H } = draw(rows, mark(BASE, 'mortgage', 'truck', 'visa'))
    expect(shownOf(c)).toContain('against $4,999 of income on record')
    const f = H.findings.find((x) => x.key === 'debt')
    expect(all).toContain(f.text.slice(0, 60))
    expect(f.text).toContain('36% of that income ($4,999 a month) is $1,800, $650 a month below the payments, $7,800 a year.')
  })
})

describe('what the card says about this household, in order and in number', () => {
  const onVisa = { onCard: { key: 'visa', name: 'Orchard Visa' } }
  const factsOf = (c) => text((c.match(/<p[^>]*data-facts[^>]*>[\s\S]*?<\/p>/) || [''])[0])
  it('two rental groups: "groups", named in order of name', () => {
    const templates = [...mark(BASE, 'mortgage'), tpl('harbor-loan', 'Harbor Flat Mortgage', { category: 'Harbor Flat', debtPayment: true }),
      tpl('elm-loan', 'Elm Cottage Mortgage', { category: 'Elm Cottage', debtPayment: true })]
    const rows = household({ extra: (y, m) => [
      { id: `harbor-loan_${y}-${m}`, templateKey: 'harbor-loan', name: 'harbor-loan', category: 'Harbor Flat', type: 'Expense', year: y, month: m, amount: -900, paid: true },
      { id: `elm-loan_${y}-${m}`, templateKey: 'elm-loan', name: 'elm-loan', category: 'Elm Cottage', type: 'Expense', year: y, month: m, amount: -500, paid: true }] })
    const L = buildLedger({ instances: rows, templates, rentalGroups: ['Harbor Flat', 'Elm Cottage'], today: TODAY })
    const c = card(renderToStaticMarkup(<Health L={L} />))
    expect(shownOf(c)).toContain('Of it, $1,400 a month is in the rental groups Elm Cottage and Harbor Flat, whose rent is in that income.')
  })
  it('two bills inside one marked card: "are" and "they", named in order of name', () => {
    const templates = [...mark(BASE, 'visa', 'truck'), tpl('appliance', 'Appliance Plan', { debtPayment: true })]
    const rows = household({ extra: (y, m) => [{ id: `appliance_${y}-${m}`, templateKey: 'appliance', name: 'appliance', category: 'Bill', type: 'Expense', year: y, month: m, amount: -75, paid: true, ...onVisa }] })
      .map((r) => (r.templateKey === 'truck' ? { ...r, ...onVisa } : r))
    expect(factsOf(draw(rows, templates).c)).toBe('Orchard Visa counts at its whole payment, new spending on it included. ' +
      'Appliance Plan and Truck Loan are paid with Orchard Visa, which is marked too: they count inside its payment.')
  })
  it('a card with no payment in two months: "those months"; and the whole-payment sentence comes first', () => {
    const rows = household().filter((r) => !(r.templateKey === 'visa' && r.year === 2026 && (r.month === 6 || r.month === 7)))
      .map((r) => (r.templateKey === 'truck' ? { ...r, ...onVisa } : r))
    expect(factsOf(draw(rows, mark(BASE, 'visa', 'truck')).c)).toBe('Orchard Visa counts at its whole payment, new spending on it included. ' +
      'Truck Loan is paid with Orchard Visa, which is marked too: it counts inside its payment. ' +
      'Orchard Visa has no payment in June 2026 and July 2026, so Truck Loan counts at its own figure those months.')
  })
  it('two marked cards are named in order of name, whatever order the bills are kept in', () => {
    const templates = mark([...BASE, tpl('apex', 'Apex Card', { category: 'Credit Card' })], 'visa', 'apex')
    const rows = household({ extra: (y, m) => [{ id: `apex_${y}-${m}`, templateKey: 'apex', name: 'apex', category: 'Credit Card', type: 'Expense', year: y, month: m, amount: -90, paid: true }] })
    expect(factsOf(draw(rows, templates).c)).toBe('Apex Card and Orchard Visa count at their whole payments, new spending on them included.')
  })
})
