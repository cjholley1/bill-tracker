// The write pass (lib/writePass) as the real DataProvider sends it, on the shared in-memory
// store (testing/fakeFirestore), which notes every batch it commits and every transaction
// attempt that ran to its end (testing/passLog). The database refuses any save without
// meta/writer, so these pin: every batch carries exactly one pass, last, however many
// batches a save is split into; every transaction that writes carries exactly one, staged
// after its own writes; one that only reads carries none; and a transaction the SDK runs
// again carries one per attempt. Made-up household.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
vi.mock('firebase/firestore', async () => (await import('../testing/fakeFirestore.js')).firestore)
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a, cb) => { cb({ uid: 'owner' }); return () => {} }, signOut: async () => {} }))
vi.mock('../firebase', () => ({ app: null, auth: {}, db: {}, isConfigured: true }))
vi.mock('./dates', async (orig) => ({ ...(await orig()), todayParts: () => ({ y: 2026, m: 12, day: 5 }) }))

const { mount } = await import('../testing/mountForm.js')
const { resetStore, storeDump, control } = await import('../testing/fakeFirestore.js')
const { entries, passesOf, dataOf, passProblems, SERVER_TS, PASS_PATH } = await import('../testing/passLog.js')
const { DataProvider, buildBatches } = await import('./DataContext.jsx')

const tpl = (key, name, extra = {}) => ({
  key, name, type: 'Expense', category: 'Bill', active: true, autopay: false, notes: '', dueLabel: '',
  dueDay: 20, dueDay2: null, frequency: 'monthly', nextDue: null, anchorDate: null, sortOrder: 1, amount: -90, ...extra,
})
const rowOf = (t, y, m, extra = {}) => ({
  templateKey: t.key, year: y, month: m, seq: 1, name: t.name, category: t.category, type: t.type,
  dueDay: t.dueDay, dueLabel: '', amount: t.amount, autopay: false, paid: false, userOverride: false, notes: '', estimated: false, ...extra,
})
const POWER = tpl('power', 'Power')
const idOf = (t, y, m) => `${t.key}_${y}-${String(m).padStart(2, '0')}`
// November and December 2026 are opened, so opening the app writes nothing.
const quietSeed = (templates = { power: POWER }) => ({
  templates,
  instances: Object.fromEntries(Object.values(templates).flatMap((t) => [[idOf(t, 2026, 11), rowOf(t, 2026, 11)], [idOf(t, 2026, 12), rowOf(t, 2026, 12)]])),
  properties: {}, missions: {},
  settings: { plan: { envelopes: [] }, prefs: { autoMarkAutopay: true } },
})

const flush = async () => { for (let k = 0; k < 30; k++) await new Promise((r) => setTimeout(r, 0)) }
let app
const ctx = () => app.tree.props.value
const start = async (seed = quietSeed()) => {
  resetStore(seed)
  app = mount(DataProvider, { children: null })
  await flush()
  expect(ctx().ready).toBe(true)
}
const past = (...months) => months.map((m) => ({ id: idOf(POWER, 2026, m), data: rowOf(POWER, 2026, m, { paid: true }) }))
const paths = (entry) => entry.writes.map((w) => w.path)

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

describe('every batch the provider commits', () => {
  it('opening a quiet ledger commits nothing, so nothing is sent for the pass to ride on', async () => {
    await start()
    expect(entries()).toEqual([])
    expect(JSON.parse(storeDump('meta'))).toEqual([])
  })

  it('a tick is one batch: the row, then the pass last, gen 1 and the server timestamp', async () => {
    await start()
    await ctx().setPaid(ctx().instances.find((i) => i.id === idOf(POWER, 2026, 12)), true)
    await flush()
    const batches = entries('batch')
    expect(batches).toHaveLength(1)
    expect(paths(batches[0])).toEqual([`instances/${idOf(POWER, 2026, 12)}`, PASS_PATH])
    expect(passesOf(batches[0])).toEqual([{ op: 'set', path: PASS_PATH, data: { gen: 1, at: SERVER_TS } }])
    expect(passProblems()).toEqual([])
  })

  it('the pass is stored like any document, and a dump of the whole store is still only household data', async () => {
    await start()
    const before = storeDump()
    await ctx().setPaid(ctx().instances.find((i) => i.id === idOf(POWER, 2026, 12)), true)
    await flush()
    expect(JSON.parse(storeDump('meta'))).toEqual([[PASS_PATH, { gen: 1, at: SERVER_TS }]])
    expect(storeDump()).not.toContain('meta/')
    expect(storeDump()).not.toBe(before) // the tick itself is household data and shows
  })

  it('one save split over several batches (a back-fill of 450 rows): each batch carries its own pass, last', async () => {
    // 150 monthly bills, last opened in August: September, October and November are filled in.
    const templates = Object.fromEntries(Array.from({ length: 150 }, (_, n) => {
      const t = tpl(`bill${String(n).padStart(3, '0')}`, `Bill ${n}`)
      return [t.key, t]
    }))
    const seed = quietSeed(templates)
    seed.instances = Object.fromEntries(Object.values(templates).map((t) => [idOf(t, 2026, 8), rowOf(t, 2026, 8)]))
    await start(seed)
    const batches = entries('batch')
    expect(batches.map((b) => dataOf(b).length)).toEqual([400, 50])
    for (const b of batches) {
      expect(passesOf(b)).toHaveLength(1)
      expect(b.writes[b.writes.length - 1].path).toBe(PASS_PATH)
      expect(passesOf(b)[0].data).toEqual({ gen: 1, at: SERVER_TS })
    }
    expect(new Set(batches.flatMap((b) => dataOf(b).map((w) => w.path))).size).toBe(450)
    expect(passProblems()).toEqual([])
  })

  it('buildBatches itself: the pass goes on each batch, at 400 writes, over it, and at none', async () => {
    const ops = (n) => Array.from({ length: n }, (_, k) => (b) => b.set({ kind: 'doc', name: 'instances', id: `r${k}`, path: `instances/r${k}` }, { k }))
    expect(buildBatches([])).toEqual([])
    for (const [n, sizes] of [[400, [400]], [401, [400, 1]], [950, [400, 400, 150]]]) {
      resetStore({})
      const batches = buildBatches(ops(n))
      await Promise.all(batches.map((b) => b.commit()))
      expect(entries('batch').map((b) => dataOf(b).length)).toEqual(sizes)
      expect(entries('batch').map((b) => passesOf(b).length)).toEqual(sizes.map(() => 1))
      expect(passProblems()).toEqual([])
    }
  })
})

