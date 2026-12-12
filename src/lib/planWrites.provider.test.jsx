// The Spending Plan's writes, run through the real DataProvider on an in-memory
// store: one write per call, handed over and not waited for; an Undo offered at
// once that puts the database back byte for byte; a refusal said in the offline
// branch's words, its Undo withdrawn, and the screen told so it can drop what
// it showed ahead of the store. Made-up household.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
// The in-memory store, with two switches a test can throw: the next commit is
// refused by the server, or a batch will not even take a write (it fails on
// this phone, before anything is sent); and the plan read from the phone's own
// copy rather than from the server. The store's batch replaces a document on
// every set; a set with { merge: true } is given the real one's meaning here
// (the fields named change, the rest stay), which the plan's writes rely on.
const sw = vi.hoisted(() => ({ refuse: null, refuseNext: 0, breakSet: false, planFromCache: false, planDelay: 0, commits: 0 }))
vi.mock('firebase/firestore', async () => {
  const fake = await import('../testing/fakeFirestore.js')
  const f = fake.firestore
  const DELETE = f.deleteField()
  const stored = (ref) => JSON.parse(fake.storeDump(ref.name)).some(([p]) => p === ref.path)
  return {
    ...f,
    writeBatch() {
      const b = f.writeBatch()
      const set = b.set
      b.set = (ref, data, opts) => {
        if (sw.breakSet) throw new Error('bad data')
        if (!opts?.merge) return set(ref, data)
        if (stored(ref)) return b.update(ref, data)
        return set(ref, Object.fromEntries(Object.entries(data).filter(([, v]) => v !== DELETE)))
      }
      const commit = b.commit
      b.commit = async () => {
        sw.commits++
        if (sw.refuse) { const e = sw.refuse; sw.refuse = null; throw e }
        if (sw.refuseNext > 0) { sw.refuseNext--; throw Object.assign(new Error('no'), { code: 'permission-denied' }) }
        return commit()
      }
      return b
    },
    onSnapshot(ref, a, b) {
      if (ref.path !== 'settings/plan') return f.onSnapshot(ref, a, b)
      const onNext = typeof a === 'function' ? a : b
      // planDelay: the plan listener hears each change this many ms late, as a
      // phone's does when the page is busy; a tap can come in between.
      const hear = (snap) => onNext(sw.planFromCache ? { ...snap, metadata: { ...snap.metadata, fromCache: true } } : snap)
      const wrap = (snap) => (sw.planDelay ? setTimeout(() => hear(snap), sw.planDelay) : hear(snap))
      return typeof a === 'function' ? f.onSnapshot(ref, wrap) : f.onSnapshot(ref, a, wrap)
    },
  }
})
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a, cb) => { cb({ uid: 'owner' }); return () => {} }, signOut: async () => {} }))
vi.mock('../firebase', () => ({ app: null, auth: {}, db: {}, isConfigured: true }))
vi.mock('./dates', async (orig) => ({ ...(await orig()), todayParts: () => ({ y: 2026, m: 12, day: 5 }) }))

const { mount } = await import('../testing/mountForm.js')
const { resetStore, storeDump } = await import('../testing/fakeFirestore.js')
const { expectPassesRight } = await import('../testing/passLog.js')
const { DataProvider, DEFAULT_ENVELOPES } = await import('./DataContext.jsx')

const ENV = [{ id: 'groc', name: 'Groceries', pct: 30 }, { id: 'gas', name: 'Gasoline', pct: 10 }]
const seed = (plan) => ({
  templates: {}, instances: {}, properties: {}, missions: {},
  settings: { prefs: { autoMarkAutopay: true }, ...(plan ? { plan } : {}) },
})
const flush = async () => { for (let k = 0; k < 30; k++) await new Promise((r) => setTimeout(r, 0)) }
let app
const ctx = () => app.tree.props.value
const start = async (plan) => {
  resetStore(seed(plan))
  app = mount(DataProvider, { children: null })
  await flush()
  expect(ctx().ready).toBe(true)
}
const planDump = () => storeDump('settings')
const refused = () => Object.assign(new Error('no'), { code: 'permission-denied' })

