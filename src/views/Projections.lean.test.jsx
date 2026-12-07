// The leanest-spending figure in Projections' Assumptions: a figure stored with a
// minus opens with its minus, keeps it when the stored figure changes while the
// panel is open, and "Use this" pressed on it untouched stores what was stored.
// The projection is the real one, worked out from a small made-up ledger.
import { describe, it, expect, vi } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
vi.mock('../lib/DataContext', () => ({ useData: () => ({}) }))
const { mount, textOf } = await import('../testing/mountForm.js')
const { Assumptions } = await import('./Projections.jsx')
const { AmountEditor } = await import('../components/ui')
const { buildHistory, applyMissions, midx } = await import('../lib/projections.js')

const today = { y: 2026, m: 12, day: 6 }
const templates = [
  { key: 'cedar', name: 'Cedar Checking', type: 'Balance', active: true, category: 'Bank', frequency: 'monthly', amount: 0 },
  { key: 'larkspur', name: 'Larkspur Savings', type: 'Balance', accountKind: 'savings', active: true, category: 'Bank', frequency: 'monthly', amount: 0 },
  { key: 'power', name: 'Harbor Power', type: 'Bill', active: true, category: 'Bill', frequency: 'monthly', amount: -120 },
  { key: 'pay', name: 'Orchard Pay', type: 'Income', active: true, category: 'Income', frequency: 'monthly', amount: 3000 },
]
const instances = []
for (let i = midx(2025, 9), n = 0; i < midx(2026, 12); i++) {
  const y = Math.floor(i / 12), m = (i % 12) + 1, k = i - midx(2025, 9)
  instances.push(
    { id: `cedar_${n++}`, templateKey: 'cedar', year: y, month: m, type: 'Balance', amount: 2000 + 10 * k, paid: true },
    { id: `larkspur_${n++}`, templateKey: 'larkspur', year: y, month: m, type: 'Balance', amount: 5000 + 200 * k, paid: true },
    { id: `power_${n++}`, templateKey: 'power', year: y, month: m, type: 'Bill', amount: -120, paid: true },
    { id: `pay_${n++}`, templateKey: 'pay', year: y, month: m, type: 'Income', amount: 3000, paid: true },
  )
}
const projection = (minBurnOverride) => {
  const h = buildHistory({ templates, instances, today, minBurnOverride })
  expect(h.ok).toBe(true)
  return applyMissions(h, { missions: [], today })
}
const opened = (minBurnOverride) => {
  const savePrefs = vi.fn()
  const m = mount(Assumptions, { p: projection(minBurnOverride), prefs: { minBurnOverride }, savePrefs })
  m.find((e) => e.type === 'button' && textOf(e).includes('Assumptions')).props.onClick()
  return { m, savePrefs, lean: () => m.find((e) => e.type === AmountEditor).props.value }
}

describe('the leanest-spending figure, stored by hand', () => {
  it('stored with a minus, the field opens with the minus, to the cent', () => {
    expect(opened(-12.35).lean()).toBe('-12.35')
    expect(opened(-400).lean()).toBe('-400')
  })
  it('"Use this" pressed on it untouched stores the figure that was stored', () => {
    const { m, savePrefs } = opened(-12.35)
    m.button('Use this').props.onClick()
    expect(savePrefs.mock.calls).toEqual([[{ minBurnOverride: -12.35 }]])
  })
  it('when the stored figure changes while the panel is open, the field shows it with its minus', () => {
    const { m, lean } = opened(-12.35)
    m.rerender({ p: projection(-40.1), prefs: { minBurnOverride: -40.1 }, savePrefs: vi.fn() })
    expect(lean()).toBe('-40.10')
  })
  it('a figure without a minus opens without one; none stored opens blank', () => {
    expect(opened(250).lean()).toBe('250')
    expect(opened(null).lean()).toBe('')
  })
})
