// Month's alert chips each open a sheet of exactly the rows they count. On 30 December the
// chips also count January's bills due in its first three days; while January is not opened
// those rows do not exist yet, so the sheet shows them read-only and says when they appear.
// Once January is opened they behave like any row. Opening the sheet writes nothing.
// Made-up household and figures.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
const clock = vi.hoisted(() => ({ today: { y: 2026, m: 12, day: 30 } }))
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current, DEFAULT_ENVELOPES: [] }))
vi.mock('../lib/useToday', () => ({ useToday: () => clock.today }))

const { mount } = await import('../testing/mountForm.js')
const { Month } = await import('../views/Month.jsx')
const { AlertChips, SummaryCard, alertText } = await import('./MonthTop.jsx')
const AS = await import('./AlertSheet.jsx').catch(() => ({}))
const { BillCard } = await import('./BillCard.jsx')
const { instanceId } = await import('../lib/frequency.js')
const { oneOffId } = await import('../lib/oneOff.js')

const T = (key, name, dueDay, amount, autopay) => ({ id: key, key, name, category: 'Elm Street', type: 'Expense', active: true,
  amount, dueDay, autopay, frequency: 'monthly' })
const MORTGAGE = T('elm-mortgage', 'Elm Street Mortgage', 1, -1850, true)   // January's, autopay, the 1st
const HOA = T('harbor-hoa', 'Harbor Flat HOA', 2, -210, false)              // January's, due the 2nd
const CARD = T('orchard-card', 'Orchard Rewards Card', 20, -96.5, false)    // December's, unpaid: overdue
const PROPANE = T('lake-propane', 'Lake Cabin Propane', 26, -140, true)     // December's autopay, unticked
const TEMPLATES = [MORTGAGE, HOA, CARD, PROPANE]
const row = (t, y, m, extra = {}) => ({ id: instanceId(t.key, y, m), templateKey: t.key, name: t.name, category: t.category, type: t.type,
  year: y, month: m, amount: t.amount, dueDay: t.dueDay, autopay: t.autopay, paid: false, notes: '', ...extra })
const DEC = [row(MORTGAGE, 2026, 12, { paid: true }), row(HOA, 2026, 12, { paid: true }), row(CARD, 2026, 12), row(PROPANE, 2026, 12)]
const JAN = [row(MORTGAGE, 2027, 1), row(HOA, 2027, 1)]

const store = new Map()
beforeEach(() => {
  store.clear()
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  globalThis.document = { body: { style: {} }, activeElement: null }
})
const use = (instances) => {
  ctx.current = { templates: TEMPLATES, instances, setPaid: vi.fn(), updateInstance: vi.fn(), deleteInstance: vi.fn(), addOneOff: vi.fn(),
    saveBalances: vi.fn(), needsReview: [], missions: [], undoAction: null, retireUndo: vi.fn(), prefs: {}, plan: null,
    templateFor: (k) => TEMPLATES.find((t) => t.key === k), effectiveAmount: (t) => t.amount, contributionKeys: new Set() }
  return ctx.current
}
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const ids = (rows) => rows.map((i) => i.id)
const month = () => mount(Month, { ym: { y: 2026, m: 12 }, setYm: vi.fn(), onEditTemplate: vi.fn(), onNeedsReview: vi.fn() })
const sheetOf = (s) => s.find((e) => e.type === AS.AlertSheet)