beforeEach(() => {
  Object.assign(sw, { refuse: null, refuseNext: 0, breakSet: false, planFromCache: false, planDelay: 0, commits: 0 })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
// Every save in a test carried the write pass (lib/writePass), last in its batch.
afterEach(() => expectPassesRight())

describe('a plan change with Undo', () => {
  it('a delete: one write, handed over and not waited for, Undo at once; Undo puts the plan back byte for byte', async () => {
    await start({ envelopes: ENV })
    const before = planDump()
    expect(ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline')).toBeUndefined()
    expect(ctx().undoAction).toMatchObject({ label: 'Deleted: Gasoline' })
    await flush()
    expect(sw.commits).toBe(1)
    expect(ctx().plan.envelopes).toEqual([ENV[0]])
    ctx().undoAction.undo()
    await flush()
    expect(sw.commits).toBe(2)
    expect(planDump()).toBe(before)
  })
  it('a reset with no plan stored yet changes nothing, so sends nothing and offers no Undo', async () => {
    await start(null)
    const before = planDump()
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES }, 'Envelopes reset to the defaults')
    await flush()
    expect(sw.commits).toBe(0)
    expect(ctx().undoAction).toBe(null)
    expect(planDump()).toBe(before)
  })
  it('a delete with no plan stored yet: Undo removes the document again', async () => {
    await start(null)
    const before = planDump()
    expect(before).not.toContain('settings/plan')
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(1) }, `Deleted: ${DEFAULT_ENVELOPES[0].name}`)
    await flush()
    expect(planDump()).toContain('settings/plan')
    ctx().undoAction.undo()
    await flush()
    expect(planDump()).toBe(before)
  })
  it('a plan with fields of its own: only what changed is put back, the rest untouched', async () => {
    await start({ envelopes: ENV, note: 'kept' })
    const before = planDump()
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES }, 'Envelopes reset to the defaults')
    await flush()
    expect(ctx().plan).toEqual({ envelopes: DEFAULT_ENVELOPES, note: 'kept' })
    ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(before)
  })
  it('a plan stored without envelopes: Undo takes the field away again, never stores it empty', async () => {
    await start({ note: 'kept' })
    const before = planDump()
    ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline')
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(before)
  })
  it('read only from this phone\'s copy, a missing plan is not removed on Undo: the shown envelopes go back', async () => {
    await start(null)
    sw.planFromCache = true
    ctx().savePrefs({ autoMarkAutopay: true }); await flush()          // any change: the plan is heard again, from the copy
    ctx().savePlanUndoable({ envelopes: [DEFAULT_ENVELOPES[0]] }, `Deleted: ${DEFAULT_ENVELOPES[1].name}`)
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(JSON.parse(planDump()).find(([p]) => p === 'settings/plan')?.[1]).toEqual({ envelopes: DEFAULT_ENVELOPES })
  })
  it('a `before` given is what Undo writes back (names typed before a delete stay)', async () => {
    await start({ envelopes: ENV })
    const renamed = { ...ENV[0], name: 'Food' }
    ctx().savePlanUndoable({ envelopes: [renamed] }, 'Deleted: Gasoline', { envelopes: [renamed, ENV[1]] })
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(ctx().plan.envelopes).toEqual([renamed, ENV[1]])
  })
  it('refused by the server: its Undo goes, the screen says so in the offline branch\'s words, the caller is told, the store is as it was', async () => {
    await start({ envelopes: ENV })
    const before = planDump()
    const onRefused = vi.fn()
    sw.refuse = refused()
    ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline', undefined, onRefused)
    expect(ctx().undoAction).toMatchObject({ label: 'Deleted: Gasoline' })
    await flush()
    expect(ctx().undoAction).toBe(null)
    expect(ctx().notice.text).toBe('Not saved: Deleted: Gasoline. The server refused it, so it is back as it was.')
    expect(onRefused).toHaveBeenCalledOnce()
    expect(planDump()).toBe(before)
  })
  it('a refusal of an earlier change leaves the Undo a later change joined on offer, and it still puts back the start', async () => {
    await start({ envelopes: ENV })
    const before = planDump()
    sw.refuse = refused()
    ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline')
    ctx().savePlanUndoable({ envelopes: [] }, 'Deleted: Groceries')
    await flush()
    expect(ctx().undoAction).toMatchObject({ label: '2 deleted: Gasoline, Groceries' })
    ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(before)
  })
  it('a refusal of a later change puts the earlier change\'s own Undo back on offer', async () => {
    await start({ envelopes: ENV })
    const before = planDump()
    ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline')
    const first = ctx().undoAction
    await flush()
    sw.refuse = refused()
    ctx().savePlanUndoable({ envelopes: [] }, 'Deleted: Groceries')
    expect(ctx().undoAction).toMatchObject({ label: '2 deleted: Gasoline, Groceries' })
    await flush()
    expect(ctx().undoAction).toBe(first)
    expect(ctx().notice.text).toBe('Not saved: Deleted: Groceries. The server refused it, so it is back as it was.')
    ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(before)
  })
  it('both refused, the second after it joined the first: no Undo is left', async () => {
    await start({ envelopes: ENV })
    sw.refuseNext = 2
    ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline')
    ctx().savePlanUndoable({ envelopes: [] }, 'Deleted: Groceries')
    await flush()
    expect(ctx().undoAction).toBe(null)
  })
  it('a refusal of both leaves no Undo', async () => {
    await start({ envelopes: ENV })
    sw.refuse = refused()
    ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline')
    await flush()
    sw.refuse = refused()
    ctx().savePlanUndoable({ envelopes: [] }, 'Deleted: Groceries')
    await flush()
    expect(ctx().undoAction).toBe(null)
  })
  it('gone wrong on this phone before it was sent: no Undo is ever offered, and the screen says nothing was changed', async () => {
    await start({ envelopes: ENV })
    const onRefused = vi.fn()
    sw.breakSet = true
    ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline', undefined, onRefused)
    expect(onRefused).toHaveBeenCalledOnce()
    expect(ctx().undoAction).toBe(null)
    await flush()
    expect(ctx().undoAction).toBe(null)
    expect(ctx().notice.text).toBe('Not saved: Deleted: Gasoline. It went wrong on this phone before it was sent, so nothing was changed.')
    expect(sw.commits).toBe(0)
  })
  it('an Undo refused is said as the Undo of that change', async () => {
    await start({ envelopes: ENV })
    ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline')
    await flush()
    sw.refuse = refused()
    ctx().undoAction.undo(); await flush()
    expect(ctx().notice.text).toBe('Not saved: Undo of "Deleted: Gasoline". The server refused it, so it is back as it was.')
  })
})

