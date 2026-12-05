// Where a bill on a card shows on the Month screen, and that it says so in a word
// or two. Rendered to markup (no DOM). Synthetic data only.
import { describe, it, expect, beforeAll } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { BillCard } from '../components/BillCard'
import { CardBillsLine } from '../components/MonthTop'
import { MonthTriage } from './MonthTriage'
import { withCards } from '../lib/paidWith'

beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) }
})

const today = { y: 2026, m: 12, day: 20 }
const visa = { key: 'visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true }
const tune = { key: 'tune', name: 'Tunewave Music', category: 'Subscription', type: 'Expense', active: true }
const markedTs = [visa, { ...tune, paidWith: { card: 'visa' } }]
const row = (t, extra = {}) => ({ id: `${t.key}_2026-12`, templateKey: t.key, name: t.name, category: t.category,
  type: 'Expense', year: 2026, month: 12, amount: -10.99, dueDay: 14, paid: false, ...extra })
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/<!-- -->/g, '').replace(/\s+/g, ' ')

describe('a bill on a card on the Month screen', () => {
  it('its row names the card and reads ON CARD, not OVERDUE, past its day', () => {
    const [read] = withCards([row(tune)], markedTs)
    const t = text(renderToStaticMarkup(<BillCard inst={read} y={2026} m={12} today={today} onTogglePaid={() => {}} onOpen={() => {}} />))
    expect(t).toContain('💳 Skyline Visa')
    expect(t).toContain('ON CARD')
    expect(t).not.toContain('OVERDUE')
  })
  it('an unmarked row renders exactly as before', () => {
    const plain = row(tune)
    const a = renderToStaticMarkup(<BillCard inst={plain} y={2026} m={12} today={today} onTogglePaid={() => {}} onOpen={() => {}} />)
    const b = renderToStaticMarkup(<BillCard inst={withCards([plain], [visa, tune])[0]} y={2026} m={12} today={today} onTogglePaid={() => {}} onOpen={() => {}} />)
    expect(a).toBe(b)
    expect(text(a)).toContain('OVERDUE')
  })
  it('the summary line says where the money went, and is absent with nothing on a card', () => {
    expect(text(renderToStaticMarkup(<CardBillsLine count={2} amount={26.98} />)))
      .toContain('💳 $26.98 on cards (2 bills): counted in the card payments')
    expect(text(renderToStaticMarkup(<CardBillsLine count={1} amount={10.99} />))).toContain('on a card (1 bill)')
    expect(renderToStaticMarkup(<CardBillsLine count={0} amount={0} />)).toBe('')
  })
  it('never under Needs you, and in no section of its own', () => {
    const list = withCards([row(tune), row({ key: 'water', name: 'Water', category: 'Bill' }, { amount: -40, dueDay: 2 })], markedTs)
    const props = { list, y: 2026, m: 12, today, isCurrent: true, rel: 0, setPaid: () => {}, onOpen: () => {} }
    const inline = text(renderToStaticMarkup(<MonthTriage {...props} />))
    expect(inline).toContain('Needs you · 1')
    expect(inline).not.toContain('On cards')
    expect(inline).toContain('Tunewave Music')
  })
  it('the Done fold names what went on cards apart from what was paid', () => {
    const list = withCards([row(tune, { paid: true }), row({ key: 'water', name: 'Water', category: 'Bill' }, { amount: -40, paid: true })], markedTs)
    const t = text(renderToStaticMarkup(<MonthTriage list={list} y={2026} m={12} today={today} isCurrent rel={0} setPaid={() => {}} onOpen={() => {}} />))
    expect(t).toContain('$40 paid ▸ 💳 $11 on cards')
  })
})
