// What a brand-new savings account's first row, now marked estimated at $0
// (lib/materialize startingFigure), changes in Projections, pinned so the
// difference is exactly what the release notes say and nothing more.
// Made-up household.
import { describe, it, expect } from 'vitest'
import { buildHistory, savedFrom, accountKinds } from './projections'

const today = { y: 2026, m: 12, day: 2 }
let n = 0
const inst = (key, y, m, type, amount, extra = {}) => ({ id: `${key}_${y}-${m}_${n++}`, templateKey: key, year: y, month: m, type, amount, paid: true, ...extra })
const tpl = (key, type, extra = {}) => ({ key, name: key.toUpperCase(), type, active: true, category: 'Bill', frequency: 'monthly', amount: 0, ...extra })
const months = Array.from({ length: 11 }, (_, k) => ({ y: 2026, m: k + 1 }))

const templates = [tpl('pay', 'Income'), tpl('bill', 'Expense'),
  tpl('chk', 'Balance', { name: 'MAIN CHECKING BALANCE' }),
  tpl('sav', 'Balance', { name: 'RAINY DAY SAVINGS', accountKind: 'savings' }),
  tpl('new-sav', 'Balance', { name: 'SECOND SAVINGS', accountKind: 'savings' })]
const ledger = (newRowEstimated) => [
  ...months.flatMap(({ y, m }) => [inst('pay', y, m, 'Income', 4000), inst('bill', y, m, 'Expense', -1500),
    inst('chk', y, m, 'Balance', 3000), inst('sav', y, m, 'Balance', 1000 * m)]),
  inst('sav', 2026, 12, 'Balance', 12000),
  // The new account, opened this month: its first row, at $0.
  inst('new-sav', 2026, 12, 'Balance', 0, { estimated: newRowEstimated }),
]

describe('a brand-new savings account in Projections', () => {
  const before = buildHistory({ templates, instances: ledger(false), today })
  const after = buildHistory({ templates, instances: ledger(true), today })

  it('the savings figure and its month are unchanged: a $0 row adds nothing', () => {
    expect(after.savings).toBe(12000)
    expect(after.savings).toBe(before.savings)
    expect(after.savingsAt).toEqual(before.savingsAt)
  })

  it('that month now reads as estimated until the new balance is typed', () => {
    expect(before.savingsEstimated).toBe(false)
    expect(after.savingsEstimated).toBe(true)
  })

  it('Saved, the rates and the burn are unchanged', () => {
    const k = accountKinds(templates)
    expect(savedFrom(ledger(true), k, today)).toEqual(savedFrom(ledger(false), k, today))
    expect(after.rates).toEqual(before.rates)
    expect(after.burn).toEqual(before.burn)
    expect(after.baselines).toEqual(before.baselines)
  })

  it('alone, with no other savings balance, there is still no savings figure, as before', () => {
    const only = [...ledger(true).filter((i) => i.templateKey !== 'sav')]
    const h = buildHistory({ templates, instances: only, today })
    expect(h.savings).toBeNull()
    expect(h.savingsEstimated).toBe(false)
    expect(h.hasSavingsAccount).toBe(true)
  })

  it('once that month is in the window, the burn counts one more estimated balance and nothing else moves', () => {
    const later = { y: 2027, m: 2, day: 2 }
    const grow = (est) => [...ledger(est),
      inst('pay', 2026, 12, 'Income', 4000), inst('bill', 2026, 12, 'Expense', -1500), inst('chk', 2026, 12, 'Balance', 3000),
      inst('pay', 2027, 1, 'Income', 4000), inst('bill', 2027, 1, 'Expense', -1500), inst('chk', 2027, 1, 'Balance', 3000),
      inst('sav', 2027, 1, 'Balance', 13000), inst('new-sav', 2027, 1, 'Balance', 0, { estimated: true })]
    const b = buildHistory({ templates, instances: grow(false), today: later })
    const a = buildHistory({ templates, instances: grow(true), today: later })
    expect(a.burn.estimatedBalances).toBe(b.burn.estimatedBalances + 1)
    expect({ ...a.burn, estimatedBalances: 0 }).toEqual({ ...b.burn, estimatedBalances: 0 })
    expect(a.rates).toEqual(b.rates)
  })
})