describe('the same change tapped again while its Undo is up', () => {
  const reset = () => ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES }, 'Envelopes reset to the defaults')
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  // A second Reset at each spacing: in the same task; before the listener has
  // heard the first (it hears 200 ms late here); after it has; after the write
  // is acknowledged. Each time: one write, the first Undo kept, and that Undo
  // puts back the plan from before the first tap.
  it.each([['in the same task', -1, 0], ['80 ms later, not yet heard', 80, 200], ['300 ms later, heard', 300, 200], ['1.5 s later, acknowledged', 1500, 0]])('Reset %s', async (_, gap, delay) => {
    await start({ envelopes: ENV })
    const before = planDump()
    sw.planDelay = delay
    reset()
    const first = ctx().undoAction
    if (gap >= 0) await wait(gap)
    reset()
    await wait(delay + 20); await flush()
    expect(sw.commits).toBe(1)
    expect(ctx().undoAction).toBe(first)
    expect(ctx().plan.envelopes).toEqual(DEFAULT_ENVELOPES)
    ctx().undoAction.undo()
    await wait(delay + 20); await flush()
    expect(planDump()).toBe(before)
    expect(ctx().plan.envelopes).toEqual(ENV)
  })
  it('three taps, the last after the Undo was taken: the third is a new change with its own Undo', async () => {
    await start({ envelopes: ENV })
    const before = planDump()
    reset(); await flush(); reset(); await flush()
    ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(before)
    reset(); await flush()
    expect(sw.commits).toBe(3)
    ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(before)
  })
  it('the same envelope deleted again, spaced or not, removes nothing else and keeps the first Undo', async () => {
    await start({ envelopes: [...ENV, { id: 'fun', name: 'Fun', pct: 5 }] })
    const before = planDump()
    const del = () => ctx().savePlanUndoable({ envelopes: [ENV[0], { id: 'fun', name: 'Fun', pct: 5 }] }, 'Deleted: Gasoline')
    del(); const first = ctx().undoAction
    del(); await flush(); del(); await wait(300); del(); await flush()
    expect(sw.commits).toBe(1)
    expect(ctx().undoAction).toBe(first)
    expect(ctx().plan.envelopes.map((e) => e.id)).toEqual(['groc', 'fun'])
    ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(before)
  })
  it('a field order of its own does not make the same plan look changed', async () => {
    await start({ envelopes: DEFAULT_ENVELOPES.map(({ pct, name, id }) => ({ pct, name, id })) })
    reset(); await flush()
    expect(sw.commits).toBe(0)
  })
  it('a first tap that went wrong on this phone leaves a second tap free to try again', async () => {
    await start({ envelopes: ENV })
    sw.breakSet = true
    reset()
    sw.breakSet = false
    reset(); await flush()
    expect(sw.commits).toBe(1)
    expect(ctx().plan.envelopes).toEqual(DEFAULT_ENVELOPES)
    expect(ctx().undoAction).toMatchObject({ label: 'Envelopes reset to the defaults' })
  })
  it('a first tap the server refused leaves a second tap free to try again', async () => {
    await start({ envelopes: ENV })
    const before = planDump()
    sw.refuse = refused()
    reset(); await flush()
    expect(planDump()).toBe(before)
    reset(); await flush()
    expect(sw.commits).toBe(2)
    expect(ctx().plan.envelopes).toEqual(DEFAULT_ENVELOPES)
    ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(before)
  })
  it('a slider change after a Reset is judged against what it made', async () => {
    await start({ envelopes: ENV })
    reset()
    ctx().savePlan({ envelopes: DEFAULT_ENVELOPES.map((e, i) => (i ? e : { ...e, pct: 33 })) })
    reset(); await flush()
    expect(sw.commits).toBe(3)
    expect(ctx().plan.envelopes).toEqual(DEFAULT_ENVELOPES)
  })
})

