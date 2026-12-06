// The Balances sheet names where an unrecorded figure came from: the month it
// was carried from, or, for a brand-new account with nothing to carry, that it
// is not recorded yet. Made-up household.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToString } from 'react-dom/server'

const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { BalancesSheet } = await import('./Balances.jsx')
const { carriedFrom, accountsOf } = await import('../lib/balances.js')

beforeAll(() => {
  globalThis.document = { body: { style: {} }, activeElement: null }
})

const bal = (key, y, m, amount, extra = {}) => ({ id: `${key}_${y}-${String(m).padStart(2, '0')}`, templateKey: key, year: y, month: m,
  name: `${key.toUpperCase()} BALANCE`, type: 'Balance', category: 'Balance', amount, estimated: false, ...extra })

describe('carriedFrom', () => {
  it('names the month before when that month holds a row of the same account', () => {
    expect(carriedFrom(bal('cedar', 2026, 12, 0), [bal('cedar', 2026, 11, 900)])).toEqual({ y: 2026, m: 11 })
  })
  it('across a new year', () => {
    expect(carriedFrom(bal('cedar', 2027, 1, 0), [bal('cedar', 2026, 12, 900)])).toEqual({ y: 2026, m: 12 })
  })
  it('null with nothing last month: a brand-new account, another account, a gap, a later month', () => {
    const row = bal('cedar', 2026, 12, 0)
    expect(carriedFrom(row, [])).toBeNull()
    expect(carriedFrom(row, [bal('pine', 2026, 11, 900)])).toBeNull()
    expect(carriedFrom(row, [bal('cedar', 2026, 10, 900)])).toBeNull()
    expect(carriedFrom(row, [bal('cedar', 2025, 11, 900)])).toBeNull()
    expect(carriedFrom(row, [bal('cedar', 2027, 1, 900)])).toBeNull()
  })
})

describe('the Balances sheet', () => {
  const draw = (instances) => {
    ctx.current = { templates: [], instances, saveBalances: () => {} }
    const month = instances.filter((i) => i.year === 2026 && i.month === 12)
    return renderToString(<BalancesSheet open onClose={() => {}} accounts={accountsOf(month)} y={2026} m={12} note={null} />)
      .replace(/<!-- -->/g, '')
  }
  it('a brand-new account says "not recorded yet", a carried one names its month, a typed one is recorded', () => {
    const html = draw([
      bal('fresh', 2026, 12, 0, { estimated: true }),
      bal('cedar', 2026, 11, 900), bal('cedar', 2026, 12, 900, { estimated: true }),
      bal('pine', 2026, 11, 50), bal('pine', 2026, 12, 75),
    ])
    expect(html).toContain('* not recorded yet')
    expect(html).toContain('* carried from November, not recorded')
    expect(html).toContain('✓ recorded')
    expect(html.match(/not recorded yet/g)).toHaveLength(1)
    expect(html.match(/carried from/g)).toHaveLength(1)
  })
})
