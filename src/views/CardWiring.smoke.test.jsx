// The screens' own wiring for bills on cards, pinned where a figure is made:
// the Month screen's look at next month, a group's own net, the rentals bar, and
// the small counts the lines under the figures use. Rendered to markup, charts
// read from their data. Synthetic data only.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const ctx = { current: null }
const clock = vi.hoisted(() => ({ today: { y: 2026, m: 12, day: 30 } }))
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current, DEFAULT_ENVELOPES: [] }))
vi.mock('../lib/useToday', () => ({ useToday: () => clock.today }))
// A chart shows its data as text, so what each bar would be drawn from can be read.
vi.mock('recharts', () => {
  const pass = ({ children }) => <>{children}</>
  const none = () => null
  const chart = (name) => ({ data, children }) => <><pre data-chart={name}>{JSON.stringify(data)}</pre>{children}</>
  return { ResponsiveContainer: pass, LineChart: chart('line'), BarChart: chart('bar'), Line: none, Bar: none, Cell: none,
    XAxis: none, YAxis: none, Tooltip: none, CartesianGrid: none, ReferenceLine: none, Customized: none, LabelList: none }
})
const { Month } = await import('./Month.jsx')
const { Trends } = await import('./Trends.jsx')
const { withCards, cardBillsOf } = await import('../lib/paidWith.js')
const { afterBills } = await import('../lib/afterBills.js')
const { configureCategories } = await import('../lib/status.js')

beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  store.set('bt.trendsView', 'all') // Trends opens on Health; these pins are on the screen as it was, now All charts
  configureCategories({ config: { groups: [{ name: 'Harbor Flat', rental: true }] } })
})
afterAll(() => configureCategories({}))

const visa = { id: 'visa', key: 'visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true, amount: -300, dueDay: 25, frequency: 'monthly' }
const tune = { id: 'tune', key: 'tune', name: 'Tunewave Music', category: 'Subscription', type: 'Expense', active: true, amount: -10.99, dueDay: 1, frequency: 'monthly' }
const hoa = { id: 'hoa', key: 'hoa', name: 'Harbor HOA', category: 'Harbor Flat', type: 'Expense', active: true, amount: -210, dueDay: 20, frequency: 'monthly' }
const rent = { id: 'hrent', key: 'hrent', name: 'Harbor Rent', category: 'Harbor Flat', type: 'Income', active: true, amount: 1500, dueDay: 1, frequency: 'monthly' }
const row = (t, y, m, extra = {}) => ({ id: `${t.key}_${y}-${m}`, templateKey: t.key, name: t.name, category: t.category, type: t.type,
  year: y, month: m, amount: t.amount, dueDay: t.dueDay, paid: true, ...extra })
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/<!-- -->/g, '').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')
const use = (templates, rows) => {
  ctx.current = { templates, instances: withCards(rows, templates), setPaid: () => {}, updateInstance: () => {}, needsReview: [],
    effectiveAmount: (t) => t.amount, missions: [], prefs: {}, plan: null, contributionKeys: new Set() }
}

describe("the Month screen's look at next month", () => {
  // 30 Dec: January is not opened yet. The subscription is due on the 1st.
  const rows = [visa, tune].map((t) => row(t, 2026, 12))
  it('a bill on a card due in the first days of next month is not due from the bank', () => {
    use([visa, tune], rows)
    const plain = text(renderToStaticMarkup(<Month ym={{ y: 2026, m: 12 }} setYm={() => {}} />))
    expect(plain).toContain('🔔 1 DUE SOON')
    use([visa, { ...tune, paidWith: { card: 'visa' } }], rows)
    const marked = text(renderToStaticMarkup(<Month ym={{ y: 2026, m: 12 }} setYm={() => {}} />))
    expect(marked).not.toContain('DUE SOON')
  })
})

