// The Spending Plan against a synthetic household. What it must not do is quietly
// disagree with Projections about what is left after bills (S46).
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToString } from 'react-dom/server'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const liveDir = resolve(here, '../../live')
const hasLive = existsSync(resolve(liveDir, 'instances.json'))
const live = (f) => JSON.parse(readFileSync(resolve(liveDir, f), 'utf8'))

const ctx = { current: null }
const { TODAY } = vi.hoisted(() => ({ TODAY: { y: 2026, m: 12, day: 3 } }))
vi.mock('../lib/DataContext', () => ({
  useData: () => ctx.current,
  DEFAULT_ENVELOPES: [
    { id: 'food', name: 'Food', pct: 40 },
    { id: 'fun', name: 'Fun', pct: 20 },
  ],
}))
vi.mock('../lib/useToday', () => ({ useToday: () => TODAY }))

const { Plan } = await import('./Plan.jsx')
const { buildHistory, planFigures } = await import('../lib/projections.js')
const { configureCategories } = await import('../lib/status.js')
const { fmtSigned } = await import('../lib/money.js')

beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  }
})

const templates = [
  { key: 'pay', name: 'PAY', type: 'Income', category: 'Income', active: true, frequency: 'monthly', amount: 0 },
  { key: 'refund', name: 'REFUND', type: 'Income', category: 'Income', active: true, frequency: 'monthly', amount: 0, episodic: true },
  { key: 'rent', name: 'RENT', type: 'Expense', category: 'Bill', active: true, frequency: 'monthly', amount: 0 },
  { key: 'visa', name: 'VISA', type: 'Expense', category: 'Credit Card', active: true, frequency: 'monthly', amount: 0 },
  { key: 'chk', name: 'MAIN CHECKING BALANCE', type: 'Balance', category: 'Balance', active: true, frequency: 'monthly', amount: 0 },
]
const ledger = (months) => {
  const rows = []
  let id = 0
  const add = (key, y, m, type, amount) => rows.push({ id: `r${id++}`, templateKey: key, year: y, month: m, type, category: templates.find((t) => t.key === key).category, amount, paid: true })
  for (let m = 12 - months; m <= 11; m++) {
    add('pay', 2026, m, 'Income', 5000); add('rent', 2026, m, 'Expense', -1800); add('visa', 2026, m, 'Expense', -700)
    add('chk', 2026, m, 'Balance', 2000)
    if (m === 4) add('refund', 2026, m, 'Income', 11000)
  }
  return rows
}
const render = (instances, over = {}) => {
  ctx.current = { templates, instances, plan: null, savePlan: () => {}, prefs: {}, ...over }
  return renderToString(<Plan />)
}

describe('Spending Plan', () => {
  it('starts the typical month from the recurring figures: no one-offs, card payments named', () => {
    localStorage.setItem('bt.planBasis', 'typical')
    const html = render(ledger(11))
    // 5,000 a month in, 2,500 out. The old average read the 11,000 refund as income.
    expect(html).toContain('$5,000')
    expect(html).toContain('$2,500')
    expect(html).not.toContain('$6,000')
    expect(html).toContain('same recurring figures Projections starts from')
    expect(html).toContain('$700 a month of card payments')
  })

  it('says why its savings figure and Projections\' Capacity are not one number', () => {
    localStorage.setItem('bt.planBasis', 'typical')
    const html = render(ledger(11))
    expect(html).toContain('Versus Projections')
    expect(html).toContain('What you really spend (Projections)')
    expect(html).toContain('Capacity, by Projections')
    expect(html).toContain('Left to save, by this plan')
  })

  it('names the month tab for what it is, and does not call scheduled rows actuals', () => {
    localStorage.setItem('bt.planBasis', 'month')
    const html = render(ledger(11))
    expect(html).toContain('December (scheduled)')
    expect(html).not.toContain('actuals')
    expect(html).toContain('paid or not')
    expect(html).not.toContain('Versus Projections')
  })

  it('with too little history, falls back to a plain average and says so', () => {
    localStorage.setItem('bt.planBasis', 'typical')
    const html = render(ledger(3))
    expect(html).toContain('Not enough history for Projections')
    expect(html).not.toContain('Versus Projections')
  })
})

// ---------------------------------------------------------- on a real ledger

describe.skipIf(!hasLive)('Spending Plan on the live ledger', () => {
  it('shows the remainder Projections starts from, on whatever ledger it is given', () => {
    configureCategories({ config: live('settings.json').categories, properties: live('properties.json') })
    const t = live('templates.json'), i = live('instances.json')
    localStorage.setItem('bt.planBasis', 'typical')
    localStorage.setItem('bt.projBasis', '12m')
    const html = render(i, { templates: t, plan: live('settings.json').plan, prefs: live('settings.json').prefs })
    const f = planFigures(buildHistory({ templates: t, instances: i, today: TODAY, basis: '12m', anchor: live('settings.json').prefs?.regimeAnchor || null }))
    if (f) {
      expect(html).toContain('Versus Projections')
      expect(html).toContain(fmtSigned(f.remainder))
    } else {
      expect(html).toContain('Not enough history for Projections')
    }
    configureCategories({})
  })
})