describe('the alert chips', () => {
  const alerts = { overdue: [DEC[2]], dueSoon: [JAN[1]], bank: [JAN[0]], confirm: [DEC[3]] }
  it('each chip is a 44 px tap that names its alert, drawn as before', () => {
    const onOpen = vi.fn()
    const s = mount(AlertChips, { alerts, onOpen })
    const taps = s.all((e) => e.type === 'button')
    expect(taps.map((b) => text(renderToStaticMarkup(b)))).toEqual(['⚠️ 1 OVERDUE', '🔔 1 DUE SOON', '🏦 $1,850 debits ≤3 days', '❓ 1 AUTOPAY TO CONFIRM'])
    for (const b of taps) expect(b.props.className.split(' ')).toEqual(expect.arrayContaining(['relative', '-mt-5', 'pt-5', '-mb-3.5', 'pb-3.5']))
    taps.forEach((b) => b.props.onClick())
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(['overdue', 'dueSoon', 'bank', 'confirm'])
  })
  it('chips on one line sit 6 px apart; wrapped lines 21 px, so each line is a 44 px tap', () => {
    const s = mount(AlertChips, { alerts, onOpen: vi.fn() })
    const row = s.all((e) => e.type === 'div' && /flex-wrap/.test(e.props.className || ''))
    expect(row).toHaveLength(1)
    const cls = row[0].props.className.split(' ')
    expect(cls).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'gap-x-1.5', 'gap-y-[21px]']))
    // nothing else sets the gap: one line stays as drawn before
    expect(cls.filter((c) => /^gap/.test(c))).toEqual(['gap-x-1.5', 'gap-y-[21px]'])
  })
  it('an alert with nothing in it draws no chip; none at all, no row of chips', () => {
    expect(mount(AlertChips, { alerts: { overdue: [], dueSoon: [], bank: [], confirm: [] }, onOpen: vi.fn() }).tree).toBe(null)
    const s = mount(AlertChips, { alerts: { overdue: [], dueSoon: [JAN[1]], bank: [], confirm: [] }, onOpen: vi.fn() })
    expect(s.all((e) => e.type === 'button')).toHaveLength(1)
  })
})

describe('on 30 December, January not opened', () => {
  it('each chip opens a sheet of exactly the rows it counts, titled as the chip reads', () => {
    use(DEC)
    const s = month()
    const card = s.find((e) => e.type === SummaryCard)
    expect(ids(card.props.alerts.overdue)).toEqual(['orchard-card_2026-12'])
    expect(ids(card.props.alerts.dueSoon)).toEqual(['harbor-hoa_2027-01'])
    expect(ids(card.props.alerts.bank)).toEqual(['elm-mortgage_2027-01'])
    expect(ids(card.props.alerts.confirm)).toEqual(['lake-propane_2026-12'])
    for (const kind of ['overdue', 'dueSoon', 'bank', 'confirm']) {
      s.find((e) => e.type === SummaryCard).props.onAlert(kind)
      const sh = sheetOf(s)
      expect(sh.props.open.kind).toBe(kind)
      expect(ids(sh.props.open.rows)).toEqual(ids(s.find((e) => e.type === SummaryCard).props.alerts[kind]))
      sh.props.onClose()
      expect(sheetOf(s).props.open).toBe(null)
    }
  })
  it('a January row is shown read-only, says when it appears, and nothing in the sheet can write', () => {
    const c = use(DEC)
    const open = { kind: 'dueSoon', rows: [{ ...JAN[1] }] }
    const sh = mount(AS.AlertSheet, { open, live: open.rows, today: clock.today, onClose: vi.fn(), onEdit: vi.fn() })
    expect(sh.all((e) => e.type === BillCard)).toHaveLength(0)
    const t = text(renderToStaticMarkup(sh.tree))
    expect(t).toContain('🔔 1 DUE SOON')
    expect(t).toContain('January 2027')
    expect(t).toContain('Harbor Flat HOA')
    expect(t).toContain('$210')
    expect(t).toContain('It appears in January 2027 once that month is opened.')
    expect(t).not.toMatch(/open month/i)
    // nothing to press but Done
    expect(sh.all((e) => e.type === 'button').map((b) => text(renderToStaticMarkup(b)))).toEqual([])
    for (const f of [c.setPaid, c.updateInstance, c.deleteInstance, c.addOneOff, c.saveBalances]) expect(f).not.toHaveBeenCalled()
  })
  it('the bank total in the title is the chip\'s, from the same rows', () => {
    use(DEC)
    const rows = [{ ...JAN[0] }, { ...JAN[0], id: 'x', amount: -12.5 }]
    const sh = mount(AS.AlertSheet, { open: { kind: 'bank', rows }, live: rows, today: clock.today, onClose: vi.fn(), onEdit: vi.fn() })
    const chip = mount(AlertChips, { alerts: { overdue: [], dueSoon: [], bank: rows, confirm: [] }, onOpen: vi.fn() })
    const chipText = text(renderToStaticMarkup(chip.all((e) => e.type === 'button')[0]))
    expect(chipText).toBe('🏦 $1,863 debits ≤3 days')
    expect(text(renderToStaticMarkup(sh.tree))).toContain(chipText)
  })
})

