// What the screens say about a mark uses the same month test as the money
// (onCardIn): a mark that has not begun says nothing about a card yet, a "since"
// that cannot be read counts as the bank and says so, and a card with no payment
// is never said to hold a bill. Rendered to markup. Synthetic data only.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const ctx = { current: null }
const TODAY = { y: 2026, m: 12, day: 4 }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current, DEFAULT_ENVELOPES: [{ id: 'f', name: 'Food', pct: 40 }] }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 4 }) }))
vi.mock('../lib/dates', async (orig) => ({ ...(await orig()), todayParts: () => ({ y: 2026, m: 12, day: 4 }) }))
const { Templates, markTag, liveCardText, unpaidCardText } = await import('./Templates.jsx')
const { Subscriptions } = await import('./Subscriptions.jsx')
const { Matrix } = await import('./Matrix.jsx')
const { Plan } = await import('./Plan.jsx')
const { cardRowText, EditInstanceSheet } = await import('../components/EditInstanceSheet.jsx')
const pw = await import('../lib/paidWith.js')
const { buildHistory } = await import('../lib/projections.js')

beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
})

const visa = { id: 'visa', key: 'visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true, amount: -300, dueDay: 25 }
const tune = { id: 'tune', key: 'tune', name: 'Tunewave Music', category: 'Subscription', type: 'Expense', active: true, amount: -19, dueDay: 3 }
const pay = { id: 'pay', key: 'pay', name: 'Paycheck', category: 'Income', type: 'Income', active: true, amount: 3000, dueDay: 1 }
// Jan to Dec 2026, every month: pay, the card payment, the subscription.
const ledger = (skip = () => false) => {
  const rows = []
  for (let m = 1; m <= 12; m++) {
    for (const t of [pay, visa, tune]) {
      if (skip(t, m)) continue
      rows.push({ id: `${t.key}_2026-${m}`, templateKey: t.key, name: t.name, category: t.category, type: t.type,
        year: 2026, month: m, amount: t.amount, dueDay: t.dueDay, paid: m < 12 })
    }
  }
  return rows
}
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/<!-- -->/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const draw = (El, templates, rows = ledger(), props = {}) => {
  ctx.current = { templates, instances: pw.withCards(rows, templates), setPaid: () => {}, setDormant: () => {},
    saveTemplate: () => {}, addTemplate: () => {}, plan: null, savePlan: () => {}, prefs: {} }
  return text(renderToStaticMarkup(<El {...props} />))
}
const marked = (paidWith) => [pay, visa, { ...tune, paidWith }]

describe('a mark that starts in a later month', () => {
  const later = marked({ card: 'visa', since: { year: 2027, month: 1 } })
  it('no row of this month is on the card', () => {
    expect(pw.withCards(ledger(), later).some((i) => i.onCard)).toBe(false)
  })
  it('Subscriptions neither tags it nor counts it as going on cards', () => {
    const t = draw(Subscriptions, later)
    expect(t).not.toContain('goes on cards')
    expect(t).not.toContain('💳')
    expect(draw(Subscriptions, marked({ card: 'visa' }))).toContain('💳 $19/mo of this goes on cards')
  })
  it('the bills list says from when, not that it is on the card', () => {
    expect(markTag(pw.marksOf(later, ledger()).get('tune'), TODAY))
      .toEqual({ tone: 'slate', text: '💳 Skyline Visa from JAN 2027', name: '💳 Skyline Visa', when: 'from JAN 2027' })
    draw(Templates, later, ledger())
    const html = renderToStaticMarkup(<Templates />)
    expect(text(html).replace(/\u00a0/g, ' ')).toContain('Tunewave Music 💳 Skyline Visa from JAN 2027')
    // On a narrow phone the month never gives way: only the card's name truncates.
    expect(html).toMatch(/<span class="min-w-0 truncate">💳 Skyline Visa<\/span><span class="shrink-0 whitespace-nowrap">\u00a0from JAN 2027<\/span>/)
  })
  it('its sheet says it counts as bank money until then, not that it is left out now', () => {
    const live = pw.paidWithOf(later[2], new Map(later.map((t) => [t.key, t])))
    const s = liveCardText(live, TODAY)
    expect(s).toContain("From JAN 2027, its money is counted once, in Skyline Visa's payment, and left out of Left to pay and Out; until then it counts as paid from the bank.")
    expect(s).not.toMatch(/so it is left out/)
    const t = draw(Templates, later, ledger(), { editKey: 'tune', onClearEditKey: () => {} })
    expect(t).toContain('until then it counts as paid from the bank')
  })
  it('the Matrix puts no card on its name', () => {
    expect(draw(Matrix, later)).not.toContain('💳')
  })
  it('a mark begun this month does say it is left out', () => {
    const now = marked({ card: 'visa', since: { year: 2026, month: 12 } })
    const live = pw.paidWithOf(now[2], new Map(now.map((t) => [t.key, t])))
    expect(liveCardText(live, TODAY)).toContain("Its money is counted once, in Skyline Visa's payment, so it is left out of Left to pay and Out, and the forecasts count it once; months before DEC 2026 still count as paid from the bank.")
    expect(markTag(pw.marksOf(now, ledger()).get('tune'), TODAY)).toEqual({ tone: 'violet', text: '💳 Skyline Visa' })
  })
})

describe('a "since" that is not a real year and month', () => {
  const bad = [{ year: 2026, month: 13 }, { year: 2026, month: 0 }, { year: '2026', month: 5 }, { year: 2026 }, {}, 'Jun 2026']
  for (const since of bad) {
    it(`${JSON.stringify(since)} counts as the bank, never as "always"`, () => {
      const ts = marked({ card: 'visa', since })
      const s = pw.paidWithOf(ts[2], new Map(ts.map((t) => [t.key, t])))
      expect(s).toMatchObject({ state: 'lapsed', why: 'unreadable', cardName: 'Skyline Visa' })
      expect(pw.withCards(ledger(), ts).some((i) => i.onCard)).toBe(false)
      const h = buildHistory({ templates: ts, instances: pw.withCards(ledger(), ts), today: TODAY })
      expect(h.baselines.rows.find((r) => r.key === 'tune').onCard).toBeUndefined()
    })
  }
  it('the sheet says the mark could not be read; the list tags it', () => {
    const ts = marked({ card: 'visa', since: { year: 2026, month: 13 } })
    const t = draw(Templates, ts, ledger(), { editKey: 'tune', onClearEditKey: () => {} })
    expect(t).toContain('It was marked as paid with Skyline Visa, but the month it is on the card since could not be read, so it counts as paid from the bank. Pick the month again (or Since always) to put it back on the card.')
    expect(t).toContain('Since a month that could not be read')
    expect(t).toContain('MARK UNREADABLE')
    expect(t).not.toContain('Its money is counted once')
  })
  it('saving the sheet unchanged keeps it as stored; picking Since always replaces it', () => {
    const raw = { year: 2026, month: 13 }
    expect(pw.paidWithValue('visa', raw)).toEqual({ card: 'visa', since: raw })
    expect(pw.samePaidWith({ card: 'visa', since: raw }, pw.paidWithValue('visa', raw))).toBe(true)
    expect(pw.samePaidWith({ card: 'visa', since: raw }, pw.paidWithValue('visa', null))).toBe(false)
    expect(pw.samePaidWith({ card: 'visa', since: raw }, { card: 'visa', since: { year: 2026, month: 12 } })).toBe(false)
  })
})

describe('a live card with no payment', () => {
  const noCard = ledger((t, m) => t.key === 'visa' && m >= 6)
  const always = marked({ card: 'visa' })
  it("the bill's sheet says the money is in no card payment, from when", () => {
    const live = pw.paidWithOf(always[2], new Map(always.map((t) => [t.key, t])))
    expect(unpaidCardText(live, noCard, TODAY)).toEqual({ ok: false,
      text: "Skyline Visa has no payment in your bills from OCT 2026 to now, so this bill's money is in no card payment there and not in Left to pay or Out either. Enter the card's payment, or put the bill back on the bank." })
    expect(unpaidCardText(live, ledger(), TODAY)).toEqual({ ok: true })
    const t = draw(Templates, always, noCard, { editKey: 'tune', onClearEditKey: () => {} })
    expect(t).toContain('Skyline Visa has no payment in your bills from OCT 2026 to now')
    // Marked since this month: only December is looked at.
    const dec = marked({ card: 'visa', since: { year: 2026, month: 12 } })
    expect(unpaidCardText(pw.paidWithOf(dec[2], new Map(dec.map((x) => [x.key, x]))), noCard, TODAY).text)
      .toContain('has no payment in your bills this month')
  })
  it('a mark that has not begun is not warned about', () => {
    const later = marked({ card: 'visa', since: { year: 2027, month: 1 } })
    const live = pw.paidWithOf(later[2], new Map(later.map((t) => [t.key, t])))
    expect(unpaidCardText(live, [], TODAY)).toEqual({ ok: true })
  })
  it("a row's sheet says so when the card has no payment that month or the next", () => {
    const rows = pw.withCards(noCard, always)
    const oct = rows.find((i) => i.templateKey === 'tune' && i.month === 10)
    expect(cardRowText(oct, rows, visa)).toBe('It is not in this month\'s Out or Left to pay, because it goes on Skyline Visa. But Skyline Visa has no payment in your bills in OCT or NOV, so neither month\'s figures count this money.')
    const may = rows.find((i) => i.templateKey === 'tune' && i.month === 5)
    expect(cardRowText(may, rows, visa)).toBe("Its money is counted once, in Skyline Visa's payments, so it is not in this month's Out or Left to pay.")
    // December: January is not opened, and the card's usual amount will be there.
    const dec = pw.withCards(ledger(), always).find((i) => i.templateKey === 'tune' && i.month === 12)
    expect(cardRowText(dec, ledger(), visa)).toContain("counted once, in Skyline Visa's payments")
  })
  it('a dormant card: the sheet of a month the rule counts from the bank says nothing about the card', () => {
    // Last payment November: October is on the card, November and December are the bank.
    const ts = [pay, { ...visa, active: false }, { ...tune, paidWith: { card: 'visa' } }]
    const rows = ledger((t, m) => t.key === 'visa' && m > 11)
    const read = pw.withCards(rows, ts)
    const at = (m) => read.find((i) => i.templateKey === 'tune' && i.month === m)
    expect(cardRowText(at(10), read, ts[1])).toBe("Its money is counted once, in Skyline Visa's payments, so it is not in this month's Out or Left to pay.")
    expect(at(11).onCard).toBeUndefined()
    expect(at(12).onCard).toBeUndefined()
    const sheet = (m) => {
      draw(() => null, ts, rows)
      ctx.current = { ...ctx.current, templateFor: (k) => ts.find((t) => t.key === k), updateInstance: () => {}, deleteInstance: () => {}, addAdhoc: () => {} }
      return text(renderToStaticMarkup(<EditInstanceSheet inst={at(m)} onClose={() => {}} onEditTemplate={() => {}} />))
    }
    for (const m of [11, 12]) expect(sheet(m)).not.toMatch(/Skyline Visa|counted once|card payment/)
    expect(sheet(10)).toContain("💳 on Skyline Visa")
    expect(sheet(10)).toContain("Its money is counted once, in Skyline Visa's payments")
  })
})

describe('small ones', () => {
  it('a card still in Credit Card but no longer an expense says that, not "no longer in Credit Card"', () => {
    const ts = [pay, { ...visa, type: 'Income' }, { ...tune, paidWith: { card: 'visa' } }]
    const s = pw.paidWithOf(ts[2], new Map(ts.map((t) => [t.key, t])))
    expect(pw.lapseText(s)).toBe('It was marked as paid with Skyline Visa, which is no longer an expense, so it counts as paid from the bank again.')
    const moved = [pay, { ...visa, category: 'Bill' }, { ...tune, paidWith: { card: 'visa' } }]
    expect(pw.lapseText(pw.paidWithOf(moved[2], new Map(moved.map((t) => [t.key, t])))))
      .toBe('It was marked as paid with Skyline Visa, which is no longer in Credit Card, so it counts as paid from the bank again.')
  })
  it("Plan's plain average (no Projections history yet) says marked bills are left out, only when there are some", () => {
    const short = ledger((t, m) => m < 10) // Oct to Dec: too short for Projections; Oct and Nov are complete
    localStorage.setItem('bt.planBasis', 'typical')
    const t = draw(Plan, always(), short)
    expect(t).toContain('this is a plain average of the last 2 months')
    expect(t).toContain('Bills you marked as paid with a card are left out for the months they were on it: the card payments hold them.')
    expect(draw(Plan, [pay, visa, tune], short)).not.toContain('marked as paid with a card')
    function always() { return marked({ card: 'visa' }) }
  })
  it("the Matrix puts the card on a bill's name only while it is on the card now", () => {
    // A dormant card paid through September: the cells to then are on it, the
    // name is not, because this month the bill is paid from the bank.
    const ts = [pay, { ...visa, active: false }, { ...tune, paidWith: { card: 'visa' } }]
    const rows = ledger((t, m) => t.key === 'visa' && m > 9)
    const html = (() => { draw(Matrix, ts, rows); return renderToStaticMarkup(<Matrix />) })()
    expect(text(html)).not.toContain('💳')
    expect(text(html)).toContain('blue autopay · violet: on a card that month · + money back')
    expect(draw(Matrix, marked({ card: 'visa' }))).toContain('💳 Tunewave Music')
  })
})
