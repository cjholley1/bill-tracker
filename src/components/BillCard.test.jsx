// The card's amount for money coming back, rendered to markup (no DOM here).
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { BillCard, NotDueCard } from './BillCard'

const today = { y: 2026, m: 12, day: 4 }
const amount = (inst) => {
  const html = renderToStaticMarkup(<BillCard inst={inst} y={2026} m={12} today={today} onTogglePaid={() => {}} onOpen={() => {}} />)
  const [, cls, text] = html.match(/<div class="(font-mono[^"]*)">([^<]*(?:<!-- -->[^<]*)*)<\/div>/)
  return [text.replace(/<!-- -->/g, ''), cls.includes('text-emerald-400')]
}
const refund = { id: 'oneoff_2026-12_x1', templateKey: null, adhoc: true, isCredit: true, type: 'Expense', category: 'Bill', name: 'Returned boots', amount: 40, dueDay: 9 }

describe('a card for money coming back', () => {
  it('a refund added with no bill keeps its green + amount, not yet received and received', () => {
    expect(amount({ ...refund, paid: false })).toEqual(['+$40', true])
    expect(amount({ ...refund, paid: true })).toEqual(['+$40', true])
  })
  it('a credit against a bill keeps its green + amount, as on main', () => {
    expect(amount({ ...refund, id: 'ins_2026-12_x2', templateKey: 'ins', paid: false })).toEqual(['+$40', true])
  })
  it('a bill is neither', () => {
    expect(amount({ ...refund, isCredit: false, adhoc: false, templateKey: 'phone', amount: -85, paid: false })).toEqual(['$85', false])
  })
})

// S6: a category can be a property or category name someone typed (B2, B4); a
// long unbroken one is cut to one line beside the day, never under the status.
describe('a long typed category on the card', () => {
  const long = 'P'.repeat(200)
  it('a row\'s category is cut to one line', () => {
    const html = renderToStaticMarkup(<BillCard inst={{ ...refund, isCredit: false, adhoc: false, templateKey: 'p-rent', type: 'Income', category: long, amount: 900, paid: false }}
      y={2026} m={12} today={today} onTogglePaid={() => {}} onOpen={() => {}} />).replace(/<!-- -->/g, '')
    expect(html.match(/<span class="([^"]*)"> P{200}<\/span>/)[1]).toBe('min-w-0 truncate')
  })
  it('a bill not due this month: its category line too', () => {
    const html = renderToStaticMarkup(<NotDueCard template={{ key: 'p-rent', name: 'P RENT', category: long }} next="Jan" onOpen={() => {}} />).replace(/<!-- -->/g, '')
    expect(html.match(/<div class="([^"]*)"> P{200}<\/div>/)[1]).toContain('truncate')
  })
})