describe('on 30 December, January opened', () => {
  it('a January row behaves like any row: its circle ticks it, a tap opens its sheet', () => {
    const c = use([...DEC, ...JAN])
    const s = month()
    expect(ids(s.find((e) => e.type === SummaryCard).props.alerts.dueSoon)).toEqual(['harbor-hoa_2027-01'])
    s.find((e) => e.type === SummaryCard).props.onAlert('dueSoon')
    const onEdit = vi.fn()
    const sh = mount(AS.AlertSheet, { ...sheetOf(s).props, onEdit })
    const cards = sh.all((e) => e.type === BillCard)
    expect(cards).toHaveLength(1)
    expect(cards[0].props.inst).toBe(c.instances.find((i) => i.id === 'harbor-hoa_2027-01'))
    expect([cards[0].props.y, cards[0].props.m]).toEqual([2027, 1])
    cards[0].props.onTogglePaid(cards[0].props.inst, true)
    expect(c.setPaid).toHaveBeenCalledWith(cards[0].props.inst, true)
    cards[0].props.onOpen(cards[0].props.inst)
    expect(onEdit).toHaveBeenCalledWith(cards[0].props.inst)
    const t = text(renderToStaticMarkup(sh.tree))
    expect(t).toContain('January 2027')
    expect(t).not.toContain('once that month is opened')
  })
  it('a December row in the sheet is the month\'s own row, ticked and opened the same way', () => {
    const c = use([...DEC, ...JAN])
    const open = { kind: 'overdue', rows: [DEC[2]] }
    const sh = mount(AS.AlertSheet, { open, live: open.rows, today: clock.today, onClose: vi.fn(), onEdit: vi.fn() })
    const cards = sh.all((e) => e.type === BillCard)
    expect(cards.map((b) => b.props.inst)).toEqual([c.instances.find((i) => i.id === 'orchard-card_2026-12')])
    // A monthly bill: its tick pays at once, as every tick did (lib/tapPaid).
    cards[0].props.onTogglePaid(cards[0].props.inst, true)
    expect(c.setPaid.mock.calls).toEqual([[cards[0].props.inst, true]])
    expect(text(renderToStaticMarkup(sh.tree))).toContain('December 2026')
  })
})

describe('the sheet keeps its rows, as the missed sheet does', () => {
  it('a row ticked here stays (ticked) until Done; the title follows the chip', () => {
    const c = use([...DEC, ...JAN])
    const open = { kind: 'overdue', rows: [DEC[2]] }
    c.instances = c.instances.map((i) => (i.id === 'orchard-card_2026-12' ? { ...i, paid: true } : i))
    const sh = mount(AS.AlertSheet, { open, live: [], today: clock.today, onClose: vi.fn(), onEdit: vi.fn() })
    const cards = sh.all((e) => e.type === BillCard)
    expect(cards).toHaveLength(1)
    expect(cards[0].props.inst.paid).toBe(true)
    expect(text(renderToStaticMarkup(sh.tree))).toContain('All done here')
  })
  it('offers its own Undo for a change made since it opened, and not for an older one', () => {
    const c = use([...DEC, ...JAN])
    const open = { kind: 'overdue', rows: [DEC[2]] }
    c.undoAction = { label: 'Marked paid: Orchard Rewards Card', at: Date.now() + 60000, undo: vi.fn() }
    expect(text(renderToStaticMarkup(mount(AS.AlertSheet, { open, live: open.rows, today: clock.today, onClose: vi.fn(), onEdit: vi.fn() }).tree)))
      .toContain('Marked paid: Orchard Rewards Card')
    c.undoAction = { label: 'Marked paid: Orchard Rewards Card', at: 0, undo: vi.fn() }
    expect(text(renderToStaticMarkup(mount(AS.AlertSheet, { open, live: open.rows, today: clock.today, onClose: vi.fn(), onEdit: vi.fn() }).tree)))
      .not.toContain('Marked paid')
  })
  it('closed, it draws nothing', () => {
    use(DEC)
    expect(mount(AS.AlertSheet, { open: null, live: [], today: clock.today, onClose: vi.fn(), onEdit: vi.fn() }).tree?.props?.open ?? false).toBe(false)
  })
})

