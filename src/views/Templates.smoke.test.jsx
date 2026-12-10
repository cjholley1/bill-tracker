// The bill sheet and the month's row sheet for a transfer, as first drawn: the
// direction is said in words and the figure is a size. Which figure a save
// stores is lib/savings' storedTransfer (savings.test.js).
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToString } from 'react-dom/server'

const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 4 }) }))

const { Templates } = await import('./Templates.jsx')
const { EditInstanceSheet } = await import('../components/EditInstanceSheet.jsx')

beforeAll(() => {
  globalThis.document = { body: { style: {} }, activeElement: null }
})

const tpl = (key, name, type, extra = {}) =>
  ({ key, name, type, category: type === 'Transfer' ? 'Transfer' : 'Bill', active: true, frequency: 'monthly', amount: 0, ...extra })
const templates = [
  tpl('save', 'MONTHLY SAVE', 'Transfer', { amount: -500, dueDay: 2, savingsContribution: true }),
  tpl('back', 'OLD LINE', 'Transfer', { amount: 430, dueDay: 3 }),
  tpl('power', 'POWER', 'Expense', { amount: -90, dueDay: 9 }),
]
const data = { templates, saveTemplate: () => {}, addTemplate: () => {}, setDormant: () => {},
  updateInstance: () => {}, deleteInstance: () => {}, addAdhoc: () => {},
  templateFor: (k) => templates.find((t) => t.key === k), contributionKeys: new Set(['save']) }
const sheet = (key) => { ctx.current = data; return renderToString(<Templates editKey={key} />).replace(/<!-- -->/g, '') }
const checked = (html) => html.match(/role="radio" aria-checked="true"[^>]*>([^<]+)</)?.[1]

describe('the bill sheet names the Missions tab', () => {
  const more = [
    tpl('sv', 'RAINY DAY SAVINGS', 'Balance', { accountKind: 'savings' }),
    tpl('ins', 'CAR INSURANCE', 'Expense', { amount: -300, dueDay: 5, frequency: 'quarterly' }),
  ]
  const own = (key) => {
    const all = [...templates, ...more]
    ctx.current = { ...data, templates: all, templateFor: (k) => all.find((t) => t.key === k) }
    return renderToString(<Templates editKey={key} />).replace(/<!-- -->/g, '')
  }
  it('on a balance: missions are tracked against the savings accounts only', () => {
    const h = own('sv')
    expect(h).toContain('Missions are tracked against the savings accounts only.')
    expect(h).not.toMatch(/Projections/)
  })
  it('on a bill paid less often than monthly: the Missions tab works out the monthly figure', () => {
    const h = own('ins')
    expect(h).toContain('Enter one payment, not a monthly figure. The Missions tab works out the monthly figure from the schedule.')
    expect(h).not.toMatch(/Projections/)
  })
})

describe('the bill sheet for a transfer', () => {
  it('asks which way in words and shows the size, never a minus', () => {
    const h = sheet('save')
    expect(h).toContain('role="radiogroup"')
    expect(checked(h)).toBe('→ To savings')
    expect(h).toContain('value="500"')
    expect(h).not.toContain('value="-500"')
    expect(checked(sheet('back'))).toBe('← Back from savings')
  })

  it('offers the contribution toggle on a transfer only, with a short note under it', () => {
    const h = sheet('save')
    expect(h).toContain('My savings contribution')
    expect(h).toContain('Turn this on for the transfer that is your regular saving.')
    expect(h).toContain('like a bill, and its usual amount is what the Missions tab shows as “Set to save”.')
    expect(h).not.toMatch(/commit/i)
    expect(h).not.toMatch(/Projections/)
    // Both notes under it balance their lines, so a phone never leaves one word alone.
    expect(h).toMatch(/text-pretty[^"]*">Turn this on for the transfer/)
    expect(h).toMatch(/text-pretty[^"]*">Not used: your savings contribution is counted from its usual amount\./)
    const p = sheet('power')
    expect(p).not.toContain('My savings contribution')
    expect(p).not.toContain('role="radiogroup"')
  })

  it('marks the contribution in the list and nothing else', () => {
    ctx.current = data
    const h = renderToString(<Templates />)
    expect(h.match(/>SAVINGS</g)).toHaveLength(1)
  })
})

describe("the current value note on a transfer", () => {
  // Projections uses a marked contribution's current value as the contribution when it
  // has no usual amount (committedFrom), as money going to savings whatever its sign.
  const drawWith = (extra) => {
    const t = tpl("bare", "BARE SAVE", "Transfer", { dueDay: 2, currentOverride: 250, ...extra })
    ctx.current = { ...data, templates: [...templates, t], templateFor: (k) => [...templates, t].find((x) => x.key === k) }
    return renderToString(<Templates editKey="bare" />).replace(/<!-- -->/g, "")
  }
  const OVERRIDES = "Overrides what the Missions tab infers from history"

  it("says a marked contribution with no usual amount uses it as the contribution", () => {
    const h = drawWith({ savingsContribution: true })
    expect(h).toContain("With no usual amount, this is used as your savings contribution. It always counts as money going to savings.")
    expect(h).not.toContain(OVERRIDES)
  })

  it("says it is not used once there is a usual amount, or when the transfer is not marked", () => {
    expect(drawWith({ savingsContribution: true, amount: -300 })).toContain("Not used: your savings contribution is counted from its usual amount.")
    const unmarked = drawWith({})
    expect(unmarked).toContain("Not used: only the transfer marked as your savings contribution counts toward “Set to save” on the Missions tab.")
    expect(unmarked).not.toMatch(/commit/i)
    expect(unmarked).not.toContain("With no usual amount")
  })

  it("keeps the override wording on a bill", () => {
    expect(sheet("power")).toContain(OVERRIDES)
  })
})

describe("a month's row sheet", () => {
  const row = (t, amount, extra = {}) => ({ id: `${t.key}_2026-12`, templateKey: t.key, year: 2026, month: 12, name: t.name,
    category: t.category, type: t.type, amount, paid: false, dueDay: t.dueDay, ...extra })
  const draw = (inst) => { ctx.current = data; return renderToString(<EditInstanceSheet inst={inst} onClose={() => {}} />) }

  it('asks which way for a transfer row, and not for a bill or a credit', () => {
    expect(draw(row(templates[0], -500))).toContain('role="radiogroup"')
    expect(draw(row(templates[2], -90))).not.toContain('role="radiogroup"')
    expect(draw(row(templates[0], 75, { isCredit: true }))).not.toContain('role="radiogroup"')
  })

  it('offers a one-off transfer on a transfer, and an extra charge or credit on a bill', () => {
    const transfer = draw(row(templates[0], -500))
    expect(transfer).toContain('Add a one-off transfer this month')
    expect(transfer).not.toContain('extra charge')
    expect(draw(row(templates[2], -90))).toContain('Add an extra charge or credit for this bill')
  })
})
