// The Yearly Matrix with a refund added from the Month + button (no bill) and a
// credit against a bill, both unticked in a past month: each reads as money
// back. Today is pinned to 4 Dec 2026 so "past" never depends on when the
// tests run.
import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'

const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/dates', async (orig) => ({ ...(await orig()), todayParts: () => ({ y: 2026, m: 12, day: 4 }) }))
const { Matrix } = await import('./Matrix.jsx')

const base = { year: 2026, seq: 99, category: 'Bill', type: 'Expense', dueLabel: '', autopay: false, userOverride: true, notes: '' }
const refund = { ...base, id: 'oneoff_2026-05_x1', templateKey: null, adhoc: true, isCredit: true, month: 5, dueDay: 9, name: 'Returned boots', amount: 40, paid: false }
const credit = { ...base, id: 'ins_2026-05_x2', templateKey: 'ins', adhoc: true, isCredit: true, month: 5, dueDay: 9, name: 'Insurance', amount: 80, paid: false }
const cell = (html, name) => {
  const row = html.split('<tr ').find((r) => r.includes(`>${name}<`))
  return row.match(/<button[^>]*class="([^"]*)"[^>]*>([^<]*(?:<!-- -->[^<]*)*)<\/button>/).slice(1).map((s) => s.replace(/<!-- -->/g, ''))
}

describe('a refund on the Yearly Matrix', () => {
  ctx.current = { instances: [refund, credit], setPaid: () => {} }
  const html = renderToString(<Matrix />)
  it('not received, in a past month: money back with its sign, never a late bill', () => {
    const [cls, text] = cell(html, 'Returned boots')
    expect(text).toBe('·+40')
    expect(cls).not.toMatch(/red|font-bold/)
    expect(cls).toContain('text-slate-500')
  })
  it('received: green, with its sign', () => {
    ctx.current = { instances: [{ ...refund, paid: true }], setPaid: () => {} }
    const [cls, text] = cell(renderToString(<Matrix />), 'Returned boots')
    expect([text, cls.includes('text-emerald-400')]).toEqual(['✓+40', true])
  })
  it('a credit against a bill is money back too: with its sign, never a late bill', () => {
    const [cls, text] = cell(html, 'Insurance')
    expect(text).toBe('·+80')
    expect(cls).not.toMatch(/red|font-bold/)
    expect(cls).toContain('text-slate-500')
  })
})
