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
    expect(html).toContain('same recurring figures the Missions tab starts from')
    expect(html).toContain('$700 a month of card payments')
  })

  it('says why its savings figure and the Missions tab\'s Capacity are not one number', () => {
    localStorage.setItem('bt.planBasis', 'typical')
    const html = render(ledger(11))
    expect(html).toContain('Versus the Missions tab')
    expect(html).toContain('What you really spend (Missions tab)')
    expect(html).toContain('Capacity, by the Missions tab')
    expect(html).toContain('left after bills. The Missions tab works out what you can save by taking off what you really spent')
    expect(html).not.toMatch(/Projections/)
    expect(html).toContain('Left to save, by this plan')
  })

  it('names the month tab for what it is, and does not call scheduled rows actuals', () => {
    localStorage.setItem('bt.planBasis', 'month')
    const html = render(ledger(11))
    expect(html).toContain('December (scheduled)')
    expect(html).not.toContain('actuals')
    expect(html).toContain('paid or not')
    expect(html).not.toContain('Versus the Missions tab')
  })

  it('with too little history, falls back to a plain average and says so', () => {
    localStorage.setItem('bt.planBasis', 'typical')
    const html = render(ledger(3))
    expect(html).toContain('Not enough history yet for the Missions tab')
    expect(html).not.toContain('Versus the Missions tab')
  })
})

// ------------------------------------------- the savings contribution comes off first

describe('Spending Plan with a savings contribution', () => {
  const save = { key: 'save', name: 'SAVE', type: 'Transfer', category: 'Transfer', active: true, frequency: 'monthly', amount: -500 }
  const withSave = (marked) => {
    const t = [...templates, { ...save, savingsContribution: marked }]
    const rows = [...ledger(11), { id: 'dec-save', templateKey: 'save', year: 2026, month: 12, type: 'Transfer', category: 'Transfer', amount: -500, paid: false }]
    return { t, rows, keys: new Set(marked ? ['save'] : []) }
  }

  it('takes the marked contribution off before the envelopes share out the rest', () => {
    const { t, rows, keys } = withSave(true)
    for (const basis of ['typical', 'month']) {
      localStorage.setItem('bt.planBasis', basis)
      const html = render(rows, { templates: t, contributionKeys: keys }).replace(/<!-- -->/g, '')
      expect(html, basis).toContain('To savings')
      expect(html, basis).toContain('−$500')
      expect(html, basis).toContain('Left after')
      expect(html, basis).toContain('Extra to Savings / Goals')
    }
  })

  it('a contribution coming back out reads From savings, and no header label can wrap', () => {
    const { t, rows, keys } = withSave(true)
    const out = t.map((x) => (x.key === 'save' ? { ...x, amount: 500 } : x))
    const back = rows.map((r) => (r.id === 'dec-save' ? { ...r, amount: 500 } : r))
    for (const basis of ['typical', 'month']) {
      localStorage.setItem('bt.planBasis', basis)
      for (const [tt, rr, label, figure] of [[t, rows, 'To savings', '−$500'], [out, back, 'From savings', '+$500']]) {
        const html = render(rr, { templates: tt, contributionKeys: keys }).replace(/<!-- -->/g, '')
        expect(html, basis + label).toContain(figure)
        expect(html, basis + label).not.toContain('grid-cols-4')
        for (const l of [label, 'Income', 'Bills', 'Left after']) {
          expect(html, basis + l).toMatch(new RegExp('whitespace-nowrap[^"]*">' + l + '<'))
        }
      }
    }
  })

  it('Left after is what is left once the contribution has gone, or plus what came back', () => {
    // Typical month: 5,000 in, 2,500 of bills. 500 to savings leaves 2,000; 500 back leaves 3,000.
    const { t, rows, keys } = withSave(true)
    const out = t.map((x) => (x.key === 'save' ? { ...x, amount: 500 } : x))
    const leftAfter = (tt) => {
      localStorage.setItem('bt.planBasis', 'typical')
      const html = render(rows, { templates: tt, contributionKeys: keys }).replace(/<!-- -->/g, '')
      return html.match(/>([^<]*)<\/div><div[^>]*>Left after</)?.[1]
    }
    expect(leftAfter(t)).toBe(fmtSigned(2000))
    expect(leftAfter(out)).toBe(fmtSigned(3000))
  })

  it('with the transfer not marked, the plan is exactly as it was', () => {
    const { t, rows, keys } = withSave(false)
    for (const basis of ['typical', 'month']) {
      localStorage.setItem('bt.planBasis', basis)
      expect(render(rows, { templates: t, contributionKeys: keys }), basis)
        .toBe(render(ledger(11).concat(rows.slice(-1)), { templates: templates.concat({ ...save }), contributionKeys: new Set() }))
      const html = render(rows, { templates: t, contributionKeys: keys })
      expect(html).not.toContain('To savings')
      expect(html).toContain('Remainder')
    }
  })
})

// ---------------------------------------------------------- on a real ledger

describe.skipIf(!hasLive)('Spending Plan on the live ledger', () => {
  it('shows the remainder the Missions tab starts from, on whatever ledger it is given', () => {
    configureCategories({ config: live('settings.json').categories, properties: live('properties.json') })
    const t = live('templates.json'), i = live('instances.json')
    localStorage.setItem('bt.planBasis', 'typical')
    localStorage.setItem('bt.projBasis', '12m')
    const html = render(i, { templates: t, plan: live('settings.json').plan, prefs: live('settings.json').prefs })
    const f = planFigures(buildHistory({ templates: t, instances: i, today: TODAY, basis: '12m', anchor: live('settings.json').prefs?.regimeAnchor || null }))
    if (f) {
      expect(html).toContain('Versus the Missions tab')
      expect(html).toContain(fmtSigned(f.remainder))
    } else {
      expect(html).toContain('Not enough history yet for the Missions tab')
    }
    configureCategories({})
  })
})
