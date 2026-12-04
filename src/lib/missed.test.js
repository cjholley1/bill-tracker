import { describe, it, expect } from 'vitest'
import { missedGroups, unpaidCount } from './missed'

const row = (id, year, month, amount, f = {}) => ({ id, year, month, amount, type: 'Expense', paid: false, ...f })

describe('the missed-bills sheet', () => {
  const rows = [
    row('card-nov', 2026, 11, -193.51),
    row('propane-oct', 2026, 10, -83.72),
    row('loan-oct', 2026, 10, -412, { autopay: true }),
    row('other', 2026, 12, -50),
  ]
  const ids = ['card-nov', 'propane-oct', 'loan-oct']

  it('groups the rows it was opened with by month, newest first, with what is still due', () => {
    const g = missedGroups(ids, rows)
    expect(g.map((x) => [x.y, x.m, x.rows.map((i) => i.id), x.due])).toEqual([
      [2026, 11, ['card-nov'], 193.51],
      [2026, 10, ['propane-oct', 'loan-oct'], 495.72],
    ])
    expect(unpaidCount(g)).toBe(3)
  })
  it('keeps a row ticked since it opened, so the tick can be undone there', () => {
    const ticked = rows.map((i) => (i.id === 'propane-oct' ? { ...i, paid: true } : i))
    const g = missedGroups(ids, ticked)
    expect(g[1].rows.map((i) => [i.id, i.paid])).toEqual([['propane-oct', true], ['loan-oct', false]])
    expect(g[1].due).toBe(412)
    expect(unpaidCount(g)).toBe(2)
  })
  it('a month whose rows are all ticked is still listed, with nothing due', () => {
    const g = missedGroups(['card-nov'], [{ ...rows[0], paid: true }])
    expect(g).toHaveLength(1)
    expect(g[0].due).toBe(0)
    expect(unpaidCount(g)).toBe(0)
  })
  it('drops a row deleted since it opened, and lists nothing when closed', () => {
    expect(missedGroups(ids, rows.filter((i) => i.id !== 'card-nov')).map((x) => x.m)).toEqual([10])
    expect(missedGroups(null, rows)).toEqual([])
  })
})
