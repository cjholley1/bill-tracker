// The one-tap Paid paths (a card's circle on Month, Today and the missed and
// alert sheets; Mark paid in a Matrix cell): when paying the row would change
// which other entries of its bill count, the tap opens the row's sheet, which
// names them, and writes nothing; otherwise it pays exactly as before.
// Made-up household.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
const TODAY = { y: 2026, m: 12, day: 4 }
vi.mock('./DataContext', () => ({ useData: () => ctx.current, DEFAULT_ENVELOPES: [] }))
vi.mock('./useToday', () => ({ useToday: () => TODAY }))
vi.mock('./dates', async (orig) => ({ ...(await orig()), todayParts: () => TODAY }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { withSchedule } = await import('./offSchedule.js')
const { payChangesOthers } = await import('./tapPaid.js')
const { Month } = await import('../views/Month.jsx')
const { MonthTriage } = await import('../views/MonthTriage.jsx')
const { Today } = await import('../views/Today.jsx')
const { Matrix } = await import('../views/Matrix.jsx')
const { MatrixPanel } = await import('../views/MatrixPanel.jsx')
const { MissedSheet } = await import('../components/MissedSheet.jsx')
const { AlertSheet } = await import('../components/AlertSheet.jsx')
const { BillCard } = await import('../components/BillCard.jsx')
const { EditInstanceSheet } = await import('../components/EditInstanceSheet.jsx')

const water = { id: 'water', key: 'water', name: 'Brookside Water', category: 'Bill', type: 'Expense', active: true, amount: -92,
  frequency: 'quarterly', nextDue: { year: 2027, month: 2 }, dueDay: 2, autopay: false }
const power = { id: 'power', key: 'power', name: 'Granite Power', category: 'Bill', type: 'Expense', active: true, amount: -140,
  frequency: 'monthly', dueDay: 20, autopay: false }
const phone = { ...power, id: 'phone', key: 'phone', name: 'Ridgeline Phone', amount: -60, dueDay: 1 }
const templates = [water, power, phone]
const row = (t, y, m, extra = {}) => ({ id: `${t.key}_${y}-${String(m).padStart(2, '0')}`, templateKey: t.key, year: y, month: m, seq: 1,
  name: t.name, category: t.category, type: t.type, amount: t.amount, paid: false, userOverride: false, dueDay: t.dueDay, autopay: false,
  notes: '', ...extra })

// December's water bill is off its schedule (Feb, May, Aug, Nov) and kept by a
// note. Paying it moves the next due month to March 2027: November, unpaid and
// counted, would stop being counted; September, set aside, would start.
const STORED = [row(water, 2026, 12, { notes: 'meter read' }), row(water, 2026, 11), row(water, 2026, 9),
  row(power, 2026, 12), row(phone, 2026, 12, { paid: true, userOverride: true })]
let rows, aside, setPaid
const store = new Map()
beforeEach(() => {
  store.clear()
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  globalThis.document = { body: { style: {} }, activeElement: null }
  ;({ rows, aside } = withSchedule(STORED, templates))
  setPaid = vi.fn()
  ctx.current = { templates, instances: rows, offSchedule: aside, setPaid, payAhead: vi.fn(), updateInstance: vi.fn(), deleteInstance: vi.fn(),
    addAdhoc: vi.fn(), addOneOff: vi.fn(), saveBalances: vi.fn(), needsReview: [], missions: [], undoAction: null, retireUndo: vi.fn(),
    prefs: {}, plan: null, templateFor: (k) => templates.find((t) => t.key === k), effectiveAmount: (t) => t.amount,
    contributionKeys: new Set(), viewConfirmed: true }
})
const byId = (id) => rows.find((r) => r.id === id)
const sheetOf = (s) => s.all((e) => e.type === EditInstanceSheet).map((e) => e.props.inst)
const cardTap = (s, id) => s.all((e) => e.type === BillCard && e.props.inst.id === id)[0].props.onTogglePaid

describe('whether a tap may pay at once', () => {
  it('a row whose payment moves other entries across: no; a plain row, a paid row or one with no bill: yes', () => {
    const all = [...rows, ...aside]
    expect(byId('water_2026-12').offSchedule).toBeTruthy()
    expect(payChangesOthers(byId('water_2026-12'), water, all)).toBe(true)
    expect(payChangesOthers(byId('power_2026-12'), power, all)).toBe(false)
    expect(payChangesOthers({ ...byId('water_2026-12'), paid: true }, water, all)).toBe(false)
    expect(payChangesOthers(byId('water_2026-12'), null, all)).toBe(false)
    expect(payChangesOthers(byId('water_2026-11'), water, all)).toBe(false)
  })
})

const paths = {
  'Month, the card circle': () => {
    const s = mount(Month, { ym: { y: 2026, m: 12 }, setYm: vi.fn(), onEditTemplate: vi.fn(), onNeedsReview: vi.fn() })
    return { s, tap: s.all((e) => e.type === MonthTriage)[0].props.setPaid, sheet: () => sheetOf(s) }
  },
  'Month grouped, the card circle': () => {
    store.set('bt.monthView', 'grouped')
    const s = mount(Month, { ym: { y: 2026, m: 12 }, setYm: vi.fn(), onEditTemplate: vi.fn(), onNeedsReview: vi.fn() })
    const g = s.all((e) => typeof e.type === 'function' && e.type.name === 'Grouped')[0]
    return { s, tap: g.props.setPaid, sheet: () => sheetOf(s) }
  },
  'Today, the card circle': () => {
    const s = mount(Today, { ym: { y: 2026, m: 12 }, setYm: vi.fn(), onEditTemplate: vi.fn() })
    s.all((e) => e.type === 'button' && /paid/i.test(textOf(e)))[0].props.onClick() // its paid rows, folded away at first
    return { s, tap: (i, p) => cardTap(s, i.id)(i, p), sheet: () => sheetOf(s) }
  },
  'the missed sheet, the card circle': () => {
    const onEdit = vi.fn()
    const s = mount(MissedSheet, { ids: ['water_2026-12', 'power_2026-12', 'phone_2026-12'], today: TODAY, onClose: vi.fn(), onEdit, onOpenMonth: vi.fn() })
    return { s, tap: (i, p) => cardTap(s, i.id)(i, p), sheet: () => onEdit.mock.calls.map((c) => c[0]) }
  },
  'the alert sheet, the card circle': () => {
    const onEdit = vi.fn()
    const listed = [byId('water_2026-12'), byId('power_2026-12'), byId('phone_2026-12')]
    const s = mount(AlertSheet, { open: { kind: 'overdue', rows: listed }, live: listed, today: TODAY, onClose: vi.fn(), onEdit })
    return { s, tap: (i, p) => cardTap(s, i.id)(i, p), sheet: () => onEdit.mock.calls.map((c) => c[0]) }
  },
  'the Matrix, Mark paid in a cell': () => {
    const s = mount(Matrix, {})
    return { s, tap: (i, p) => s.all((e) => e.type === MatrixPanel)[0].props.onTick({ row: i, bill: { ...i, paid: !p } }), sheet: () => sheetOf(s).filter(Boolean) }
  },
}

describe.each(Object.keys(paths))('%s', (name) => {
  it('paying a row that would move other entries across opens its sheet and writes nothing', () => {
    const p = paths[name]()
    const inst = byId('water_2026-12')
    p.tap(inst, true)
    expect(setPaid).not.toHaveBeenCalled()
    expect(p.sheet()).toEqual([inst])
  })
  it('paying a plain row pays at once, as before, and opens nothing', () => {
    const p = paths[name]()
    p.tap(byId('power_2026-12'), true)
    expect(setPaid.mock.calls).toEqual([[byId('power_2026-12'), true]])
    expect(p.sheet().filter(Boolean)).toEqual([])
  })
  it('un-paying is never held', () => {
    const p = paths[name]()
    p.tap(byId('phone_2026-12'), false)
    expect(setPaid.mock.calls).toEqual([[byId('phone_2026-12'), false]])
  })
})

describe('Month: a tap that opened the sheet holds nothing in place', () => {
  it('the row, paid from its sheet straight after, moves to Done at once', () => {
    const list = rows.filter((r) => r.year === 2026 && r.month === 12)
    const held = vi.fn(() => false)
    const s = mount(MonthTriage, { list, y: 2026, m: 12, today: TODAY, isCurrent: true, rel: 0, setPaid: held, onOpen: vi.fn(), contributionKeys: new Set() })
    const water12 = byId('water_2026-12')
    s.all((e) => e.type === BillCard && e.props.inst.id === water12.id)[0].props.onTogglePaid(water12, true)
    expect(held).toHaveBeenCalledWith(water12, true)
    s.rerender({ ...s.tree.props, list: list.map((r) => (r.id === water12.id ? { ...r, paid: true } : r)), y: 2026, m: 12, today: TODAY,
      isCurrent: true, rel: 0, setPaid: held, onOpen: vi.fn(), contributionKeys: new Set() })
    // Done is folded away (its default), so a row there has no card drawn; a
    // row still held where it was tapped would be drawn there, ticked.
    expect(s.all((e) => e.type === BillCard && e.props.inst.id === water12.id)).toEqual([])
  })
  it("with Month's own tap: the circle opens the sheet, and once paid there the row leaves Needs you at once; a plain row stays put a moment", () => {
    const month = mount(Month, { ym: { y: 2026, m: 12 }, setYm: vi.fn(), onEditTemplate: vi.fn(), onNeedsReview: vi.fn() })
    const tap = month.all((e) => e.type === MonthTriage)[0].props.setPaid
    const list = rows.filter((r) => r.year === 2026 && r.month === 12)
    const props = (l) => ({ list: l, y: 2026, m: 12, today: TODAY, isCurrent: true, rel: 0, setPaid: tap, onOpen: vi.fn(), contributionKeys: new Set() })
    const s = mount(MonthTriage, props(list))
    const drawn = (id) => s.all((e) => e.type === BillCard && e.props.inst.id === id).length > 0
    const circle = (id) => s.all((e) => e.type === BillCard && e.props.inst.id === id)[0].props.onTogglePaid
    const water12 = byId('water_2026-12'), power12 = byId('power_2026-12')
    expect(drawn(water12.id) && drawn(power12.id)).toBe(true)

    circle(water12.id)(water12, true)
    expect(sheetOf(month)).toEqual([water12])
    expect(setPaid).not.toHaveBeenCalled()
    circle(power12.id)(power12, true)
    expect(setPaid.mock.calls).toEqual([[power12, true]])

    // Water paid from its sheet, power paid by its tap: both rows now read paid.
    s.rerender(props(list.map((r) => (r.id === water12.id || r.id === power12.id ? { ...r, paid: true } : r))))
    expect(drawn(water12.id)).toBe(false)
    expect(drawn(power12.id)).toBe(true)
    s.unmount()
  })
})

// With every row of an interval bill on its schedule, a payment keeps the
// schedule's months, so no tap ever opens a sheet instead of paying.
describe('a household with no rows off a schedule', () => {
  it('no unpaid row of 2,000 such households would move another across', () => {
    let seed = 7
    const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
    const pick = (a) => a[Math.floor(rnd() * a.length)]
    let checked = 0
    for (let h = 0; h < 2000; h++) {
      const freq = pick(['quarterly', 'semiannual', 'annual'])
      const every = { quarterly: 3, semiannual: 6, annual: 12 }[freq]
      const nd = 2026 * 12 + Math.floor(rnd() * 30) // months from Jan 2026
      const t = { ...water, frequency: freq, nextDue: { year: Math.floor(nd / 12), month: (nd % 12) + 1 } }
      const stored = []
      for (let k = nd - every * 6; k <= nd + every * 2; k += every) {
        if (rnd() < 0.3) continue
        const y = Math.floor(k / 12), m = (k % 12) + 1
        stored.push(row(t, y, m, { paid: k < nd ? rnd() < 0.6 : false, userOverride: rnd() < 0.3, notes: rnd() < 0.1 ? 'x' : '',
          amount: rnd() < 0.1 ? 0 : -92 }))
        if (rnd() < 0.15) stored.push(row(t, y, m, { id: `${t.key}_${y}-${m}_x${h}${k}`, adhoc: true, amount: -12 }))
      }
      const { rows: r, aside: a } = withSchedule(stored, [t])
      expect(a).toEqual([])
      for (const i of r.filter((x) => !x.paid)) { checked++; expect(payChangesOthers(i, t, r)).toBe(false) }
    }
    expect(checked).toBeGreaterThan(2000)
  })
})

describe('either side alone is enough', () => {
  const only = (drop) => {
    const kept = STORED.filter((r) => r.id !== drop)
    ;({ rows, aside } = withSchedule(kept, templates))
    Object.assign(ctx.current, { instances: rows, offSchedule: aside })
  }
  it('a payment that would only stop November being counted opens the sheet', () => {
    only('water_2026-09')
    expect(payChangesOthers(byId('water_2026-12'), water, [...rows, ...aside])).toBe(true)
    const p = paths['Month, the card circle']()
    p.tap(byId('water_2026-12'), true)
    expect(setPaid).not.toHaveBeenCalled()
    expect(p.sheet()).toEqual([byId('water_2026-12')])
  })
  it('a payment that would only bring set-aside September back opens the sheet', () => {
    only('water_2026-11')
    expect(aside.map((r) => r.id)).toEqual(['water_2026-09'])
    expect(payChangesOthers(byId('water_2026-12'), water, [...rows, ...aside])).toBe(true)
    const p = paths['Month, the card circle']()
    p.tap(byId('water_2026-12'), true)
    expect(setPaid).not.toHaveBeenCalled()
    expect(p.sheet()).toEqual([byId('water_2026-12')])
  })
})
