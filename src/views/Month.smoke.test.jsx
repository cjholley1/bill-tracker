// The Month screen and the savings contribution: with one marked, its payment
// into savings reads in the list like any bill, and the summary keeps its three
// figures. With nothing marked the screen is as it was.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToString } from 'react-dom/server'

const ctx = { current: null }
const TODAY = { y: 2026, m: 12, day: 4 }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => TODAY }))

const { Month } = await import('./Month.jsx')

beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  globalThis.document = { body: { style: {} }, activeElement: null }
})

// Made-up household; money into savings is stored negative.
const tpl = (key, name, type, extra = {}) =>
  ({ key, name, type, category: type === 'Income' ? 'Income' : type === 'Transfer' ? 'Transfer' : type === 'Balance' ? 'Balance' : 'Bill', active: true, frequency: 'monthly', amount: 0, ...extra })
const row = (t, amount, extra = {}) => ({ id: `${t.key}_2026-12`, templateKey: t.key, year: 2026, month: 12, name: t.name,
  category: t.category, type: t.type, amount, paid: false, dueDay: t.dueDay ?? 1, autopay: false, ...extra })
const pay = tpl('pay', 'PAY', 'Income', { dueDay: 1 })
const power = tpl('power', 'POWER', 'Expense', { dueDay: 20 })
const chk = tpl('chk', 'MAIN CHECKING BALANCE', 'Balance', { accountKind: 'checking' })
const save = (marked) => tpl('save', 'MONTHLY SAVE', 'Transfer', { amount: -500, dueDay: 2, savingsContribution: marked })
const base = (marked, saveRow) => [row(pay, 3000, { paid: true }), row(power, -1000), row(chk, 4000, { dueDay: null }),
  saveRow ?? row(save(marked), -500)]
const draw = (marked, instances = base(marked)) => {
  const templates = [pay, power, chk, save(marked)]
  ctx.current = {
    templates, instances,
    setPaid: () => {}, updateInstance: () => {}, deleteInstance: () => {}, addAdhoc: () => {}, addOneOff: () => {},
    saveBalances: () => {}, needsReview: [], missions: [], undoAction: null, retireUndo: () => {},
    templateFor: (k) => templates.find((t) => t.key === k), effectiveAmount: (t) => t.amount,
    contributionKeys: new Set(marked ? ['save'] : []),
  }
  return renderToString(<Month ym={{ y: 2026, m: 12 }} setYm={() => {}} onEditTemplate={() => {}} onNeedsReview={() => {}} />).replace(/<!-- -->/g, '')
}
// The text of one part of the By-date list, from its heading to the next one.
const part = (html, heading) => {
  const at = html.indexOf(heading)
  if (at < 0) return ''
  const rest = html.slice(at + heading.length)
  const next = rest.search(/Still to come|Not ticked off|Anytime this month|✓ Done|Not due this month/)
  return next < 0 ? rest : rest.slice(0, next)
}

describe('a one-off transfer in the list', () => {
  const extra = (amount) => ({ ...row(save(false), amount), id: 'save_2026-12_x1', adhoc: true, dueDay: 9, notes: '', isCredit: false })
  const drawWith = (rows) => draw(false, [...base(false), ...rows])

  it('says which way it went, even on a transfer that is not marked, and counts as no bill', () => {
    const to = drawWith([extra(-75)])
    expect(to).toContain('→ To savings')
    expect(to).toContain('ONE-OFF')
    expect(to).toMatch(/0\/1/)                         // bills paid: still only POWER
    const back = drawWith([extra(40)])
    expect(back).toContain('← From savings')
  })

  it('a regular unmarked transfer row still shows its category, as before', () => {
    const h = draw(false)
    expect(h).not.toContain('To savings')
    expect(h).toContain('Transfer')
  })
})

