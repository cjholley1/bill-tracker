// The Spending Plan and Projections with a bill paid with a card. The card
// payment is what counts; the bill is not counted a second time. Synthetic data.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToString } from 'react-dom/server'

const ctx = { current: null }
const { TODAY } = vi.hoisted(() => ({ TODAY: { y: 2026, m: 12, day: 3 } }))
vi.mock('../lib/DataContext', () => ({
  useData: () => ctx.current,
  DEFAULT_ENVELOPES: [{ id: 'food', name: 'Food', pct: 40 }],
}))
vi.mock('../lib/useToday', () => ({ useToday: () => TODAY }))

const { Plan, cardSentence } = await import('./Plan.jsx')
const { buildHistory, planFigures, baselines, burnRate } = await import('../lib/projections.js')
const { withCards } = await import('../lib/paidWith.js')

beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  }
})

const base = [
  { key: 'pay', name: 'PAY', type: 'Income', category: 'Income', active: true, frequency: 'monthly', amount: 0 },
  { key: 'rent', name: 'RENT', type: 'Expense', category: 'Bill', active: true, frequency: 'monthly', amount: 0 },
  { key: 'visa', name: 'SKYLINE VISA', type: 'Expense', category: 'Credit Card', active: true, frequency: 'monthly', amount: 0 },
  { key: 'tune', name: 'TUNEWAVE', type: 'Expense', category: 'Subscription', active: true, frequency: 'monthly', amount: 0 },
  { key: 'chk', name: 'MAIN CHECKING BALANCE', type: 'Balance', category: 'Balance', active: true, frequency: 'monthly', amount: 0 },
]
const marked = base.map((t) => (t.key === 'tune' ? { ...t, paidWith: { card: 'visa' } } : t))
// Each month: 5,000 in, rent 1,800, the card payment 700 (which holds the 20
// subscription), the subscription 20, and the balance falls by 100 a month: so
// 2,600 of everyday spending that has no row (5,000 - 2,500 + 100).
const ledger = () => {
  const rows = []
  let id = 0
  const add = (key, m, type, amount) => rows.push({ id: `r${id++}`, templateKey: key, year: 2026, month: m, type,
    category: base.find((t) => t.key === key).category, amount, paid: true })
  for (let m = 1; m <= 11; m++) {
    add('pay', m, 'Income', 5000); add('rent', m, 'Expense', -1800); add('visa', m, 'Expense', -700)
    add('tune', m, 'Expense', -20); add('chk', m, 'Balance', 4000 - 100 * m)
  }
  return rows
}
const months = Array.from({ length: 11 }, (_, k) => ({ y: 2026, m: k + 1 }))

describe('Projections count a bill on a card once', () => {
  it('Recurring bills leave the marked bill out, and its row still shows its cost', () => {
    const before = baselines(base, ledger(), months, months)
    const after = baselines(marked, withCards(ledger(), marked), months, months)
    expect(before.bills).toBe(-2520)
    expect(after.bills).toBe(-2500)
    const row = after.rows.find((r) => r.key === 'tune')
    expect(row).toMatchObject({ value: 20, onCard: { key: 'visa', name: 'SKYLINE VISA' } })
  })
  it('everyday spending is no longer short by the bill counted twice', () => {
    const win = { months, excludeEpisodic: false }
    const before = burnRate(ledger(), base, win)
    const after = burnRate(withCards(ledger(), marked), marked, win)
    expect(before.value).toBe(2580)
    expect(after.value).toBe(2600)
    expect(after.cardBills).toBe(-200)
    expect(before.cardBills).toBe(0)
  })
  it('a mark whose card went dormant counts as bank money again', () => {
    const dormant = marked.map((t) => (t.key === 'visa' ? { ...t, active: false } : t))
    expect(baselines(dormant, withCards(ledger(), dormant), months, months).rows.find((r) => r.key === 'tune').onCard)
      .toBeUndefined()
  })
  it('a marked bill with no figure is not an unresolved biller', () => {
    const t = marked.map((x) => (x.key === 'tune' ? { ...x } : x))
    const rows = ledger().filter((i) => i.templateKey !== 'tune')
    expect(baselines(t, rows, months, months).unresolved.map((r) => r.key)).toEqual([])
    expect(baselines(base, rows, months, months).unresolved.map((r) => r.key)).toEqual(['tune'])
  })
})

