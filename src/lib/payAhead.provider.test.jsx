// Paying ahead from the Yearly Matrix, run through the real DataProvider on an
// in-memory store: the rows it writes are the rows opening the month writes,
// so "pay ahead, then open the month" leaves the database byte-identical to
// "open the month, then tick". Today is pinned to 5 Dec 2026; January 2027 is
// a month nobody has opened.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
vi.mock('firebase/firestore', async () => (await import('../testing/fakeFirestore.js')).firestore)
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a, cb) => { cb({ uid: 'owner' }); return () => {} }, signOut: async () => {} }))
vi.mock('../firebase', () => ({ app: null, auth: {}, db: {}, isConfigured: true }))
vi.mock('./dates', async (orig) => ({ ...(await orig()), todayParts: () => ({ y: 2026, m: 12, day: 5 }) }))

const { mount } = await import('../testing/mountForm.js')
const { resetStore, storeDump } = await import('../testing/fakeFirestore.js')
const { expectPassesRight } = await import('../testing/passLog.js')
const { DataProvider } = await import('./DataContext.jsx')

const tpl = (key, name, type, extra) => ({
  key, name, type, category: type === 'Transfer' ? 'Transfer' : type === 'Income' ? 'Income' : 'Bill',
  active: true, autopay: false, notes: '', dueLabel: '', dueDay: null, dueDay2: null,
  frequency: 'monthly', nextDue: null, anchorDate: null, sortOrder: 1, amount: 0, ...extra,
})
const TEMPLATES = {
  power: tpl('power', 'Power', 'Expense', { dueDay: 20, amount: -90 }),
  insure: tpl('insure', 'House cover', 'Expense', { dueDay: 10, amount: -300, frequency: 'quarterly', nextDue: { year: 2027, month: 1 } }),
  save: tpl('save', 'Monthly save', 'Transfer', { dueDay: 2, amount: -500, savingsContribution: true }),
  sweep: tpl('sweep', 'Yard help', 'Expense', { amount: -40, frequency: 'biweekly', anchorDate: '2026-12-04' }),
  wage: tpl('wage', 'Pay', 'Income', { dueDay: 1, amount: 3000 }),
  chk: tpl('chk', 'Everyday account', 'Balance', { accountKind: 'checking' }),
  nest: tpl('nest', 'Rainy day account', 'Balance', { accountKind: 'savings' }),
  card: tpl('card', 'Blue card', 'Expense', { category: 'Credit Card', dueDay: 25, amount: -300 }),
  tunes: tpl('tunes', 'Song service', 'Expense', { dueDay: 14, amount: -11, paidWith: { card: 'card' } }),
}
const row = (t, m, extra = {}) => ({
  templateKey: t.key, year: 2026, month: m, seq: 1, name: t.name, category: t.category, type: t.type,
  dueDay: t.dueDay, dueLabel: '', amount: t.amount, autopay: false, paid: true, userOverride: true, notes: '', estimated: false, ...extra,
})
// December 2026 is opened and settled.
const DECEMBER = {
  'power_2026-12': row(TEMPLATES.power, 12),
  'save_2026-12': row(TEMPLATES.save, 12),
  'sweep_2026-12': row(TEMPLATES.sweep, 12, { dueDay: 4 }),
  'sweep_2026-12_2': row(TEMPLATES.sweep, 12, { dueDay: 18, seq: 2 }),
  'wage_2026-12': row(TEMPLATES.wage, 12),
  'chk_2026-12': row(TEMPLATES.chk, 12, { amount: 2500, paid: false, userOverride: false }),
  'nest_2026-12': row(TEMPLATES.nest, 12, { amount: 8000, paid: false, userOverride: false }),
  'card_2026-12': row(TEMPLATES.card, 12),
  'tunes_2026-12': row(TEMPLATES.tunes, 12),
}
const SEED = {
  templates: TEMPLATES, instances: DECEMBER, properties: {}, missions: {},
  settings: { plan: { envelopes: [] }, prefs: { autoMarkAutopay: true } },
}

const flush = async () => { for (let k = 0; k < 30; k++) await new Promise((r) => setTimeout(r, 0)) }
let app
const ctx = () => app.tree.props.value
const bill = (key) => ctx().templates.find((t) => t.key === key)
const rowOf = (id) => ctx().instances.find((i) => i.id === id)
const JAN = { y: 2027, m: 1 }

beforeEach(async () => {
  resetStore(SEED)
  app = mount(DataProvider, { children: null })
  await flush()
  expect(ctx().ready).toBe(true)
})
// Every save in a test carried the write pass (lib/writePass), last in its batch.
afterEach(() => expectPassesRight())

// Open a month the way the Month screen does, then tick rows the way a tap does.
async function openThenTick(months, ids) {
  for (const { y, m } of months) { await ctx().materializeMonth(y, m); await flush() }
  for (const id of ids) { await ctx().setPaid(rowOf(id), true); await flush() }
}
// Pay each bill ahead from the Matrix, then open the months.
async function payThenOpen(picks, months) {
  for (const [key, ms] of picks) { await ctx().payAhead(bill(key), ms); await flush() }
  for (const { y, m } of months) { await ctx().materializeMonth(y, m); await flush() }
}
async function both(picks, months, ids) {
  await openThenTick(months, ids)
  const opened = storeDump()
  resetStore(SEED); app = mount(DataProvider, { children: null }); await flush()
  await payThenOpen(picks, months)
  return [opened, storeDump()]
}