describe("a group's own net and the rentals bar count the group's bill on a card", () => {
  const rows = [visa, hoa, rent].map((t) => row(t, 2026, 11))
  const marked = [visa, rent, { ...hoa, paidWith: { card: 'visa' } }]
  it('Month, by group: Harbor Flat nets 1,500 − 210 either way', () => {
    localStorage.setItem('bt.monthView', 'grouped')
    clock.today = { y: 2026, m: 11, day: 30 }
    use(marked, rows)
    const t = text(renderToStaticMarkup(<Month ym={{ y: 2026, m: 11 }} setYm={() => {}} />))
    expect(t).toContain('🏠 Harbor Flat $1,290/mo')
    use([visa, rent, hoa], rows)
    expect(text(renderToStaticMarkup(<Month ym={{ y: 2026, m: 11 }} setYm={() => {}} />))).toContain('🏠 Harbor Flat $1,290/mo')
    localStorage.removeItem('bt.monthView')
    clock.today = { y: 2026, m: 12, day: 30 }
  })
  it('Trends: the rentals bar is 1,290 either way, while the month net counts the HOA once', () => {
    const bars = (templates) => {
      use(templates, rows)
      const html = renderToStaticMarkup(<Trends />)
      return [...html.matchAll(/data-chart="bar">([^<]*)</g)].map((m) => JSON.parse(m[1].replace(/&quot;/g, '"')))
    }
    const series = bars(marked)[0]
    const nov = series.find((d) => d.name === 'NOV 26')
    expect(nov.rentals).toBe(1290)
    expect(nov.spend).toBe(-300) // the HOA is inside the card payment
    expect(bars([visa, rent, hoa])[0].find((d) => d.name === 'NOV 26').rentals).toBe(1290)
  })
})

describe('Trends when the bills on cards come to more than the card payments', () => {
  it('Credit Card reads 0 and the note says by how much', () => {
    // Nov: card payment 20, the subscription on it 30: 10 is in no card payment.
    const t = [{ ...visa, amount: -20 }, { ...tune, amount: -30, paidWith: { card: 'visa' } }]
    use(t, [row(t[0], 2026, 11), row(t[1], 2026, 11)])
    const s = text(renderToStaticMarkup(<Trends />))
    expect(s).toContain('💳 $30/mo of bills go on cards. They show under their own category, so Credit Card here is the card payments less that. That is $10/mo more than the card payments here, so Credit Card shows $0 and that much is in no card payment.')
    use(t.map((x) => (x.key === 'visa' ? { ...x, amount: -300 } : x)), [row({ ...visa }, 2026, 11), row(t[1], 2026, 11)])
    expect(text(renderToStaticMarkup(<Trends />))).not.toContain('more than the card payments')
  })
})

describe('the counts the lines use', () => {
  const t = [visa, { ...tune, paidWith: { card: 'visa' } }]
  const read = withCards([
    row(tune, 2026, 12), // a charge
    row(tune, 2026, 12, { id: 'z', amount: 0 }), // no amount
    row(tune, 2026, 12, { id: 'cr', amount: 2, isCredit: true }), // a refund
  ], t)
  it('cardBillsOf counts charges with an amount, and takes a refund off', () => {
    expect(cardBillsOf(read)).toEqual({ count: 1, amount: 8.99, loose: { count: 0, amount: 0 } })
  })
  it('After bills counts the bills on cards with an amount, not refunds or empty rows', () => {
    const bal = { id: 'b', templateKey: 'chk', type: 'Balance', amount: 1000, year: 2026, month: 12 }
    expect(afterBills([...read, bal], { kindOf: () => 'checking', rel: 0 }).onCards).toBe(1)
  })
  it('an extra charge (one-off) of a bill on a card goes on the card too', () => {
    const extra = withCards([row(tune, 2026, 12, { id: 'tune_2026-12_x1', adhoc: true, amount: -4.5 })], t)[0]
    expect(extra.onCard).toEqual({ key: 'visa', name: 'Skyline Visa' })
  })
})