describe('a row that goes away while the sheet is open', () => {
  const ONE = (y, m, stamp, name) => ({ id: oneOffId(y, m, stamp), templateKey: null, adhoc: true, userOverride: true, name, category: 'Elm Street',
    type: 'Expense', year: y, month: m, seq: 99, amount: -64, dueDay: 10, autopay: false, paid: false, notes: '' })
  const GATE = ONE(2026, 12, '17', 'Garden Gate')
  const props = (open, live = open.rows) => ({ open, live, today: clock.today, onClose: vi.fn(), onEdit: vi.fn() })
  const listed = (s) => s.all((e) => e.type === BillCard).map((b) => b.props.inst.id)
  const heads = (s) => s.all((e) => e.type === 'div' && /uppercase/.test(e.props.className || '')).map((e) => text(renderToStaticMarkup(e)))
  it('a row of an open month is not listed while it is missing, and comes back in place', () => {
    const c = use([...DEC, GATE])
    const open = { kind: 'overdue', rows: [GATE, DEC[2]] }
    c.instances = DEC // deleted from its row sheet over this one, or on another device
    const gone = mount(AS.AlertSheet, props(open, [DEC[2]]))
    expect(listed(gone)).toEqual(['orchard-card_2026-12'])
    const t = text(renderToStaticMarkup(gone.tree))
    expect(t).not.toContain('Garden Gate')
    expect(t).not.toContain('once that month is opened')
    c.instances = [...DEC, GATE] // the sheet's Undo puts it back
    expect(listed(mount(AS.AlertSheet, props(open)))).toEqual([GATE.id, 'orchard-card_2026-12'])
  })
  it('a January row gone from an opened January is listed as the chip stands it in again, with no row yet', () => {
    const c = use([...DEC, ...JAN])
    const open = { kind: 'dueSoon', rows: [JAN[1]] }
    // the chip stands in a row for a bill with none in January, under the same id
    c.instances = [...DEC, JAN[0]]
    const s = mount(AS.AlertSheet, props(open, [{ ...JAN[1] }]))
    expect(listed(s)).toEqual([])
    expect(heads(s)).toEqual(['January 2027'])
    const t = text(renderToStaticMarkup(s.tree))
    expect(t).toContain('Harbor Flat HOA Due 2 January No row yet in January 2027.')
    expect(t).not.toContain('once that month is opened')
  })
  it('a one-off gone from a month with no other row is not said to appear', () => {
    const LATE = ONE(2027, 1, '23', 'Harbor Flat Locksmith')
    const c = use([...DEC, LATE])
    c.instances = DEC
    const s = mount(AS.AlertSheet, props({ kind: 'dueSoon', rows: [LATE] }, []))
    expect(text(renderToStaticMarkup(s.tree))).not.toContain('Harbor Flat Locksmith')
  })
  it('a row not opened yet is shown as the chip counts it now', () => {
    use(DEC)
    // its bill moved to the 3rd (on another device) while the sheet was open
    const s = mount(AS.AlertSheet, props({ kind: 'dueSoon', rows: [{ ...JAN[1] }] }, [{ ...JAN[1], dueDay: 3 }]))
    expect(text(renderToStaticMarkup(s.tree))).toContain('Harbor Flat HOA Due 3 January It appears')
  })
  it('a row not opened yet stays while the chip still counts it, and goes when it does not', () => {
    use(DEC)
    const open = { kind: 'dueSoon', rows: [{ ...JAN[1] }] }
    expect(text(renderToStaticMarkup(mount(AS.AlertSheet, props(open)).tree))).toContain('It appears in January 2027 once that month is opened.')
    // made dormant on another device: January will not have it
    const s = mount(AS.AlertSheet, props(open, []))
    expect(text(renderToStaticMarkup(s.tree))).not.toContain('Harbor Flat HOA')
    expect(heads(s)).toEqual([])
  })
})