describe('what the Plan says about cards', () => {
  const render = (templates) => {
    ctx.current = { templates, instances: withCards(ledger(), templates), plan: null, savePlan: () => {}, prefs: {} }
    localStorage.setItem('bt.planBasis', 'typical')
    return renderToString(<Plan />)
  }
  it('with nothing marked, the sentence it has always said', () => {
    const html = render(base)
    expect(html).toContain('Bills include $700 a month of card payments. Whatever you put on those cards is already counted there, so an envelope for the same spending would count it twice.')
    expect(html).toContain('$2,520')
  })
  it('with a bill marked, Bills leave it out and the sentence says so', () => {
    const html = render(marked)
    expect(html).toContain('$2,500')
    expect(html).not.toContain('$2,520')
    expect(html).toContain('Whatever you put on those cards is counted there once: the bill you marked as paid with a card ($20 a month) is left out of Bills for that reason')
  })
  it('a card with no payment in the window: says the money is counted nowhere, not that the card holds it', () => {
    const noVisa = ledger().filter((i) => i.templateKey !== 'visa')
    const f = planFigures(buildHistory({ templates: marked, instances: withCards(noVisa, marked), today: TODAY, basis: '12m' }))
    expect(f.cardPayments).toBe(0)
    expect(f.onCards.unpaid).toEqual({ count: 1, value: 20, cards: ['SKYLINE VISA'] })
    const s = cardSentence(f)
    expect(s).toBe('The bill you marked as paid with SKYLINE VISA ($20 a month) is left out of Bills, but SKYLINE VISA has no payment in these months, so its money is not in Bills or in any card payment here.')
    expect(s).not.toMatch(/counted in their card|card payments hold/)
    // A typed amount on the card is not a payment in the window either.
    const typed = marked.map((t) => (t.key === 'visa' ? { ...t, amount: -700 } : t))
    const g = planFigures(buildHistory({ templates: typed, instances: withCards(noVisa, typed), today: TODAY, basis: '12m' }))
    expect(g.cardPayments).toBe(700)
    expect(g.onCards.unpaid.count).toBe(1)
    expect(cardSentence(g)).toContain('SKYLINE VISA has no payment in these months')
    expect(cardSentence(g)).not.toContain('is left out of Bills for that reason')
  })
  // Since Jun 2026: the 12m window is Jan to Nov, its flows Jan to Oct (10 months),
  // 5 of them (Jan to May) before the mark. So $10 of the $20 stays in Bills and
  // $10 is left out (worked by hand).
  it('a mark begun inside the window: half left out, half kept, and it says both', () => {
    const since = marked.map((t) => (t.key === 'tune' ? { ...t, paidWith: { card: 'visa', since: { year: 2026, month: 6 } } } : t))
    const f = planFigures(buildHistory({ templates: since, instances: withCards(ledger(), since), today: TODAY, basis: '12m' }))
    expect(f.bills).toBe(-2510)
    expect(cardSentence(f)).toBe('Bills include $700 a month of card payments. Whatever you put on those cards is counted there once: the bill you marked as paid with a card ($10 a month) is left out of Bills for that reason, and an envelope for the same spending would count it twice. $10 a month of bills you marked as paid with a card stays in Bills: in the months here before the mark began, their card\'s payments did not hold them.')
  })
  it('several marked on a paid card: one sentence for them', () => {
    const f = planFigures(buildHistory({ templates: marked, instances: withCards(ledger(), marked), today: TODAY, basis: '12m' }))
    expect(cardSentence({ ...f, onCards: { ...f.onCards, count: 2, value: 31 } })).toContain('the 2 bills you marked as paid with a card ($31 a month) are left out')
  })
})
