// The bill's sheet: where it is said that a bill goes on a card, and why a mark
// no longer holds. Rendered to markup (no DOM). Synthetic data only.
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 4 }) }))
const { Templates } = await import('./Templates.jsx')

const visa = { id: 'visa', key: 'visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true, amount: -300 }
const tune = { id: 'tune', key: 'tune', name: 'Tunewave Music', category: 'Subscription', type: 'Expense', active: true, amount: -10.99 }
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/<!-- -->/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const render = (templates, editKey, instances = []) => {
  ctx.current = { templates, instances, saveTemplate: () => {}, addTemplate: () => {}, setDormant: () => {} }
  return text(renderToStaticMarkup(<Templates editKey={editKey} onClearEditKey={() => {}} />))
}

describe("the bill's sheet", () => {
  it('a bill offers the bank by default and each live card', () => {
    const t = render([visa, tune], 'tune')
    expect(t).toContain('Paid with')
    expect(t).toContain('🏦 The bank (default)')
    expect(t).toContain('💳 Skyline Visa')
    expect(t).not.toContain('Since always') // only once a card is picked
  })
  it('a marked bill says what that means, and the list tags it', () => {
    const t = render([visa, { ...tune, paidWith: { card: 'visa', since: { year: 2026, month: 6 } } }], 'tune')
    expect(t).toContain("Its money is counted once, in Skyline Visa's payment")
    expect(t).toContain('months before JUN 2026 still count as paid from the bank')
    expect(t).toContain('Since JUN 2026')
    expect(t).toContain('Tunewave Music 💳 Skyline Visa $11 LIVE')
  })
  it('a mark on a dormant card with no month in the bills says it counts as bank money', () => {
    const t = render([{ ...visa, active: false }, { ...tune, paidWith: { card: 'visa' } }], 'tune')
    expect(t).toContain('It was marked as paid with Skyline Visa, but that card is dormant and has no payment in your bills for a month the mark covers, so it counts as paid from the bank.')
    expect(t).toContain('Skyline Visa (dormant)')
    expect(t).toContain('CARD DORMANT')
  })
  it('a mark on a dormant card keeps the months the card was paid, and says so', () => {
    const cardRows = [10, 11].map((m) => ({ id: `visa_2026-${m}`, templateKey: 'visa', year: 2026, month: m, type: 'Expense', amount: -300 }))
    const t = render([{ ...visa, active: false }, { ...tune, paidWith: { card: 'visa' } }], 'tune', cardRows)
    expect(t).toContain('Skyline Visa is dormant. Its last payment in your bills is in NOV 2026, and it pays for the month before. So through OCT 2026 this bill is counted once in its payments; from NOV 2026 on it counts as paid from the bank.')
    expect(t).not.toContain('has no payment in your bills for a month')
    const card = render([{ ...visa, active: false }, { ...tune, paidWith: { card: 'visa' } }], 'visa', cardRows)
    expect(card).toContain('💳 On this card: Tunewave Music. While this card is dormant, they count on it through OCT 2026, the month its last payment (NOV 2026) pays for, and as paid from the bank from NOV 2026 on.')
    expect(render([{ ...visa, active: false }, { ...tune, paidWith: { card: 'visa' } }], 'visa'))
      .toContain('While this card is dormant they count as paid from the bank: it has no payment in your bills.')
  })
  it('a live mark says the money is counted in the card payments, never in which month', () => {
    const t = render([visa, { ...tune, paidWith: { card: 'visa' } }], 'tune')
    expect(t).toContain("Its money is counted once, in Skyline Visa's payment")
    expect(t).not.toMatch(/a month later|Left to pay can be lower/)
  })
  it('a mark on a card that is gone, or no longer a card, says so', () => {
    expect(render([{ ...tune, paidWith: { card: 'visa' } }], 'tune')).toContain('no longer in your bills, so it counts as paid from the bank')
    expect(render([{ ...visa, category: 'Bill' }, { ...tune, paidWith: { card: 'visa' } }], 'tune'))
      .toContain('which is no longer in Credit Card, so it counts as paid from the bank again')
  })
  it("a card's sheet names the bills on it; a card is never offered a card", () => {
    const t = render([visa, { ...tune, paidWith: { card: 'visa' } }], 'visa')
    expect(t).toContain('💳 On this card: Tunewave Music.')
    expect(t).not.toContain('Paid with')
  })
  it('with nothing marked, the list shows no card tags', () => {
    const t = render([visa, tune])
    expect(t).toContain('Tunewave Music $11 LIVE')
    expect(t.match(/💳/g)).toHaveLength(1) // the Credit Card heading
  })
})
