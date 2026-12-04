// The yearly Matrix and the subscription audit, rendered with one-off rows that
// belong to no bill (added from the Month + button). Each no-bill row is a line
// of its own in the Matrix; the audit, which works per bill, never shows them.
import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { todayParts } from '../lib/dates'

const ctx = { current: null }
const { TODAY } = vi.hoisted(() => ({ TODAY: { y: 2026, m: 12, day: 4 } }))
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => TODAY }))

const { Matrix } = await import('./Matrix.jsx')
const { Subscriptions } = await import('./Subscriptions.jsx')

// The Matrix opens on this calendar year, so the rows sit in it.
const y = todayParts().y
const noBill = (id, m, name, amount, f = {}) => ({
  id, templateKey: null, year: y, month: m, seq: 99, name, category: 'Subscription', type: 'Expense',
  dueDay: 9, dueLabel: '', amount, autopay: false, paid: false, userOverride: true, adhoc: true, isCredit: false, notes: '', ...f,
})
const rows = [
  noBill(`oneoff_${y}-03_x1`, 3, 'Furnace repair', -240),
  noBill(`oneoff_${y}-03_x2`, 3, 'Concert tickets', -120),
  noBill(`oneoff_${y}-05_x3`, 5, 'Returned boots', 40, { isCredit: true }),
]
const stream = { key: 'tunewave', name: 'Tunewave Music', category: 'Subscription', type: 'Expense', active: true, frequency: 'monthly', amount: 10.99 }
const streamRow = { id: `tunewave_${y}-03`, templateKey: 'tunewave', year: y, month: 3, name: 'Tunewave Music', category: 'Subscription', type: 'Expense', amount: -10.99, dueDay: 14, paid: true }

describe('one-off rows with no bill', () => {
  it('the Matrix gives each its own line, under its own name, and renders without a key clash', () => {
    ctx.current = { instances: [...rows, streamRow], setPaid: () => {} }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const html = renderToString(<Matrix />)
    for (const n of ['Furnace repair', 'Concert tickets', 'Returned boots', 'Tunewave Music']) expect(html).toContain(n)
    expect(html.match(/<tr /g).length).toBe(1 + 4)   // header + one line each
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })
  it('the subscription audit lists bills only: a one-off in the Subscription group is not one', () => {
    ctx.current = { templates: [stream], instances: [...rows, streamRow], setDormant: () => {} }
    const html = renderToString(<Subscriptions />)
    expect(html).toContain('Tunewave Music')
    expect(html).not.toContain('Concert tickets')
    expect(html).not.toContain('Furnace repair')
  })
})