describe('a different change while an Undo is up', () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  it('Reset, then a delete: one Undo, naming both, puts back the plan from before the Reset', async () => {
    await start({ envelopes: ENV })
    const before = planDump()
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES }, 'Envelopes reset to the defaults')
    await flush()
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(1) }, `Deleted: ${DEFAULT_ENVELOPES[0].name}`)
    await flush()
    expect(sw.commits).toBe(2)
    expect(ctx().undoAction).toMatchObject({ label: `2 changes: Envelopes reset to the defaults; Deleted: ${DEFAULT_ENVELOPES[0].name}` })
    ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(before)
  })
  it('a second delete at any spacing (the row that moved under the finger): one Undo puts both back', async () => {
    for (const gap of [-1, 80, 300, 1500]) {
      await start({ envelopes: [...ENV, { id: 'fun', name: 'Fun', pct: 5 }] })
      const before = planDump()
      sw.commits = 0
      ctx().savePlanUndoable({ envelopes: [ENV[0], { id: 'fun', name: 'Fun', pct: 5 }] }, 'Deleted: Gasoline')
      if (gap >= 0) await wait(gap)
      ctx().savePlanUndoable({ envelopes: [{ id: 'fun', name: 'Fun', pct: 5 }] }, 'Deleted: Groceries')
      await flush()
      expect(sw.commits).toBe(2)
      expect(ctx().undoAction).toMatchObject({ label: '2 deleted: Gasoline, Groceries' })
      ctx().undoAction.undo(); await flush()
      expect(planDump(), `gap ${gap}`).toBe(before)
    }
  })
  it('three changes: the label counts them', async () => {
    await start({ envelopes: ENV })
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES }, 'Envelopes reset to the defaults')
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(1) }, 'Deleted: Groceries')
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(2) }, 'Deleted: Gasoline')
    expect(ctx().undoAction).toMatchObject({ label: '3 changes: Envelopes reset to the defaults; Deleted: Groceries; Deleted: Gasoline' })
  })
  it('once its Undo is gone (taken or cleared), the next change starts its own', async () => {
    await start({ envelopes: ENV })
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES }, 'Envelopes reset to the defaults')
    await flush()
    ctx().clearUndo(); await flush()                                  // the bar timed out
    const afterReset = planDump()
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(1) }, 'Deleted: Groceries')
    expect(ctx().undoAction).toMatchObject({ label: 'Deleted: Groceries' })
    ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(afterReset)
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(1) }, 'Deleted: Groceries'); await flush()
    ctx().savePlan({ envelopes: DEFAULT_ENVELOPES.slice(2) })        // a slider or a name: no Undo, and the next change starts its own
    const afterSave = planDump()
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(3) }, 'Deleted: Eating Out')
    expect(ctx().undoAction).toMatchObject({ label: 'Deleted: Eating Out' })
    await flush(); ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(afterSave)
  })
})