describe('the sheet lists what the chip counts', () => {
  const listedIds = (sh) => sh.all((e) => e.type === BillCard || e.type?.name === 'StandIn').map((e) => (e.props.inst || e.props.row).id)
  // The chip tapped with `before`; the sheet seen with `after` (a change while it is open).
  const agree = (kind, before, after = before) => {
    use(before)
    const s1 = month()
    s1.find((e) => e.type === SummaryCard).props.onAlert(kind)
    const open = sheetOf(s1).props.open
    use(after)
    const counted = month().find((e) => e.type === SummaryCard).props.alerts[kind]
    const sh = mount(AS.AlertSheet, { open, live: counted, today: clock.today, onClose: vi.fn(), onEdit: vi.fn() })
    return { counted: ids(counted).sort(), listed: listedIds(sh).sort(), text: text(renderToStaticMarkup(sh.tree)), title: sh.tree.props.title, chip: alertText(kind, counted) }
  }
  const JAN_NO_HOA = [JAN[0]], JAN_NO_MORTGAGE = [JAN[1]]
  for (const [name, kind, before, after, line] of [
    ['January not opened', 'dueSoon', DEC, DEC, 'It appears in January 2027 once that month is opened.'],
    ['January opened fully', 'dueSoon', [...DEC, ...JAN], [...DEC, ...JAN], null],
    ['January opened without the HOA\'s row', 'dueSoon', [...DEC, ...JAN_NO_HOA], [...DEC, ...JAN_NO_HOA], 'No row yet in January 2027.'],
    ['January opened without the mortgage\'s row (bank)', 'bank', [...DEC, ...JAN_NO_MORTGAGE], [...DEC, ...JAN_NO_MORTGAGE], 'No row yet in January 2027.'],
    ['the HOA\'s January row deleted while the sheet is open', 'dueSoon', [...DEC, ...JAN], [...DEC, ...JAN_NO_HOA], 'No row yet in January 2027.'],
    ['January opened on another device while the sheet is open', 'dueSoon', DEC, [...DEC, ...JAN], null],
    ['January opened on another device without the mortgage (bank)', 'bank', DEC, [...DEC, ...JAN_NO_MORTGAGE], 'No row yet in January 2027.'],
  ]) {
    it(`${name}: the rows listed are the rows counted`, () => {
      const r = agree(kind, before, after)
      expect(r.counted.length).toBeGreaterThan(0)
      expect(r.listed).toEqual(r.counted)
      expect(r.title).toBe(r.chip)
      if (line) expect(r.text).toContain(line)
      else expect(r.text).not.toMatch(/No row yet|once that month is opened/)
      if (line && line.startsWith('No row')) expect(r.text).not.toContain('once that month is opened')
    })
  }
})