describe('every transaction the provider runs', () => {
  it('one that writes carries the pass once, after its own writes', async () => {
    await start()
    const out = await ctx().addPastMonths(POWER, past(8, 9))
    await flush()
    expect(out.status).toBe('saved')
    const txs = entries('tx')
    expect(txs).toHaveLength(1)
    expect(paths(txs[0])).toEqual([`instances/${idOf(POWER, 2026, 8)}`, `instances/${idOf(POWER, 2026, 9)}`, PASS_PATH])
    expect(passesOf(txs[0])).toEqual([{ op: 'set', path: PASS_PATH, data: { gen: 1, at: SERVER_TS } }])
    expect(JSON.parse(storeDump('meta'))).toEqual([[PASS_PATH, { gen: 1, at: SERVER_TS }]])
    expect(passProblems()).toEqual([])
  })

  it('one that deletes carries it too: the Undo of that save', async () => {
    await start()
    await ctx().addPastMonths(POWER, past(8, 9))
    await flush()
    await ctx().undoAction.undo()
    await flush()
    const txs = entries('tx')
    expect(txs).toHaveLength(2)
    expect(txs[1].writes.map((w) => [w.op, w.path])).toEqual([
      ['delete', `instances/${idOf(POWER, 2026, 8)}`], ['delete', `instances/${idOf(POWER, 2026, 9)}`], ['set', PASS_PATH],
    ])
    expect(passProblems()).toEqual([])
  })

  it('one that only reads carries none: an Undo that finds the row changed deletes nothing and sends no pass', async () => {
    await start()
    await ctx().addPastMonths(POWER, past(8))
    await flush()
    const undo = ctx().undoAction.undo
    await ctx().setPaid(ctx().instances.find((i) => i.id === idOf(POWER, 2026, 8)), false) // changed since, so the Undo leaves it
    await flush()
    const txsBefore = entries('tx').length
    const passesBefore = entries().flatMap(passesOf).length
    await undo()
    await flush()
    const ran = entries('tx').slice(txsBefore)
    expect(ran).toHaveLength(1)
    expect(ran[0].writes).toEqual([])
    expect(entries().flatMap(passesOf)).toHaveLength(passesBefore)
    expect(storeDump('instances')).toContain(idOf(POWER, 2026, 8))
    expect(passProblems()).toEqual([])
  })

  it('one the SDK runs again carries one pass per attempt, not a growing count', async () => {
    await start()
    control.retryTx = 2 // the first two attempts are turned down after the update function ran
    const out = await ctx().addPastMonths(POWER, past(8, 9))
    await flush()
    expect(out).toMatchObject({ status: 'saved', written: [idOf(POWER, 2026, 8), idOf(POWER, 2026, 9)] })
    const txs = entries('tx')
    expect(txs).toHaveLength(3)
    for (const tx of txs) {
      expect(passesOf(tx)).toHaveLength(1)
      expect(dataOf(tx)).toHaveLength(2)
      expect(tx.writes[tx.writes.length - 1].path).toBe(PASS_PATH)
    }
    expect(entries().flatMap(passesOf)).toHaveLength(3)
    // Only the last attempt landed: each row once, the pass once.
    expect(JSON.parse(storeDump('instances')).filter(([p]) => p.includes('2026-08') || p.includes('2026-09'))).toHaveLength(2)
    expect(JSON.parse(storeDump('meta'))).toHaveLength(1)
    expect(passProblems()).toEqual([])
  })
})