describe('what the next tap is judged against, before the listener has heard', () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  // The plan as stored is heard at once; every change after it, 300 ms late.
  const go = async (plan) => { await start(plan); sw.planDelay = 300 }
  it('a refusal of an earlier change does not undo what a later one made', async () => {
    await go({ envelopes: ENV })
    sw.refuse = refused()
    ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline')
    ctx().savePlanUndoable({ envelopes: [] }, 'Deleted: Groceries')
    await wait(20)                                                      // refused; not yet heard
    ctx().savePlanUndoable({ envelopes: [] }, 'Deleted: Groceries')
    expect(sw.commits).toBe(2)
  })
  it('after an Undo the same change again is a change, and is sent', async () => {
    await go({ envelopes: ENV })
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES }, 'Envelopes reset to the defaults')
    await wait(400)
    ctx().undoAction.undo()
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES }, 'Envelopes reset to the defaults')
    expect(sw.commits).toBe(3)
  })
  it('after an Undo that wrote names back, the plan is judged with those names', async () => {
    await go({ envelopes: ENV })
    const renamed = { ...ENV[0], name: 'Food' }
    ctx().savePlanUndoable({ envelopes: [renamed] }, 'Deleted: Gasoline', { envelopes: [renamed, ENV[1]] })
    ctx().undoAction.undo()
    ctx().savePlanUndoable({ envelopes: [renamed, ENV[1]] }, 'Nothing new')
    expect(sw.commits).toBe(2)
  })
  it('after an Undo the next change starts an Undo of its own', async () => {
    await go({ envelopes: ENV })
    ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline')
    ctx().undoAction.undo()
    ctx().savePlanUndoable({ envelopes: [ENV[1]] }, 'Deleted: Groceries')
    expect(ctx().undoAction).toMatchObject({ label: 'Deleted: Groceries' })
  })
  it('with no plan stored, a slider change and then a delete: Undo keeps the slider change', async () => {
    await go(null)
    const moved = DEFAULT_ENVELOPES.map((e, i) => (i ? e : { ...e, pct: 33 }))
    ctx().savePlan({ envelopes: moved })
    ctx().savePlanUndoable({ envelopes: moved.slice(1) }, `Deleted: ${moved[0].name}`)
    await wait(400); await flush()
    ctx().undoAction.undo(); await wait(400); await flush()
    expect(ctx().plan).toEqual({ envelopes: moved })
  })
  it('with no plan stored, after an Undo that wrote a typed name the plan counts as stored: the next Undo keeps it', async () => {
    await go(null)
    const typed = DEFAULT_ENVELOPES.map((e, i) => (i === 1 ? { ...e, name: 'Typed' } : e))
    ctx().savePlanUndoable({ envelopes: typed.slice(1) }, 'Deleted: one', { envelopes: typed })
    ctx().undoAction.undo()
    ctx().savePlanUndoable({ envelopes: typed.slice(2) }, 'Deleted: two')
    ctx().undoAction.undo()
    await wait(400); await flush()
    expect(ctx().plan).toEqual({ envelopes: typed })
  })
  it('with no plan stored, a delete, its Undo gone, then another: that Undo keeps the first delete', async () => {
    await go(null)
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(1) }, 'Deleted: one')
    ctx().clearUndo()
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(2) }, 'Deleted: two')
    await wait(400); await flush()
    ctx().undoAction.undo(); await wait(400); await flush()
    expect(ctx().plan).toEqual({ envelopes: DEFAULT_ENVELOPES.slice(1) })
  })
})