describe('the Month screen and the savings contribution', () => {
  it('lists an overdue contribution under Needs you, and counts it as a bill', () => {
    const h = draw(true)
    expect(h).toContain('Needs you · 1')
    expect(part(h, 'Needs you')).toContain('MONTHLY SAVE')
    expect(h).toContain('1 OVERDUE')
    expect(h).toMatch(/0\/2/)
  })

  it('lists one not yet due under Still to come, and a ticked one under Done', () => {
    const later = draw(true, base(true, row(save(true), -500, { dueDay: 15 })))
    expect(part(later, 'Still to come')).toContain('MONTHLY SAVE')
    const done = draw(true, base(true, row(save(true), -500, { paid: true })))
    expect(done).toContain('✓ Done this month · 2')
    expect(done).toContain('$500 paid')
    expect(done).toMatch(/1\/2/)
  })

  it('keeps the three figures, with no fourth for savings and no Left after line', () => {
    const h = draw(true)
    for (const label of ['>In <', '>Out <', '>After bills <']) expect(h).toContain(label)
    expect(h.match(/text-\[10px\] font-bold uppercase text-slate-500">/g)).toHaveLength(3)
    expect(h).not.toContain('Left after')
    // 4,000 on the 1st + 2,000 net − 500 into savings, the contribution counted once
    expect(h).toMatch(/After bills <\/span><span[^>]*>\$5,500</)
  })

  it('money coming back out is no bill, and adds to After bills', () => {
    const h = draw(true, base(true, row(save(true), 300)))
    expect(h).not.toContain('Needs you · 1')
    expect(h).toMatch(/0\/1/)
    expect(h).toMatch(/After bills <\/span><span[^>]*>\$6,300</)
  })

  it('with nothing marked the transfer is no bill, as before', () => {
    const h = draw(false)
    expect(h).not.toContain('Needs you · 1')
    expect(h).toMatch(/0\/1/)
    expect(h).toMatch(/After bills <\/span><span[^>]*>\$5,500</)
  })
})

describe('the missed pill and the savings contribution', () => {
  // A row of November, unticked: only a payment into savings on the marked bill is a bill.
  const nov = (t, amount, extra = {}) => ({ ...row(t, amount), id: `${t.key}_2026-11${extra.adhoc ? '_x' : ''}`, month: 11, ...extra })
  const drawWith = (marked, rows) => draw(marked, [...base(marked), ...rows])

  it('counts an unticked payment into savings from an earlier month', () => {
    expect(drawWith(true, [nov(save(true), -500)])).toContain('⚠️ 1 missed · $500')
  })

  it('leaves out money back from savings, an unmarked transfer, and an extra one already paid', () => {
    expect(drawWith(true, [nov(save(true), 300)])).not.toContain(' missed · ')
    expect(drawWith(false, [nov(save(false), -500)])).not.toContain(' missed · ')
    expect(drawWith(true, [nov(save(true), -75, { adhoc: true, dueDay: null, paid: true })])).not.toContain(' missed · ')
    expect(drawWith(true, [nov(save(true), -75, { adhoc: true, dueDay: null })])).toContain('⚠️ 1 missed · $75')
  })
})

describe('an extra transfer this month', () => {
  const extra = (paid) => ({ ...row(save(true), -75), id: 'save_2026-12_x1', adhoc: true, dueDay: 3, notes: '', isCredit: false, paid })
  const drawWith = (rows) => draw(true, [...base(true), ...rows])

  it('recorded as paid, it is done: not overdue and not left to pay', () => {
    const h = drawWith([extra(true)])
    expect(h).toContain('Needs you · 1')            // only the regular contribution, due on the 2nd
    expect(h).toContain('1 OVERDUE')
    expect(h).toMatch(/1\/3/)
    expect(h).toMatch(/>\$1,500<\/span><span[^>]*>left to pay/)
  })

  it('still to do, it is a bill like the contribution', () => {
    const h = drawWith([extra(false)])
    expect(h).toContain('Needs you · 2')
    expect(h).toContain('2 OVERDUE')
    expect(h).toMatch(/0\/3/)
    expect(h).toMatch(/>\$1,575<\/span><span[^>]*>left to pay/)
  })
})

// S6: a group is named by a category or property a person typed (B2, B4); a
// long unbroken name wraps inside the phone rather than widening the page.
describe('By group: a long typed group name', () => {
  it('its heading may shrink and breaks anywhere; the group figure keeps its width', () => {
    localStorage.setItem('bt.monthView', 'grouped')
    const long = 'G'.repeat(200)
    const rent = { ...row(tpl('g-rent', 'G RENT', 'Income', { dueDay: 3 }), 900), category: long }
    const h = draw(false, [...base(false), rent])
    localStorage.removeItem('bt.monthView')
    const head = h.match(/<div class="([^"]*)">📁 G{200}<\/div>/)
    expect(head[1]).toContain('min-w-0')
    expect(head[1]).toContain('[overflow-wrap:anywhere]')
  })
})

// Item 5: "Not due this month" is a 44 px tap: its 16 px line reaches 20 px up
// into the space above it and 8 px down to the list, moving neither.
describe('the Not due this month control', () => {
  it('reaches up and down to a 44 px tap', () => {
    // the household above with a quarterly bill that falls in November, so not in December
    draw(false)
    const q = { ...tpl('water', 'WATER', 'Expense', { dueDay: 9 }), frequency: 'quarterly', anchorDate: '2026-11-09', amount: -60 }
    const templates = [...ctx.current.templates, q]
    ctx.current = { ...ctx.current, templates, templateFor: (k) => templates.find((t) => t.key === k) }
    const html = renderToString(<Month ym={{ y: 2026, m: 12 }} setYm={() => {}} onEditTemplate={() => {}} onNeedsReview={() => {}} />).replace(/<!-- -->/g, '')
    const cls = html.match(/<button class="([^"]*)">Not due this month \(1\)/)[1].split(' ')
    expect(cls).toEqual(expect.arrayContaining(['relative', 'before:absolute', 'before:-top-5', 'before:-bottom-2']))
  })
})
