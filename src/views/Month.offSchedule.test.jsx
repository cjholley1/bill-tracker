// The Month screen with rows off their bill's schedule (lib/offSchedule): the
// set-aside ones are listed on their own, in words, and counted nowhere on the
// screen; a typed one is in the list as before and says it is off schedule.
// Made-up household.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToString } from 'react-dom/server'

const ctx = { current: null }
const TODAY = { y: 2026, m: 12, day: 4 }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => TODAY }))

const { Month } = await import('./Month.jsx')
const { withSchedule } = await import('../lib/offSchedule.js')

beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  globalThis.document = { body: { style: {} }, activeElement: null }
})

const ins = { key: 'ins', name: 'Meadow Home Insurance', category: 'Bill', type: 'Expense', active: true, amount: -624,
  frequency: 'semiannual', nextDue: { year: 2027, month: 4 }, dueDay: 1 }
const water = { key: 'water', name: 'Brookside Water', category: 'Bill', type: 'Expense', active: true, amount: -92,
  frequency: 'quarterly', nextDue: { year: 2027, month: 2 }, dueDay: 2 }
const power = { key: 'power', name: 'Granite Power', category: 'Bill', type: 'Expense', active: true, amount: -140, frequency: 'monthly', dueDay: 20 }
const pay = { key: 'pay', name: 'Payroll', category: 'Income', type: 'Income', active: true, amount: 3000, frequency: 'monthly', dueDay: 1 }
const row = (t, y, m, extra = {}) => ({ id: `${t.key}_${y}-${String(m).padStart(2, '0')}`, templateKey: t.key, year: y, month: m, seq: 1,
  name: t.name, category: t.category, type: t.type, amount: t.amount, paid: false, userOverride: false, dueDay: t.dueDay, autopay: false, notes: '', ...extra })
const templates = [ins, water, power, pay]
const draw = (stored, ym = { y: 2026, m: 12 }) => {
  const { rows, aside } = withSchedule(stored, templates)
  ctx.current = {
    templates, instances: rows, offSchedule: aside,
    setPaid: () => {}, updateInstance: () => {}, deleteInstance: () => {}, addAdhoc: () => {}, addOneOff: () => {},
    saveBalances: () => {}, needsReview: [], missions: [], undoAction: null, retireUndo: () => {},
    templateFor: (k) => templates.find((t) => t.key === k), effectiveAmount: (t) => t.amount, contributionKeys: new Set(),
  }
  return renderToString(<Month ym={ym} setYm={() => {}} onEditTemplate={() => {}} onNeedsReview={() => {}} />).replace(/<!-- -->/g, '')
}
const plain = [row(pay, 2026, 12, { paid: true }), row(power, 2026, 12)]
const strip = (html) => html.replace(/<section class="mt-5" aria-label="Not on the bill&#x27;s schedule">.*?<\/section>/s, '')

describe('this month with an untouched row off schedule', () => {
  let html
  beforeAll(() => { html = draw([...plain, row(ins, 2026, 12)]) })
  it('lists it on its own, in words, marked not counted', () => {
    expect(html).toContain('Not on the bill&#x27;s schedule (1)')
    expect(html).toContain('This bill is not due this month, so this entry is not counted: not due, late or missed, and not in Out or Left to pay. Open one to remove it, or to mark it paid if you did pay it.')
    expect(html).toContain('Not on this bill&#x27;s schedule · next due Apr 2027')
    expect(html).toContain('NOT COUNTED')
  })
  it('the rest of the screen is the screen without that row, but for its bill not named again under Not due this month', async () => {
    expect(strip(html)).not.toBe(html)
    expect(draw(plain)).toContain('Not due this month (2)')
    expect(strip(html)).toBe(draw(plain).replace('Not due this month (2)', 'Not due this month (1)'))
  })
  it('no overdue chip for it, and a past one makes no missed banner: the screen is the screen without it', () => {
    expect(html).not.toContain('OVERDUE')
    expect(draw([...plain, row(ins, 2026, 11)], { y: 2026, m: 12 })).toBe(draw(plain))
  })
})

describe('two rows off schedule, in a later month and a past one', () => {
  it('later: both listed by name, Remove offered in the words', () => {
    const html = draw([row(ins, 2027, 1), row(water, 2027, 1)], { y: 2027, m: 1 })
    expect(html).toContain('Not on the bill&#x27;s schedule (2)')
    expect(html).toContain('These bills are not due this month, so these entries are not counted')
    expect(html.indexOf('Brookside Water')).toBeLessThan(html.indexOf('Meadow Home Insurance'))
  })
  it('past: the words offer Remove too', () => {
    const html = draw([row(ins, 2026, 11)], { y: 2026, m: 11 })
    expect(html).toContain('Open one to remove it, or to mark it paid if you did pay it.')
  })
})

describe('a typed row off schedule is counted as before, and says it is off schedule', () => {
  it('in the list, overdue as before, with the line', () => {
    const typed = row(ins, 2026, 12, { amount: -50, userOverride: true })
    const html = draw([...plain, typed])
    expect(html).not.toContain('Not on the bill&#x27;s schedule (')
    expect(html).toContain('OVERDUE')
    expect(html).toContain('Not on this bill&#x27;s schedule · next due Apr 2027 · counted because you entered something')
  })
})

describe('a bill is named once: in the new section or under Not due this month, never both', () => {
  it('counts stay true through a removal and its Undo', () => {
    const notDue = (html) => html.match(/Not due this month \((\d+)\)/)?.[1]
    const section = (html) => html.match(/Not on the bill&#x27;s schedule \((\d+)\)/)?.[1] ?? '0'
    const withRows = draw([...plain, row(ins, 2026, 12), row(water, 2026, 12)])
    expect([section(withRows), notDue(withRows)]).toEqual(['2', undefined])
    const removed = draw([...plain, row(water, 2026, 12)])
    expect([section(removed), notDue(removed)]).toEqual(['1', '1'])
    expect(draw([...plain, row(ins, 2026, 12), row(water, 2026, 12)])).toBe(withRows)
  })
})

describe('an untouched $0 row off schedule is not shown, as before', () => {
  it('no section, no count; its bill is not under Not due either, as when the row was in the list', () => {
    const html = draw([...plain, row(ins, 2026, 12, { amount: 0 })])
    expect(html).not.toContain('Not on the bill&#x27;s schedule (')
    expect(html).toContain('Not due this month (1)')
    const two = draw([...plain, row(ins, 2026, 12, { amount: 0 }), row(water, 2026, 12)])
    expect(two).toContain('Not on the bill&#x27;s schedule (1)')
  })
})

describe('a household with nothing off schedule', () => {
  it('has no such section and no such words', () => {
    const html = draw([...plain, row(ins, 2026, 10, { paid: true })])
    expect(html).not.toContain('schedule')
  })
})