describe('the title over rows still unpaid', () => {
  const props = (open, live) => ({ open, live, today: clock.today, onClose: vi.fn(), onEdit: vi.fn() })
  const titleOf = (open, live) => mount(AS.AlertSheet, props(open, live)).tree.props.title
  it('past midnight into January, the December rows it lists are not "all done"', () => {
    const c = use([...DEC, ...JAN])
    const open = { kind: 'overdue', rows: [DEC[2], DEC[3]] }
    // 1 January: the chip counts January's overdue rows, and there are none
    expect(titleOf(open, [])).toBe('2 still unpaid')
    c.instances = c.instances.map((i) => (i.id === DEC[2].id ? { ...i, paid: true } : i))
    expect(titleOf(open, [])).toBe('1 still unpaid')
    c.instances = c.instances.map((i) => (i.id === DEC[3].id ? { ...i, onCard: { name: 'Orchard Rewards Card' } } : i))
    expect(titleOf(open, [])).toBe('All done here')
  })
  it('a row that became a refund, or a $0 row, is not a bill still unpaid', () => {
    const c = use([...DEC, ...JAN])
    const open = { kind: 'overdue', rows: [DEC[2], DEC[3]] }
    c.instances = c.instances.map((i) => (i.id === DEC[2].id ? { ...i, paid: true } : i.id === DEC[3].id ? { ...i, isCredit: true, amount: 134.3 } : i))
    expect(titleOf(open, [])).toBe('All done here')
    c.instances = c.instances.map((i) => (i.id === DEC[3].id ? { ...i, isCredit: false, amount: 0 } : i))
    expect(titleOf(open, [])).toBe('All done here')
  })
  it('a savings contribution still unpaid counts as Month reads it; another transfer does not', () => {
    const SAVE = { id: 'larkspur-save_2026-12', templateKey: 'larkspur-save', name: 'Larkspur Savings', category: 'Savings', type: 'Transfer',
      year: 2026, month: 12, amount: -300, dueDay: 5, autopay: true, paid: false, userOverride: true, notes: '' }
    const MOVE = { ...SAVE, id: 'cedar-move_2026-12', templateKey: 'cedar-move', name: 'Cedar Checking Move' }
    const c = use([...DEC, ...JAN, SAVE, MOVE])
    c.contributionKeys = new Set(['larkspur-save'])
    // the confirm sheet left open past midnight: the chip is gone
    expect(titleOf({ kind: 'confirm', rows: [SAVE] }, [])).toBe('1 still unpaid')
    // a transfer that is not a contribution is not a bill on Month either
    expect(titleOf({ kind: 'confirm', rows: [MOVE] }, [])).toBe('All done here')
    // a contribution ticked is done
    c.instances = c.instances.map((i) => (i.id === SAVE.id ? { ...i, paid: true } : i))
    expect(titleOf({ kind: 'confirm', rows: [SAVE] }, [])).toBe('All done here')
  })
  it('a row no longer listed is not counted', () => {
    const c = use([...DEC, ...JAN])
    c.instances = c.instances.filter((i) => i.id !== DEC[3].id)
    expect(titleOf({ kind: 'overdue', rows: [DEC[2], DEC[3]] }, [])).toBe('1 still unpaid')
  })
  it('while the chip shows, the title is the chip', () => {
    use([...DEC, ...JAN])
    const open = { kind: 'overdue', rows: [DEC[2], DEC[3]] }
    expect(titleOf(open, [DEC[2]])).toBe('⚠️ 1 OVERDUE')
  })
})

describe('what the sheet draws, line by line', () => {
  const sheet = (rows, extra = {}) => mount(AS.AlertSheet, { open: { kind: 'dueSoon', rows }, live: rows, today: clock.today, onClose: vi.fn(), onEdit: vi.fn(), ...extra })
  const heads = (s) => s.all((e) => e.type === 'div' && /uppercase/.test(e.props.className || '')).map((e) => text(renderToStaticMarkup(e)))
  const NOV = row(CARD, 2026, 11), DEC2 = row(HOA, 2026, 12)
  it('rows come by month, earliest first, each month once', () => {
    use([...DEC, ...JAN, NOV, DEC2])
    const s = sheet([JAN[1], DEC[2], NOV, DEC2])
    expect(heads(s)).toEqual(['November 2026', 'December 2026', 'January 2027'])
    expect(s.all((e) => e.type === BillCard).map((b) => b.props.inst.id)).toEqual(['orchard-card_2026-11', 'orchard-card_2026-12', 'harbor-hoa_2026-12', 'harbor-hoa_2027-01'])
  })
  it('says how to tick only when a row can be ticked, a month with both kinds of row included', () => {
    const HINT = "Tick the circle once it's paid. Tap a bill to change it."
    const hint = (s) => s.all((e) => e.type === 'p' && e.props.children === HINT).length
    use(DEC)
    expect(hint(sheet([JAN[1], JAN[0]]))).toBe(0)
    // December's own row, and January's not opened yet
    expect(hint(sheet([DEC[2], JAN[1]]))).toBe(1)
    use([...DEC, JAN[0]])
    expect(hint(sheet([JAN[0]]))).toBe(1)
    // A January holding only a one-off is not opened (the app would still fill it in): the
    // one-off is a row to tick, and a bill's stand-in beside it still says when it appears.
    const LOCK = { id: oneOffId(2027, 1, '41'), templateKey: null, adhoc: true, userOverride: true, name: 'Harbor Flat Locksmith', category: 'Elm Street',
      type: 'Expense', year: 2027, month: 1, seq: 99, amount: -80, dueDay: 2, autopay: false, paid: false, notes: '' }
    use([...DEC, LOCK])
    const s = sheet([LOCK, JAN[1]])
    expect(hint(s)).toBe(1)
    expect(s.all((e) => e.type === BillCard).map((b) => b.props.inst.id)).toEqual([LOCK.id])
    expect(text(renderToStaticMarkup(s.tree))).toContain('Harbor Flat HOA Due 2 January It appears in January 2027 once that month is opened.')
  })
  it('a row not opened yet says its day, and autopay only for an autopay', () => {
    use(DEC)
    const t = text(renderToStaticMarkup(sheet([JAN[1], JAN[0], { ...JAN[1], id: 'noday', name: 'Cloudlocker Storage', dueDay: null }]).tree))
    expect(t).toContain('Harbor Flat HOA Due 2 January It appears')
    expect(t).toContain('Elm Street Mortgage Due 1 January, autopay It appears')
    expect(t).toContain('Cloudlocker Storage It appears')
    // the figure as a bill's figure is shown everywhere: what it costs, never "-$1,850"
    expect(t).toContain('$1,850')
    expect(t).not.toContain('-$')
  })
  it('offers Undo for a change made the moment it opened', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 30, 10))
    try {
      const c = use([...DEC, ...JAN])
      c.undoAction = { label: 'Marked paid: Orchard Rewards Card', at: Date.now(), undo: vi.fn() }
      expect(text(renderToStaticMarkup(sheet([DEC[2]]).tree))).toContain('Marked paid: Orchard Rewards Card')
    } finally { vi.useRealTimers() }
  })
})

