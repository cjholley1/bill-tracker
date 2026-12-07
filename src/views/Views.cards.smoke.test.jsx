// Subscriptions, the Matrix, Trends and the Plan's month tab with a bill on a
// card: it is named, and what each screen says about it is true. With nothing
// marked none of it is said. Rendered to markup. Synthetic data only.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const ctx = { current: null }
const { TODAY } = vi.hoisted(() => {
  const d = new Date()
  return { TODAY: { y: d.getFullYear(), m: d.getMonth() + 1, day: 20 } }
})
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current, DEFAULT_ENVELOPES: [{ id: 'f', name: 'Food', pct: 40 }] }))
vi.mock('../lib/useToday', () => ({ useToday: () => TODAY }))
const { Subscriptions } = await import('./Subscriptions.jsx')
const { Matrix } = await import('./Matrix.jsx')
const { Trends } = await import('./Trends.jsx')
const { Plan } = await import('./Plan.jsx')
const { withCards } = await import('../lib/paidWith.js')
const { afterBills } = await import('../lib/afterBills.js')
const { addMonths } = await import('../lib/dates.js')

beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) }
  store.set('bt.trendsView', 'all') // Trends opens on Health; these pins are on the screen as it was, now All charts
})

const visa = { id: 'visa', key: 'visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true, amount: -300 }
const tune = { id: 'tune', key: 'tune', name: 'Tunewave Music', category: 'Subscription', type: 'Expense', active: true, amount: -10.99, dueDay: 3 }
const pay = { id: 'pay', key: 'pay', name: 'Paycheck', category: 'Income', type: 'Income', active: true, amount: 3000 }
const rows = []
for (let k = -13; k <= 0; k++) {
  const { y, m } = addMonths(TODAY.y, TODAY.m, k)
  const r = (t, amount, extra = {}) => rows.push({ id: `${t.key}_${y}-${m}`, templateKey: t.key, name: t.name, category: t.category,
    type: t.type, year: y, month: m, amount, dueDay: t.dueDay ?? 25, paid: k < 0, ...extra })
  r(pay, 3000); r(visa, -300); r(tune, -10.99, k === 0 ? { paid: false } : {})
}
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/<!-- -->/g, '').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')
const render = (El, templates) => {
  ctx.current = { templates, instances: withCards(rows, templates), setPaid: () => {}, setDormant: () => {},
    plan: null, savePlan: () => {}, prefs: {} }
  return text(renderToStaticMarkup(<El />))
}
const unmarked = [pay, visa, tune]
const marked = [pay, visa, { ...tune, paidWith: { card: 'visa' } }]

describe('a bill on a card on the other screens', () => {
  it('Subscriptions: still shows what it costs, names the card, and says how much goes on cards', () => {
    const t = render(Subscriptions, marked)
    expect(t).toContain('$11 per month')
    expect(t).toContain('💳 $11/mo of this goes on cards, so it is paid inside those card payments.')
    expect(t).toContain('💳 Skyline Visa')
    expect(render(Subscriptions, unmarked)).not.toContain('goes on cards')
  })
  it('Matrix: names the card and never draws it as a late bill', () => {
    const t = render(Matrix, marked)
    expect(t).toContain('💳 Tunewave Music')
    expect(t).toContain('violet: on a card that month · 💳 on a card now')
    const html = renderToStaticMarkup(<Matrix />)
    expect(html).toContain('text-violet-400')
    expect(html).not.toContain('text-red-400 font-bold')
    const plain = render(Matrix, unmarked)
    expect(plain).not.toContain('💳')
    expect(renderToStaticMarkup(<Matrix />)).toContain('text-red-400 font-bold') // the same bill, unmarked: late
  })
  it('Trends: the totals leave it out and the notes say so; nothing is said with nothing marked', () => {
    const t = render(Trends, marked)
    expect(t).toContain('Bills on cards count once, in the card payment.')
    expect(t).toContain('Bills on cards count in the card payment.')
    expect(t).toContain('💳 $11/mo of bills go on cards. They show under their own category, so Credit Card here is the card payments less that.')
    const plain = render(Trends, unmarked)
    expect(plain).not.toContain('on cards')
    expect(plain).toContain('$311') // avg spend: card 300 + 10.99, nothing marked
    expect(t).toContain('$300')
  })
  it("the Plan's month tab says so when this month has one", () => {
    localStorage.setItem('bt.planBasis', 'month')
    expect(render(Plan, marked)).toContain('Bills on cards are counted in the card payment, not on their own.')
    expect(render(Plan, unmarked)).not.toContain('Bills on cards')
  })
  it("After bills counts how many it leaves out, for the line that says why", () => {
    const month = withCards(rows.filter((i) => i.year === TODAY.y && i.month === TODAY.m), marked)
    const bal = { id: 'b', templateKey: 'chk', type: 'Balance', amount: 1000, year: TODAY.y, month: TODAY.m }
    expect(afterBills([...month, bal], { kindOf: () => 'checking', rel: 0 }).onCards).toBe(1)
    expect(afterBills([...rows.filter((i) => i.year === TODAY.y && i.month === TODAY.m), bal], { kindOf: () => 'checking', rel: 0 }).onCards).toBe(0)
  })
})

describe('Projections', () => {
  it('Recurring bills says how many bills on cards it leaves out, and nothing when none is marked', async () => {
    const { Projections } = await import('./Projections.jsx')
    const draw = (templates) => {
      ctx.current = { templates, instances: withCards(rows, templates), missions: [], properties: [], plan: null,
        prefs: { autoMarkAutopay: true }, savePrefs: () => {}, addTemplate: () => {}, addMission: () => {},
        saveMission: () => {}, deleteMission: () => {} }
      return text(renderToStaticMarkup(<Projections onNavigate={() => {}} />))
    }
    const t = draw(marked)
    expect(t).toContain('Recurring bills 1 on cards left out: their card payments count -$300')
    expect(draw(unmarked)).toContain('Recurring bills -$311')
  })
})