describe('more about a joined Undo', () => {
  const FOUR = [{ id: 'groc', name: 'Groceries', pct: 30 }, { id: 'gas', name: 'Gasoline', pct: 10 }, { id: 'eat', name: 'Eating Out', pct: 10 }, { id: 'kids', name: 'Kids', pct: 6 }]
  const named = (list, id, name) => list.map((e) => (e.id === id ? { ...e, name } : e))
  it('a name typed between two deletes, not yet left, is kept by the one Undo', async () => {
    await start({ envelopes: FOUR })
    ctx().savePlanUndoable({ envelopes: FOUR.filter((e) => e.id !== 'groc') }, 'Deleted: Groceries')
    await flush()
    const shown = named(FOUR.filter((e) => e.id !== 'groc'), 'gas', 'Fuel')      // "Fuel" typed over Gasoline, box not left
    ctx().savePlanUndoable({ envelopes: shown.filter((e) => e.id !== 'eat') }, 'Deleted: Eating Out', { envelopes: shown })
    await flush()
    expect(ctx().undoAction).toMatchObject({ label: '2 deleted: Groceries, Eating Out' })
    ctx().undoAction.undo(); await flush()
    expect(ctx().plan.envelopes).toEqual(named(FOUR, 'gas', 'Fuel'))
    ctx().savePlanUndoable({ envelopes: named(FOUR, 'gas', 'Fuel') }, 'Nothing new')
    expect(sw.commits).toBe(3)                                                        // the phone judges the next tap against it too
  })
  it('the same, the box left first: the name is stored, the delete has its own Undo, and Undo keeps the name', async () => {
    await start({ envelopes: FOUR })
    ctx().savePlanUndoable({ envelopes: FOUR.filter((e) => e.id !== 'groc') }, 'Deleted: Groceries')
    await flush()
    const left = named(FOUR.filter((e) => e.id !== 'groc'), 'gas', 'Fuel')
    ctx().savePlan({ envelopes: left })
    ctx().savePlanUndoable({ envelopes: left.filter((e) => e.id !== 'eat') }, 'Deleted: Eating Out')
    await flush()
    expect(ctx().undoAction).toMatchObject({ label: 'Deleted: Eating Out' })
    ctx().undoAction.undo(); await flush()
    expect(ctx().plan.envelopes).toEqual(left)
  })
  it('names typed for two changes of a run are both kept, the later one winning for the same envelope', async () => {
    await start({ envelopes: FOUR })
    const a = named(FOUR, 'gas', 'Fuel')
    ctx().savePlanUndoable({ envelopes: a.filter((e) => e.id !== 'groc') }, 'Deleted: Groceries', { envelopes: a })
    const b = named(named(a.filter((e) => e.id !== 'groc'), 'gas', 'Petrol'), 'kids', 'Children')
    ctx().savePlanUndoable({ envelopes: b.filter((e) => e.id !== 'eat') }, 'Deleted: Eating Out', { envelopes: b })
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(ctx().plan.envelopes).toEqual(named(named(FOUR, 'gas', 'Petrol'), 'kids', 'Children'))
  })
  it('a typed percent or anything else that differs on a record is kept the same way, field by field', async () => {
    await start({ envelopes: FOUR })
    ctx().savePlanUndoable({ envelopes: FOUR.slice(1) }, 'Deleted: Groceries')
    const shown = FOUR.slice(1).map((e) => (e.id === 'gas' ? { ...e, pct: 12, note: 'x' } : e))
    ctx().savePlanUndoable({ envelopes: shown.filter((e) => e.id !== 'eat') }, 'Deleted: Eating Out', { envelopes: shown })
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(ctx().plan.envelopes).toEqual(FOUR.map((e) => (e.id === 'gas' ? { ...e, pct: 12, note: 'x' } : e)))
  })
  it('a before for a field that is not a list is kept whole', async () => {
    await start({ envelopes: FOUR, note: 'a' })
    ctx().savePlanUndoable({ envelopes: FOUR.slice(1) }, 'Deleted: Groceries')
    ctx().savePlanUndoable({ envelopes: FOUR.slice(2) }, 'Deleted: Gasoline', { note: 'typed' })
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(ctx().plan).toEqual({ envelopes: FOUR, note: 'typed' })
  })
  it('a before that says what is already stored lays nothing, and Undo with no plan stored removes the document again', async () => {
    await start(null)
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(1) }, 'Deleted: one', { envelopes: DEFAULT_ENVELOPES, note: undefined })
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(planDump()).not.toContain('settings/plan')
  })
  it('only what the screen changed is kept, read against the plan each change was made on', async () => {
    await start({ envelopes: FOUR })
    const moved = FOUR.map((e) => (e.id === 'gas' ? { ...e, pct: 99 } : e))
    ctx().savePlanUndoable({ envelopes: moved }, 'Gasoline at 99%')                 // a change the bar names
    const shown = named(moved, 'gas', 'Fuel')                                           // "Fuel" typed; the 99 as the screen shows it
    ctx().savePlanUndoable({ envelopes: shown.filter((e) => e.id !== 'eat') }, 'Deleted: Eating Out', { envelopes: shown })
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(ctx().plan.envelopes).toEqual(named(FOUR, 'gas', 'Fuel'))                  // back to 10%, the name kept
  })
  it('with no plan stored, a name typed before the first change of a run is kept though the later ones type nothing', async () => {
    await start(null)
    const typed = DEFAULT_ENVELOPES.map((e, i) => (i === 1 ? { ...e, name: 'Typed' } : e))
    ctx().savePlanUndoable({ envelopes: typed.slice(1) }, 'Deleted: one', { envelopes: typed })
    ctx().savePlanUndoable({ envelopes: typed.slice(2) }, 'Deleted: two')
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(ctx().plan).toEqual({ envelopes: typed })
  })
  it('with no plan stored, a value typed for a field that is not a list is kept, so Undo writes the plan', async () => {
    await start(null)
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(1) }, 'Deleted: one', { note: 'typed' })
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(ctx().plan).toEqual({ envelopes: DEFAULT_ENVELOPES, note: 'typed' })
  })
  it('with no plan stored, a name typed between two deletes: Undo writes the plan with that name instead of removing it', async () => {
    await start(null)
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(1) }, 'Deleted: one')
    const shown = DEFAULT_ENVELOPES.slice(1).map((e, i) => (i ? e : { ...e, name: 'Typed' }))
    ctx().savePlanUndoable({ envelopes: shown.slice(0, 1) }, 'Deleted: two', { envelopes: shown })
    await flush()
    ctx().undoAction.undo(); await flush()
    const want = DEFAULT_ENVELOPES.map((e, i) => (i === 1 ? { ...e, name: 'Typed' } : e))
    expect(ctx().plan).toEqual({ envelopes: want })
    ctx().savePlanUndoable({ envelopes: want }, 'Nothing new')
    expect(sw.commits).toBe(3)
  })
  it('the first change\'s names typed before a delete come back with the Undo of the joined pair', async () => {
    await start({ envelopes: [...ENV, { id: 'fun', name: 'Fun', pct: 5 }] })
    const renamed = { ...ENV[0], name: 'Food' }
    ctx().savePlanUndoable({ envelopes: [renamed, { id: 'fun', name: 'Fun', pct: 5 }] }, 'Deleted: Gasoline', { envelopes: [renamed, ENV[1], { id: 'fun', name: 'Fun', pct: 5 }] })
    ctx().savePlanUndoable({ envelopes: [renamed] }, 'Deleted: Fun')
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(ctx().plan.envelopes).toEqual([renamed, ENV[1], { id: 'fun', name: 'Fun', pct: 5 }])
  })
  it('three changes joined: one Undo puts back the start', async () => {
    await start({ envelopes: ENV })
    const before = planDump()
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES }, 'Envelopes reset to the defaults')
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(1) }, 'Deleted: Groceries')
    ctx().savePlanUndoable({ envelopes: DEFAULT_ENVELOPES.slice(2) }, 'Deleted: Gasoline')
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(before)
  })
  it('changes to different fields joined: Undo puts back every one of them', async () => {
    await start({ envelopes: ENV, note: 'a' })
    const before = planDump()
    ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline')
    ctx().savePlanUndoable({ note: 'b' }, 'Note changed')
    await flush()
    ctx().undoAction.undo(); await flush()
    expect(planDump()).toBe(before)
  })
  it('a change to two fields where one is already so is still sent', async () => {
    await start({ envelopes: ENV })
    ctx().savePlanUndoable({ envelopes: ENV, note: 'b' }, 'Note changed')
    await flush()
    expect(sw.commits).toBe(1)
  })
})