describe('when a chip shows', () => {
  it('the bank chip shows for any debit above $0, even under a dollar; the others for any row', () => {
    const none = { overdue: [], dueSoon: [], bank: [], confirm: [] }
    const chipsOf = (alerts) => mount(AlertChips, { alerts: { ...none, ...alerts }, onOpen: vi.fn() }).all((e) => e.type === 'button').map((b) => text(renderToStaticMarkup(b)))
    expect(chipsOf({ bank: [{ ...JAN[0], amount: -0.5 }] })).toEqual(['🏦 $1 debits ≤3 days'])
    expect(chipsOf({ bank: [{ ...JAN[0], amount: 0 }] })).toEqual([])
    expect(chipsOf({ overdue: [{ ...DEC[2], amount: 0 }] })).toEqual(['⚠️ 1 OVERDUE'])
  })
})

describe("Month's wiring of the sheet", () => {
  it('the sheet hears what the chip counts now, and a tap on a row opens that row\'s own sheet', async () => {
    const { EditInstanceSheet } = await import('./EditInstanceSheet.jsx')
    use([...DEC, ...JAN])
    const s = month()
    s.find((e) => e.type === SummaryCard).props.onAlert('dueSoon')
    expect(ids(sheetOf(s).props.live)).toEqual(['harbor-hoa_2027-01'])
    expect(sheetOf(s).props.today).toBe(clock.today)
    const jan = ctx.current.instances.find((i) => i.id === 'harbor-hoa_2027-01')
    sheetOf(s).props.onEdit(jan)
    expect(s.find((e) => e.type === EditInstanceSheet).props.inst).toBe(jan)
  })
  it('each drawn chip lies over any other chip\'s reach', () => {
    const s = mount(AlertChips, { alerts: { overdue: [DEC[2]], dueSoon: [JAN[1]], bank: [], confirm: [] }, onOpen: vi.fn() })
    const chip = (b) => [b.props.children].flat().find((c) => c && c.props && 'tone' in c.props)
    const taps = s.all((e) => e.type === 'button')
    expect(taps).toHaveLength(2)
    for (const b of taps) expect(chip(b).props.className.split(' ')).toEqual(['relative', 'z-[1]'])
  })
})

describe('the summary card', () => {
  it('hands its chips the way to open their rows', () => {
    const onAlert = vi.fn()
    const s = mount(SummaryCard, { prog: { totalAmt: 0, paidAmt: 0, remainingAmt: 0, paidCount: 0, count: 0 }, rel: 0, figures: [], onAlert,
      alerts: { overdue: [DEC[2]], dueSoon: [], bank: [], confirm: [] } })
    expect(s.find((e) => e.type === AlertChips).props.onOpen).toBe(onAlert)
  })
})