describe('paying ahead from the Matrix', () => {
  it('starts from the ledger as seeded: loading it writes nothing', async () => {
    resetStore(SEED)
    const seeded = storeDump()
    app = mount(DataProvider, { children: null })
    await flush()
    expect(ctx().ready).toBe(true)
    expect(storeDump()).toBe(seeded)
  })

  it('pay ahead then open January = open January then tick: a monthly bill, the contribution, a quarterly bill', async () => {
    const [opened, paid] = await both(
      [['power', [JAN]], ['save', [JAN]], ['insure', [JAN]]],
      [JAN],
      ['power_2027-01', 'save_2027-01', 'insure_2027-01'])
    expect(paid).toBe(opened)
    // Opened once: one row each, still ticked; the quarterly bill's next due date moved on.
    expect(ctx().instances.filter((i) => i.templateKey === 'power' && i.year === 2027).map((i) => [i.id, i.paid]))
      .toEqual([['power_2027-01', true]])
    expect(rowOf('save_2027-01')).toMatchObject({ amount: -500, paid: true, userOverride: true, type: 'Transfer' })
    expect(bill('insure').nextDue).toEqual({ year: 2027, month: 4 })
  })

  it('a bill paid with a card: the row opening the month writes, ticked; the card is read, never stored', async () => {
    const [opened, paid] = await both([['tunes', [JAN]]], [JAN], ['tunes_2027-01'])
    expect(paid).toBe(opened)
    expect(rowOf('tunes_2027-01')).toMatchObject({ paid: true, onCard: { key: 'card', name: 'Blue card' } })
    expect(paid).not.toContain('onCard')
  })

  it('every occurrence of an every-two-weeks bill: the same ids and days as opening the month', async () => {
    const [opened, paid] = await both([['sweep', [JAN]]], [JAN], ['sweep_2027-01', 'sweep_2027-01_2', 'sweep_2027-01_3'])
    expect(paid).toBe(opened)
    expect(ctx().instances.filter((i) => i.templateKey === 'sweep' && i.year === 2027).map((i) => [i.id, i.dueDay, i.paid]))
      .toEqual([['sweep_2027-01', 1, true], ['sweep_2027-01_2', 15, true], ['sweep_2027-01_3', 29, true]])
  })

  it('several months at once, a quarterly bill: January and April, the date moving on with each tick', async () => {
    const APR = { y: 2027, m: 4 }
    const [opened, paid] = await both([['insure', [APR, JAN]]], [JAN, APR], ['insure_2027-01', 'insure_2027-04'])
    expect(paid).toBe(opened)
    expect(bill('insure').nextDue).toEqual({ year: 2027, month: 7 })
  })

  it('a later month bill-by-bill: paying ahead never writes the rest of the month', async () => {
    await ctx().payAhead(bill('power'), [{ y: 2027, m: 2 }])
    await flush()
    expect(ctx().instances.filter((i) => i.year === 2027).map((i) => i.id)).toEqual(['power_2027-02'])
  })

  it('a month already opened: nothing is written over, nothing is added', async () => {
    await ctx().materializeMonth(2027, 1); await flush()
    const opened = storeDump()
    const undoBefore = ctx().undoAction
    expect(await ctx().payAhead(bill('power'), [JAN])).toBe(0)
    await flush()
    expect(storeDump()).toBe(opened)
    expect(ctx().undoAction).toBe(undoBefore)                    // nothing paid: no Undo offered
  })

  it('a past month or one past the limit is never written', async () => {
    const before = storeDump()
    expect(await ctx().payAhead(bill('power'), [{ y: 2026, m: 11 }, { y: 2028, m: 7 }])).toBe(0)
    await flush()
    expect(storeDump()).toBe(before)
  })

  it('opening a month stops at the same limit: June 2028 opens, July 2028 does not', async () => {
    await ctx().materializeMonth(2028, 7); await flush()
    expect(ctx().instances.some((i) => i.year === 2028)).toBe(false)
    await ctx().materializeMonth(2028, 6); await flush()
    expect(ctx().instances.filter((i) => i.year === 2028 && i.month === 6).map((i) => i.templateKey)).toContain('power')
  })

  it('Undo takes the rows away again and puts the next due date back', async () => {
    const before = storeDump()
    await ctx().payAhead(bill('insure'), [JAN, { y: 2027, m: 4 }])
    await flush()
    expect(ctx().undoAction.label).toBe('Paid ahead: House cover (2)')
    expect(rowOf('insure_2027-04')).toMatchObject({ paid: true })
    await ctx().undoAction.undo()
    await flush()
    expect(storeDump()).toBe(before)
  })

  it('un-ticking a row paid ahead puts the quarterly date back, as un-ticking a tap does', async () => {
    await ctx().payAhead(bill('insure'), [JAN])
    await flush()
    await ctx().setPaid(rowOf('insure_2027-01'), false)
    await flush()
    expect(bill('insure').nextDue).toEqual({ year: 2027, month: 1 })
    expect(rowOf('insure_2027-01')).toMatchObject({ paid: false, userOverride: true })
  })
})