describe('a plain plan change', () => {
  it('one write, not waited for, named in a refusal; the caller is told; an earlier Undo goes', async () => {
    await start({ envelopes: ENV })
    ctx().savePlanUndoable({ envelopes: [ENV[0]] }, 'Deleted: Gasoline')
    const onRefused = vi.fn()
    sw.refuse = null
    expect(ctx().savePlan({ envelopes: [{ ...ENV[0], pct: 45 }] }, { label: 'Groceries at 45%', onRefused })).toBeUndefined()
    expect(ctx().undoAction).toBe(null)
    await flush()
    expect(sw.commits).toBe(2)
    expect(ctx().plan.envelopes).toEqual([{ ...ENV[0], pct: 45 }])
    sw.refuse = refused()
    ctx().savePlan({ envelopes: [{ ...ENV[0], pct: 50 }] }, { label: 'Groceries at 50%', onRefused })
    await flush()
    expect(onRefused).toHaveBeenCalledOnce()
    expect(ctx().notice.text).toBe('Not saved: Groceries at 50%. The server refused it, so it is back as it was.')
    expect(ctx().plan.envelopes).toEqual([{ ...ENV[0], pct: 45 }])
  })
  it('with no words of its own it is "Saved the plan", as before', async () => {
    await start({ envelopes: ENV })
    sw.refuse = refused()
    ctx().savePlan({ envelopes: [ENV[0]] })
    await flush()
    expect(ctx().notice.text).toBe('Not saved: Saved the plan. The server refused it, so it is back as it was.')
  })
})
