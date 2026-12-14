// The Month screen holds the Checking card, folded, right under the summary card, for the month it is on.
// Made-up household.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToString } from 'react-dom/server'

const ctx = { current: null }
const TODAY = { y: 2026, m: 12, day: 4 }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => TODAY }))

const { Month } = await import('./Month.jsx')

const store = new Map()
beforeAll(() => {
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  globalThis.document = { body: { style: {} }, activeElement: null }
})

const tpl = (key, name, type, extra = {}) =>
  ({ key, name, type, category: type === 'Income' ? 'Income' : type === 'Balance' ? 'Balance' : 'Bill', active: true, frequency: 'monthly', amount: 0, ...extra })
const row = (t, y, m, amount, extra = {}) => ({ id: `${t.key}_${y}-${m}`, templateKey: t.key, year: y, month: m, name: t.name,
  category: t.category, type: t.type, amount, paid: false, dueDay: t.dueDay ?? 1, autopay: false, ...extra })
const pay = tpl('pay', 'MILL PAY', 'Income', { dueDay: 2 })
const power = tpl('power', 'POWER', 'Expense', { dueDay: 20 })
const chk = tpl('chk', 'CEDAR CHECKING BALANCE', 'Balance', { accountKind: 'checking' })
const templates = [pay, power, chk]
const instances = [
  row(pay, 2026, 11, 3000, { paid: true }), row(power, 2026, 11, -900, { paid: true }), row(chk, 2026, 11, 3500, { dueDay: null }),
  row(pay, 2026, 12, 3000, { paid: true }), row(power, 2026, 12, -1000), row(chk, 2026, 12, 4000, { dueDay: null }),
]
const draw = (y, m) => {
  ctx.current = {
    templates, instances,
    setPaid: () => {}, updateInstance: () => {}, deleteInstance: () => {}, addAdhoc: () => {}, addOneOff: () => {},
    saveBalances: () => {}, needsReview: [], missions: [], undoAction: null, retireUndo: () => {},
    templateFor: (k) => templates.find((t) => t.key === k), effectiveAmount: (t) => t.amount, contributionKeys: new Set(),
  }
  return renderToString(<Month ym={{ y, m }} setYm={() => {}} onEditTemplate={() => {}} onNeedsReview={() => {}} />).replace(/<!-- -->/g, '')
}
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('the Checking card on the Month screen (ISC-62, ISC-64)', () => {
  it('sits folded between the summary card and the list, with the two ends of this month\'s line', () => {
    const h = draw(2026, 12)
    const row = h.indexOf('data-checking-row')
    expect(row).toBeGreaterThan(h.indexOf('After bills'))
    expect(row).toBeLessThan(h.indexOf('POWER'))
    expect(h.match(/data-checking-row/g)).toHaveLength(1)
    expect(text(h)).toContain('Checking · December 2026 $4,000 on the 1st → $6,000 month end, bills only')
    expect(h).toMatch(/<button[^>]*aria-expanded="false"[^>]*data-checking-row/)
    expect(h).not.toContain('data-checking-body')
    expect(h).not.toContain('data-checking-chart')
  })
  it('is for the month on show, and reading it stores nothing new', () => {
    expect(text(draw(2026, 11))).toContain('Checking · November 2026 $3,500 on the 1st → $5,600 month end, bills only')
    expect(text(draw(2027, 1))).toContain('Checking · January 2027 Not begun yet')
    expect([...store.keys()].filter((k) => k !== 'bt.monthView')).toEqual([])
  })
})
