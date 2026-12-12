// The data layer with Past months (lib/pastMonths): what Save hands to the
// server, what its Undo takes back, what a row that appeared since does, and
// how the saved rows read. DataProvider runs on a small stand-in for React's
// hooks and an in-memory Firestore, as in DataContext.cards.test.js. Made-up data only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { expectPassesRight, resetCommitLog } from '../testing/passLog.js'

// ---- a minimal hooks runner: enough for one component with no children ----
const H = vi.hoisted(() => {
  const h = { slots: [], idx: 0, effects: [], dirty: false }
  const same = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
  h.react = {
    createContext: (v) => ({ _value: v, Provider: 'Provider' }),
    useContext: (c) => c._value,
    useState(init) {
      const i = h.idx++
      if (!(i in h.slots)) h.slots[i] = { v: typeof init === 'function' ? init() : init }
      const s = h.slots[i]
      return [s.v, (nv) => { const v = typeof nv === 'function' ? nv(s.v) : nv; if (!Object.is(v, s.v)) { s.v = v; h.dirty = true } }]
    },
    useRef(init) { const i = h.idx++; if (!(i in h.slots)) h.slots[i] = { current: init }; return h.slots[i] },
    useMemo(fn, deps) {
      const i = h.idx++
      const s = h.slots[i]
      if (s && same(s.deps, deps)) return s.v
      h.slots[i] = { v: fn(), deps }
      return h.slots[i].v
    },
    useCallback(fn, deps) { return h.react.useMemo(() => fn, deps) },
    useEffect(fn, deps) {
      const i = h.idx++
      const s = h.slots[i]
      if (s && same(s.deps, deps)) return
      h.slots[i] = { deps, cleanup: s?.cleanup }
      h.effects.push(() => { h.slots[i].cleanup?.(); const c = fn(); h.slots[i].cleanup = typeof c === 'function' ? c : null })
    },
  }
  const el = (type, props) => ({ type, props })
  h.jsx = { jsx: el, jsxs: el, jsxDEV: el, Fragment: 'Fragment' }
  return h
})
vi.mock('react', () => ({ ...H.react, default: H.react }))
vi.mock('react/jsx-runtime', () => H.jsx)
vi.mock('react/jsx-dev-runtime', () => H.jsx)

// ---- an in-memory Firestore ----
const F = vi.hoisted(() => {
  const DEL = { __delete: true }
  // fromCache: every answer reads as this phone's cached copy. hold: a commit is
  // applied here at once (as the SDK shows a change before the server has it)
  // and acknowledged only when release() is called.
  const f = { cols: new Map(), subs: [], writes: [], commits: [], fromCache: false, hold: false, held: [] }
  const col = (c) => { if (!f.cols.has(c)) f.cols.set(c, new Map()); return f.cols.get(c) }
  const notify = () => { for (const s of f.subs) s() }
  const apply = (ref, data, merge) => {
    const c = col(ref.col)
    const out = merge ? { ...(c.get(ref.id) || {}) } : {}
    for (const [k, v] of Object.entries(data)) { if (v === DEL) delete out[k]; else out[k] = v }
    c.set(ref.id, out)
  }
  // runTransaction: reads go to the store as it is (the server's, which this
  // phone may not have seen yet), writes are applied together at the end.
  // txFail: the error it fails with (nothing applied). hold: the answer waits
  // for release(). meanwhile: run once after the reads, as another phone
  // writing then; the transaction is then run again from the start, as the SDK
  // does when the server refuses a commit whose reads went stale.
  f.tx = { runs: 0, reads: [], fail: null, meanwhile: null }
  f.api = {
    async runTransaction(_db, fn) {
      for (;;) {
        f.tx.runs++
        if (f.tx.fail) throw f.tx.fail
        const staged = []
        const tx = {
          get: async (ref) => { f.tx.reads.push(ref.id); const d = col(ref.col).get(ref.id); return { exists: () => !!d, data: () => d && { ...d } } },
          set: (ref, data) => { staged.push([ref, data]); return tx },
          delete: (ref) => { staged.push([ref, null]); return tx },
        }
        const result = await fn(tx)
        if (f.tx.meanwhile) { const m = f.tx.meanwhile; f.tx.meanwhile = null; m(); continue }
        if (f.hold) await new Promise((res) => f.held.push(res))
        f.commits.push(staged.length)
        for (const [ref, data] of staged) {
          if (data === null) { f.writes.push(['delete', ref]); col(ref.col).delete(ref.id) } else { f.writes.push(['set', ref, data]); apply(ref, data, false) }
        }
        notify()
        // lose: the answer to this commit is lost, so the SDK runs it all again. failAfter: the
        // call ends in this error although the server applied the commit.
        if (f.tx.lose) { f.tx.lose = false; continue }
        if (f.tx.failAfter) { const e = f.tx.failAfter; f.tx.failAfter = null; throw e }
        return result
      }
    },
    collection: (_db, c) => ({ col: c }),
    doc: (_db, c, id) => ({ col: c, id }),
    query: (ref, ...wheres) => ({ col: ref.col, wheres }),
    where: (field, _op, value) => ({ field, value }),
    deleteField: () => DEL,
    // Every answer is the server's (unless fromCache), with nothing unsent: the provider
    // also listens for that (with an options argument) before it plans writes from a view.
    onSnapshot(ref, a, b) {
      const cb = typeof a === 'function' ? a : b
      const fire = () => {
        const metadata = { fromCache: f.fromCache, hasPendingWrites: false }
        if (ref.id) { const d = col(ref.col).get(ref.id); cb({ exists: () => !!d, data: () => d, metadata }) }
        else cb({ docs: [...col(ref.col)].map(([id, d]) => ({ id, data: () => ({ ...d }) })), metadata })
      }
      f.subs.push(fire); fire()
      return () => { f.subs = f.subs.filter((s) => s !== fire) }
    },
    async getDocs(q) {
      const docs = [...col(q.col)].filter(([, d]) => (q.wheres || []).every((w) => d[w.field] === w.value))
      return { docs: docs.map(([id, d]) => ({ id, data: () => ({ ...d }) })) }
    },
    async setDoc(ref, data, opts) { f.writes.push(['set', ref, data]); apply(ref, data, !!opts?.merge); notify() },
    async updateDoc(ref, data) { f.writes.push(['update', ref, data]); apply(ref, data, true); notify() },
    async deleteDoc(ref) { f.writes.push(['delete', ref]); col(ref.col).delete(ref.id); notify() },
    writeBatch() {
      const ops = []
      return {
        set: (ref, data, opts) => ops.push(() => { f.writes.push(['set', ref, data, ...(opts ? [opts] : [])]); apply(ref, data, !!opts?.merge) }),
        update: (ref, data) => ops.push(() => { f.writes.push(['update', ref, data]); apply(ref, data, true) }),
        delete: (ref) => ops.push(() => { f.writes.push(['delete', ref]); col(ref.col).delete(ref.id) }),
        commit: () => {
          f.commits.push(ops.length); ops.forEach((o) => o()); notify()
          return f.hold ? new Promise((res) => f.held.push(res)) : Promise.resolve()
        },
      }
    },
  }
  f.DEL = DEL
  return f
})
// The write pass (lib/writePass) is noted in testing/passLog and kept out of F's own records of
// writes, which stay the household data a save wrote.
vi.mock('firebase/firestore', async () => (await import('../testing/passLog.js')).withPassLog(F.api))
// Every save in a test carried the write pass, last in its batch (testing/passLog).
beforeEach(resetCommitLog)
afterEach(expectPassesRight)
// The sign-in callback, so a test can sign out (AUTH.cb(null)).
const AUTH = vi.hoisted(() => ({ cb: null }))
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a, cb) => { AUTH.cb = cb; cb({ uid: 'u1' }); return () => {} }, signOut: () => {} }))
vi.mock('../firebase', () => ({ auth: {}, db: {} }))
vi.mock('./dates', async (orig) => ({ ...(await orig()), todayParts: () => ({ y: 2026, m: 12, day: 4 }) }))

const { DataProvider } = await import('./DataContext.jsx')

// Render to a fixed point: effects run, state settles, and the context value
// the screens would get comes back.
let value = null
function render() {
  for (let n = 0; n < 50; n++) {
    H.idx = 0; H.effects = []; H.dirty = false
    value = DataProvider({ children: null }).props.value
    const fx = H.effects
    fx.forEach((e) => e())
    if (!H.dirty && !fx.length) return value
  }
  throw new Error('did not settle')
}
const settle = async (p) => { await p; await Promise.resolve(); return render() }


function seed(templates, rows) {
  F.cols = new Map(); F.subs = []; F.writes = []; F.commits = []; F.fromCache = false; F.hold = false; F.held = []
  F.tx = { runs: 0, reads: [], fail: null, meanwhile: null }
  H.slots = []
  for (const t of templates) F.cols.set('templates', (F.cols.get('templates') || new Map()).set(t.key, { ...t }))
  F.cols.set('instances', new Map(Object.entries(rows)))
  F.cols.set('properties', new Map()); F.cols.set('missions', new Map())
  return render()
}
const storedDoc = (c, id) => F.cols.get(c)?.get(id)
const dump = () => JSON.parse(JSON.stringify(Object.fromEntries([...F.cols].map(([c, m]) => [c, Object.fromEntries(m)]))))

beforeEach(() => { value = null })

const { pastLines, pastRowsToWrite } = await import('./pastMonths.js')
const { missedBills, monthTotals, forMonth } = await import('./calc.js')

// Today is 4 December 2026.
const today = { y: 2026, m: 12, day: 4 }
const phone = { key: 'phone', name: 'Comet Mobile', category: 'Bill', type: 'Expense', active: true, amount: -61,
  frequency: 'monthly', dueDay: 12, dueLabel: '12th', autopay: true, sortOrder: 1 }
const water = { key: 'water', name: 'Brookside Water', category: 'Bill', type: 'Expense', active: true, amount: -92,
  frequency: 'quarterly', nextDue: { year: 2027, month: 2 }, dueDay: 2, dueLabel: '2nd', autopay: false, sortOrder: 2 }
const gym = { key: 'gym', name: 'Ridge Climbing Gym', category: 'Bill', type: 'Expense', active: true, amount: 0,
  frequency: 'monthly', dueDay: 3, autopay: false, sortOrder: 3 }
const card = { key: 'orchard', name: 'Orchard Rewards Card', category: 'Credit Card', type: 'Expense', active: true, amount: -150,
  frequency: 'monthly', dueDay: 6, autopay: false, sortOrder: 4 }
const stream = { key: 'stream', name: 'Lumen Streaming', category: 'Subscription', type: 'Expense', active: true, amount: -14,
  frequency: 'monthly', dueDay: 9, autopay: true, sortOrder: 5, paidWith: { card: 'orchard', since: { year: 2026, month: 10 } } }
const ALL = [phone, water, gym, card, stream]
const plan = (t, start, text = (l) => '61', keep = () => true) =>
  pastRowsToWrite(t, pastLines(t, start, today, value.instances), (l) => ({ keep: keep(l), text: text(l) }))
const nov = { id: 'phone_2026-11', templateKey: 'phone', year: 2026, month: 11, seq: 1, name: 'Comet Mobile', category: 'Bill',
  type: 'Expense', dueDay: 12, dueLabel: '12th', amount: -61, autopay: true, paid: true, userOverride: false, notes: '', estimated: false }

describe('Save', () => {
  it('writes exactly the kept rows, whole, in one transaction that reads each first, and nothing else', async () => {
    seed(ALL, { [nov.id]: nov })
    const planned = plan(phone, { y: 2026, m: 7 }, (l) => (l.id === 'phone_2026-09' ? '58.20' : '61'), (l) => l.id !== 'phone_2026-08')
    expect(planned.map((r) => r.id)).toEqual(['phone_2026-07', 'phone_2026-09', 'phone_2026-10'])
    const before = dump()
    expect(await value.addPastMonths(phone, planned)).toEqual({ status: 'saved', written: planned.map((r) => r.id), same: [], left: [] })
    render(); await settle()
    expect(F.tx.runs).toBe(1)
    expect(F.tx.reads).toEqual(planned.map((r) => r.id))
    expect(F.commits).toEqual([3])
    // Each row is written whole (no merge), exactly as planned.
    expect(F.writes.map(([k, ref, ...rest]) => [k, ref.col, ref.id, ...rest])).toEqual(planned.map((r) => ['set', 'instances', r.id, r.data]))
    expect(storedDoc('instances', 'phone_2026-09')).toEqual({ ...planned[1].data })
    expect(storedDoc('instances', 'phone_2026-09')).toMatchObject({ amount: -58.2, paid: true, userOverride: true, estimated: false })
    expect(storedDoc('instances', 'phone_2026-08')).toBeUndefined()
    expect(storedDoc('instances', nov.id)).toEqual(nov)
    expect(dump().templates).toEqual(before.templates)
    expect(value.undoAction.label).toBe('Added 3 past entries: Comet Mobile')
  })

  it('Undo deletes exactly the rows Save wrote, in one batch, and the store is as before', async () => {
    seed(ALL, { [nov.id]: nov })
    const before = dump()
    const planned = plan(phone, { y: 2026, m: 8 })
    await value.addPastMonths(phone, planned)
    render(); await settle()
    F.writes = []; F.commits = []
    await value.undoAction.undo()
    render(); await settle()
    expect(F.commits).toEqual([3])
    expect(F.writes.map(([k, ref]) => [k, ref.col, ref.id])).toEqual([['delete', 'instances', 'phone_2026-08'], ['delete', 'instances', 'phone_2026-09'], ['delete', 'instances', 'phone_2026-10']])
    expect(dump()).toEqual(before)
  })

  it('says one entry in the singular', async () => {
    seed(ALL, {})
    await value.addPastMonths(phone, plan(phone, { y: 2026, m: 11 }))
    render()
    expect(value.undoAction.label).toBe('Added 1 past entry: Comet Mobile')
  })

  it('leaves out a row whose month got a row of the bill after the sheet listed it, and writes nothing if none is left', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 10 })
    expect(planned.map((r) => r.id)).toEqual(['phone_2026-10', 'phone_2026-11'])
    // Another phone's row for November reaches this one before Save.
    F.cols.get('instances').set(nov.id, { ...nov, amount: -70 }); for (const s of F.subs) s()
    render()
    expect(await value.addPastMonths(phone, planned)).toEqual({ status: 'saved', written: ['phone_2026-10'], same: [], left: ['phone_2026-11'] })
    render(); await settle()
    expect(F.writes.map(([k, ref]) => [k, ref.id])).toEqual([['set', 'phone_2026-10']])
    expect(storedDoc('instances', nov.id).amount).toBe(-70)
    expect(value.notice?.text ?? value.notice).toBe('Past months of Comet Mobile: 1 added. Left as it was: Nov 2026, filled in on another phone first.')
    F.writes = []
    const undoBefore = value.undoAction
    expect(await value.addPastMonths(phone, planned.slice(1))).toEqual({ status: 'saved', written: [], same: [], left: ['phone_2026-11'] })
    render(); await settle()
    expect(F.writes).toEqual([])
    expect(F.tx.runs).toBe(1)
    expect(value.undoAction).toBe(undoBefore)
  })

  it('never writes the bill: a bill due every few months keeps its next due month', async () => {
    seed(ALL, {})
    const planned = plan(water, { y: 2026, m: 1 }, () => '92')
    expect(planned.map((r) => r.id)).toEqual(['water_2026-02', 'water_2026-05', 'water_2026-08', 'water_2026-11'])
    await value.addPastMonths(water, planned)
    render(); await settle()
    expect(F.writes.every(([, ref]) => ref.col === 'instances')).toBe(true)
    expect(storedDoc('templates', 'water').nextDue).toEqual({ year: 2027, month: 2 })
    await value.undoAction.undo()
    render(); await settle()
    expect(storedDoc('templates', 'water').nextDue).toEqual({ year: 2027, month: 2 })
  })
})

describe('the server\'s confirmed copy', () => {
  it('from this phone\'s cached copy, writes nothing, offers no Undo, and says why', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 10 })
    F.fromCache = true; for (const s of F.subs) s()
    render()
    expect(value.viewConfirmed).toBe(false)
    const before = dump()
    expect(await value.addPastMonths(phone, planned)).toEqual({ status: 'held', written: [], same: [], left: [] })
    render(); await settle()
    expect(F.writes).toEqual([])
    expect(F.commits).toEqual([])
    expect(F.tx.runs).toBe(0)
    expect(dump()).toEqual(before)
    expect(value.undoAction).toBeFalsy()
    expect(value.notice?.text ?? value.notice).toBe('Not saved: past months of Comet Mobile. They wait for the saved copy of your entries online, so a month another phone filled in is never written over, and this phone does not have it yet. Nothing was changed; try again with signal.')
  })

  it('a row another phone added while this one read its cache is never written over: once confirmed it is left out', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 10 })
    F.fromCache = true; for (const s of F.subs) s()
    render()
    expect((await value.addPastMonths(phone, planned)).status).toBe('held')
    // The server's copy arrives, holding the other phone's November.
    F.cols.get('instances').set(nov.id, { ...nov, amount: -70 }); F.fromCache = false; for (const s of F.subs) s()
    render()
    expect(value.viewConfirmed).toBe(true)
    expect((await value.addPastMonths(phone, planned)).written).toEqual(['phone_2026-10'])
    render(); await settle()
    expect(F.writes.map(([k, ref]) => [k, ref.id])).toEqual([['set', 'phone_2026-10']])
    expect(storedDoc('instances', nov.id)).toEqual({ ...nov, amount: -70 })
  })

  it('a row on the server this phone has not seen yet is never replaced: it is left, the rest written, and Undo takes only those', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 8 })
    expect(planned.map((r) => r.id)).toEqual(['phone_2026-08', 'phone_2026-09', 'phone_2026-10', 'phone_2026-11'])
    // Another phone's September is on the server; this phone's copy does not show it yet.
    const other = { ...nov, id: undefined, month: 9, amount: -77, notes: 'typed on another phone' }
    delete other.id
    F.cols.get('instances').set('phone_2026-09', other)
    const before = dump()
    expect(await value.addPastMonths(phone, planned)).toEqual({ status: 'saved', written: ['phone_2026-08', 'phone_2026-10', 'phone_2026-11'], same: [], left: ['phone_2026-09'] })
    render(); await settle()
    expect(storedDoc('instances', 'phone_2026-09')).toEqual(other)
    expect(F.writes.map(([k, ref]) => [k, ref.id])).toEqual([['set', 'phone_2026-08'], ['set', 'phone_2026-10'], ['set', 'phone_2026-11']])
    expect(value.undoAction.label).toBe('Added 3 past entries: Comet Mobile')
    expect(value.notice?.text ?? value.notice).toBe('Past months of Comet Mobile: 3 added. Left as it was: Sep 2026, filled in on another phone first.')
    // A new try takes down only an earlier Not saved notice; this one stays.
    expect(await value.addPastMonths(phone, planned)).toMatchObject({ status: 'saved', written: [] })
    render(); await settle()
    expect(value.notice?.text ?? value.notice).toBe('Past months of Comet Mobile: 3 added. Left as it was: Sep 2026, filled in on another phone first.')
    F.writes = []
    await value.undoAction.undo()
    render(); await settle()
    expect(F.writes.map(([k, ref]) => [k, ref.id])).toEqual([['delete', 'phone_2026-08'], ['delete', 'phone_2026-10'], ['delete', 'phone_2026-11']])
    expect(dump()).toEqual(before)
  })

  it('a row another phone writes between the reads and the write is left too: the server sends it back, and it is read again', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 10 })
    const other = { ...nov, amount: -70, notes: 'typed on another phone' }
    delete other.id
    F.tx.meanwhile = () => F.cols.get('instances').set('phone_2026-10', other)
    expect(await value.addPastMonths(phone, planned)).toEqual({ status: 'saved', written: ['phone_2026-11'], same: [], left: ['phone_2026-10'] })
    render(); await settle()
    expect(F.tx.runs).toBe(2)
    expect(storedDoc('instances', 'phone_2026-10')).toEqual(other)
  })

  it('when another phone filled in every month first, nothing is written, no Undo is offered, and it says nothing was added', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 10 })
    const theirs = (m) => { const r = { ...nov, month: m, amount: -70, notes: 'typed on another phone' }; delete r.id; return r }
    F.tx.meanwhile = () => { F.cols.get('instances').set('phone_2026-10', theirs(10)); F.cols.get('instances').set('phone_2026-11', theirs(11)) }
    expect(await value.addPastMonths(phone, planned)).toEqual({ status: 'saved', written: [], same: [], left: ['phone_2026-10', 'phone_2026-11'] })
    render(); await settle()
    expect(F.writes).toEqual([])
    expect(value.undoAction).toBeFalsy()
    expect(value.notice?.text ?? value.notice).toBe('Past months of Comet Mobile: nothing added. Left as they were: Oct 2026 and Nov 2026, filled in on another phone first.')
  })

  it('Undo removes the rows written, not the ones planned, when a line was dropped between the sheet\'s draw and the tap', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 9 })
    expect(planned.map((r) => r.id)).toEqual(['phone_2026-09', 'phone_2026-10', 'phone_2026-11'])
    // November arrives on this phone after the sheet planned it (stillFree drops it).
    F.cols.get('instances').set(nov.id, nov); for (const sub of F.subs) sub()
    render()
    const before = dump()
    expect((await value.addPastMonths(phone, planned)).written).toEqual(['phone_2026-09', 'phone_2026-10'])
    render(); await settle()
    F.writes = []
    await value.undoAction.undo()
    render(); await settle()
    expect(F.writes.map(([k, ref]) => [k, ref.id])).toEqual([['delete', 'phone_2026-09'], ['delete', 'phone_2026-10']])
    expect(storedDoc('instances', nov.id)).toEqual(nov)
    expect(dump()).toEqual(before)
  })

  it('with no connection nothing is queued: nothing written, no Undo, and it says why', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 10 })
    F.tx.fail = Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' })
    const before = dump()
    expect(await value.addPastMonths(phone, planned)).toEqual({ status: 'offline', written: [], same: [], left: [] })
    render(); await settle()
    expect(dump()).toEqual(before)
    expect(F.writes).toEqual([])
    expect(value.undoAction).toBeFalsy()
    expect(value.unsent).toBe(false)
    expect(value.notice?.text ?? value.notice).toBe('Not saved: past months of Comet Mobile. There is no connection to the server, and a past month is written only while the server can check that no other phone filled it in first, so it is not kept to send later. Nothing was changed; try again with signal.')
    // Signal back: the same Save writes.
    F.tx.fail = null
    expect((await value.addPastMonths(phone, planned)).written).toEqual(['phone_2026-10', 'phone_2026-11'])
    render(); await settle()
    // The Not saved notice of the failed try is taken down.
    expect(value.notice).toBeFalsy()
    expect(value.undoAction.label).toBe('Added 2 past entries: Comet Mobile')
  })

  it('while the sheet that saved is still open, it says the outcome itself: no notice is put over it', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 10 })
    F.tx.fail = Object.assign(new Error('offline'), { code: 'unavailable' })
    expect((await value.addPastMonths(phone, planned, () => true)).status).toBe('offline')
    render()
    expect(value.notice).toBeFalsy()
    F.tx.fail = Object.assign(new Error('denied'), { code: 'permission-denied' })
    expect((await value.addPastMonths(phone, planned, () => true)).status).toBe('refused')
    render()
    expect(value.notice).toBeFalsy()
    F.tx.fail = null
    const theirs = { ...nov, amount: -70, notes: 'typed on another phone' }
    delete theirs.id
    F.tx.meanwhile = () => F.cols.get('instances').set('phone_2026-10', theirs)
    expect(await value.addPastMonths(phone, planned, () => true)).toEqual({ status: 'saved', written: ['phone_2026-11'], same: [], left: ['phone_2026-10'] })
    render(); await settle()
    expect(value.notice).toBeFalsy()
    expect(value.undoAction.label).toBe('Added 1 past entry: Comet Mobile')
  })

  it('a refusal by the server, or a failure on this phone, writes nothing and says which', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 10 })
    F.tx.fail = Object.assign(new Error('denied'), { code: 'permission-denied' })
    expect((await value.addPastMonths(phone, planned)).status).toBe('refused')
    render()
    expect(value.notice?.text ?? value.notice).toBe('Not saved: past months of Comet Mobile. The server refused it, so it is back as it was.')
    F.tx.fail = new Error('bad data')
    expect((await value.addPastMonths(phone, planned)).status).toBe('failed')
    render()
    expect(value.notice?.text ?? value.notice).toBe('Not saved: past months of Comet Mobile. It went wrong on this phone before it was sent, so nothing was changed.')
    expect(F.writes).toEqual([])
    expect(value.undoAction).toBeFalsy()
  })

  it('while it is on its way it counts as unsent, and its Undo comes once the server has it', async () => {
    seed(ALL, {})
    F.hold = true
    const planned = plan(phone, { y: 2026, m: 10 })
    const going = value.addPastMonths(phone, planned)
    await Promise.resolve(); await Promise.resolve()
    render()
    expect(value.unsent).toBe(true)
    expect(value.undoAction).toBeFalsy()
    await new Promise((r) => setTimeout(r, 0))
    F.held.forEach((res) => res()); F.held = []
    expect((await going).written).toEqual(['phone_2026-10', 'phone_2026-11'])
    render(); await settle()
    expect(value.unsent).toBe(false)
    expect(value.undoAction.label).toBe('Added 2 past entries: Comet Mobile')
  })

  it('a second Save of the bill while one is on its way writes nothing', async () => {
    seed(ALL, {})
    F.hold = true
    const planned = plan(phone, { y: 2026, m: 10 })
    const first = value.addPastMonths(phone, planned)
    expect(await value.addPastMonths(phone, planned)).toEqual({ status: 'busy', written: [], same: [], left: [] })
    await new Promise((r) => setTimeout(r, 0))
    F.held.forEach((res) => res()); F.held = []
    expect((await first).written).toEqual(['phone_2026-10', 'phone_2026-11'])
    expect(F.tx.runs).toBe(1)
    expect(F.commits).toEqual([2])
  })

  it('the longest list, every two weeks for three years, is one transaction', async () => {
    const pay = { key: 'pay', name: 'Harbor Payroll', category: 'Income', type: 'Income', active: true, amount: 2100,
      frequency: 'biweekly', anchorDate: '2026-11-27', dueDay: 27, autopay: true, sortOrder: 6 }
    seed([...ALL, pay], {})
    const planned = plan(pay, { y: 2023, m: 12 }, () => '2100')
    expect(planned.length).toBeGreaterThanOrEqual(78)
    expect((await value.addPastMonths(pay, planned)).written).toHaveLength(planned.length)
    expect(F.tx.runs).toBe(1)
    expect(F.commits).toEqual([planned.length])
  })
})

describe('the saved rows read as history', () => {
  it('are never due, late or missed, and the autopay sweep leaves them alone', async () => {
    seed(ALL, {})
    await value.addPastMonths(phone, plan(phone, { y: 2026, m: 6 }))
    render(); await settle()
    F.writes = []
    render(); await settle()
    expect(F.writes).toEqual([])
    expect(missedBills(value.instances, today).filter((i) => i.templateKey === 'phone')).toEqual([])
  })

  it('count in the month\'s totals as paid', async () => {
    seed(ALL, {})
    expect(monthTotals(forMonth(value.instances, 2026, 9)).expense).toBe(0)
    await value.addPastMonths(phone, plan(phone, { y: 2026, m: 9 }))
    render(); await settle()
    expect(monthTotals(forMonth(value.instances, 2026, 9)).expense).toBe(-61)
  })

  it('are the history a new row\'s figure comes from', async () => {
    seed(ALL, {})
    expect(value.effectiveAmount(gym)).toBe(0)
    await value.addPastMonths(gym, plan(gym, { y: 2026, m: 10 }, () => '45'))
    render(); await settle()
    expect(value.effectiveAmount(gym)).toBe(-45)
  })

  it('a card-paid bill\'s rows carry the card from its "since" month on, and nothing card-related is stored', async () => {
    seed(ALL, {})
    await value.addPastMonths(stream, plan(stream, { y: 2026, m: 9 }, () => '14'))
    render(); await settle()
    const read = (m) => value.instances.find((i) => i.id === `stream_2026-${String(m).padStart(2, '0')}`)
    expect(read(9).onCard).toBeUndefined()
    expect(read(10).onCard).toEqual({ key: 'orchard', name: 'Orchard Rewards Card' })
    expect(read(11).onCard).toEqual({ key: 'orchard', name: 'Orchard Rewards Card' })
    for (const m of ['09', '10', '11']) expect('onCard' in storedDoc('instances', `stream_2026-${m}`)).toBe(false)
    // Counted as on the card: out of the month's bank total, as any row of that month is.
    expect(monthTotals(forMonth(value.instances, 2026, 10)).expense).toBe(0)
    expect(monthTotals(forMonth(value.instances, 2026, 9)).expense).toBe(-14)
  })
})

describe('beside the off-schedule rule (lib/offSchedule)', () => {
  // Brookside Water is due Feb, May, Aug and Nov; an untouched October entry is set aside.
  const aside = { id: 'water_2026-10', templateKey: 'water', year: 2026, month: 10, seq: 1, name: 'Brookside Water', category: 'Bill',
    type: 'Expense', dueDay: 2, dueLabel: '2nd', amount: -92, autopay: false, paid: false, userOverride: false, notes: '', estimated: false }
  const waterRows = () => [...F.cols.get('instances').values()].filter((r) => r.templateKey === 'water')
    .map((r) => `${r.year}-${r.month}`).sort()

  it('the set-aside month is never a line; Save writes the scheduled months and leaves it as the one row of its month', async () => {
    seed(ALL, { [aside.id]: aside })
    expect(value.instances.some((r) => r.id === aside.id)).toBe(false)
    expect(value.offSchedule.map((r) => r.id)).toEqual([aside.id])
    const rows = [...value.instances, ...value.offSchedule]
    const planned = pastRowsToWrite(water, pastLines(water, { y: 2026, m: 1 }, today, rows), () => ({ keep: true, text: '92' }))
    expect(planned.map((r) => r.id)).toEqual(['water_2026-02', 'water_2026-05', 'water_2026-08', 'water_2026-11'])
    expect(await value.addPastMonths(water, planned)).toEqual({ status: 'saved', written: planned.map((r) => r.id), same: [], left: [] })
    render(); await settle()
    expect(storedDoc('instances', aside.id)).toEqual(aside)
    expect(waterRows()).toEqual(['2026-10', '2026-11', '2026-2', '2026-5', '2026-8'])
    expect(value.offSchedule.map((r) => r.id)).toEqual([aside.id])
  })

  it('a row planned for that month anyway (by its id or another) is left out: never a second row of the bill in it', async () => {
    seed(ALL, { [aside.id]: aside })
    const [feb] = pastRowsToWrite(water, pastLines(water, { y: 2026, m: 2 }, today, value.instances), () => ({ keep: true, text: '92' }))
    const inOct = (id) => ({ ...feb, id, data: { ...feb.data, id, year: 2026, month: 10 } })
    const planned = [feb, inOct(aside.id), inOct('water_2026-10_2')]
    expect(await value.addPastMonths(water, planned)).toEqual({ status: 'saved', written: ['water_2026-02'], same: [], left: [aside.id, 'water_2026-10_2'] })
    render(); await settle()
    // Only Save's transaction touches the bill's rows (the month's own rows of other bills are written as ever).
    expect(F.tx.reads).toEqual(['water_2026-02'])
    expect(F.writes.filter(([, ref]) => ref.id.startsWith('water_')).map(([k, ref]) => [k, ref.id])).toEqual([['set', 'water_2026-02']])
    expect(storedDoc('instances', aside.id)).toEqual(aside)
    expect(waterRows().filter((m) => m === '2026-10')).toEqual(['2026-10'])
  })
})

describe('a Save whose answer was lost', () => {
  const ids = ['phone_2026-10', 'phone_2026-11']
  it('the SDK runs it again and finds its own rows: saved as asked, never "another phone", no Undo for what it cannot know it wrote', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 10 })
    F.tx.lose = true
    expect(await value.addPastMonths(phone, planned)).toEqual({ status: 'saved', written: [], same: ids, left: [] })
    render(); await settle()
    expect(F.tx.runs).toBe(2)
    expect(F.commits).toEqual([2, 0])
    for (const p of planned) expect(storedDoc('instances', p.id)).toEqual(p.data)
    expect(value.undoAction).toBe(null)
    const said = value.notice?.text ?? value.notice
    expect(said).toBe('Past months of Comet Mobile: saved as asked. Oct 2026 and Nov 2026 hold exactly what you asked for, with no Undo, as this phone cannot tell it wrote them: until the app is closed, Past months of the bill has Remove beside each.')
    expect(said).not.toMatch(/another phone|Nothing|nothing added/)
    // Tapped again from the same lines: this phone sees them now, and still reads them as asked.
    expect(await value.addPastMonths(phone, planned)).toEqual({ status: 'saved', written: [], same: ids, left: [] })
    expect(F.tx.runs).toBe(2)
  })

  it('the call ends in "unavailable" after the server applied it: not sure, never "not saved" or "nothing was changed", no Undo', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 10 })
    F.tx.failAfter = Object.assign(new Error('unavailable'), { code: 'unavailable' })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await value.addPastMonths(phone, planned)).toEqual({ status: 'unsure', why: 'lost', at: expect.any(Number), written: [], same: [], left: [] })
    err.mockRestore()
    render(); await settle()
    for (const p of planned) expect(storedDoc('instances', p.id)).toEqual(p.data)
    expect(value.undoAction).toBe(null)
    const said = value.notice?.text ?? value.notice
    expect(said).toBe('Past months of Comet Mobile: not sure they were saved. The connection was lost after Save was sent, so this phone cannot tell whether the server took it. Open Past months of the bill once you have signal: its months show what is there, with Remove beside an entry just as you asked for it until the app is closed.')
    expect(said).not.toMatch(/Not saved|Nothing was changed/)
  })

  it('with no connection before anything was sent, it is still "Not saved" and nothing was changed', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 10 })
    F.tx.fail = Object.assign(new Error('unavailable'), { code: 'unavailable' })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await value.addPastMonths(phone, planned)).status).toBe('offline')
    err.mockRestore()
  })

  it('in one Save: a month as asked, a month another phone filled differently, the rest written; Undo only for those written', async () => {
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 8 })
    expect(planned.map((r) => r.id)).toEqual(['phone_2026-08', 'phone_2026-09', 'phone_2026-10', 'phone_2026-11'])
    // Between the reads and the commit: Sep just as asked, Oct with another figure.
    F.tx.meanwhile = () => {
      F.cols.get('instances').set('phone_2026-09', { ...planned[1].data })
      F.cols.get('instances').set('phone_2026-10', { ...planned[2].data, amount: -70 })
    }
    expect(await value.addPastMonths(phone, planned)).toEqual({ status: 'saved', written: ['phone_2026-08', 'phone_2026-11'], same: ['phone_2026-09'], left: ['phone_2026-10'] })
    render(); await settle()
    expect(value.notice?.text ?? value.notice).toBe('Past months of Comet Mobile: 2 added. Sep 2026 holds exactly what you asked for, with no Undo, as this phone cannot tell it wrote it: until the app is closed, Past months of the bill has Remove beside it. Left as it was: Oct 2026, filled in on another phone first.')
    await value.undoAction.undo()
    render(); await settle()
    expect([...F.cols.get('instances').keys()].filter((k) => k.startsWith('phone_2026-')).sort()).toEqual(['phone_2026-09', 'phone_2026-10'])
  })

  it('an answer that comes after a sign-out offers no Undo, and is said in words when that account signs in again; another account hears only that something ended', async () => {
    for (const next of ['u1', 'u2']) {
      seed(ALL, {})
      AUTH.cb({ uid: 'u1' }); render(); await settle()
      const planned = plan(phone, { y: 2026, m: 10 })
      F.hold = true
      const going = value.addPastMonths(phone, planned)
      for (let i = 0; i < 20 && !F.held.length; i++) await Promise.resolve()
      expect(F.held.length).toBe(1)
      AUTH.cb(null)
      render()
      F.held.splice(0).forEach((r) => r())
      // What the server did, as it did it (the sheet notes it), with nothing to Undo.
      expect(await going).toEqual({ status: 'saved', written: ids, same: [], left: [], noUndo: true })
      render()
      expect(value.undoAction).toBe(null)
      expect(value.notice).toBe(null)   // no one is signed in to read it
      AUTH.cb({ uid: next }); render()
      expect(value.notice.text).toBe(next === 'u1'
        ? 'Past months of Comet Mobile: 2 added. They were added by a Save that ended after the sign-in changed, so there is no Undo: until the app is closed, Past months of the bill has Remove beside each.'
        : 'A change made in Past months before the sign-in on this phone changed ended after the change. To see what is stored, sign in to the account it was made in and open Past months of the bill.')
      expect(value.notice.text).not.toMatch(next === 'u1' ? /^$/ : /Comet|Oct|Nov|61/)
    }
  })
})

describe('pastAsAsked: whether an entry is stored exactly as asked', () => {
  it('true only for the same fields and values, its id aside', () => {
    seed(ALL, { [nov.id]: nov })
    const { id, ...data } = nov
    expect(value.pastAsAsked(nov.id, data)).toBe(true)
    expect(value.pastAsAsked(nov.id, { ...data, amount: -60 })).toBe(false)
    expect(value.pastAsAsked(nov.id, { ...data, extra: 1 })).toBe(false)
    expect(value.pastAsAsked('phone_2026-01', data)).toBe(false)
  })
})

describe('Remove on a Past months line (removePastEntry, lead 19:22 M1)', () => {
  const UNAVAILABLE = () => Object.assign(new Error('unavailable'), { code: 'unavailable' })
  // Oct 2026 of the phone bill on the server and on this phone, exactly as a Save asked for it.
  const asked = () => { seed(ALL, {}); const [oct] = plan(phone, { y: 2026, m: 10 }); seed(ALL, { [oct.id]: { ...oct.data } }); return oct }
  // The writes to that month of the bill (the provider's own month writes aside); no delete anywhere else.
  const ops = () => F.writes.filter(([, ref]) => ref.id.startsWith('phone_2026-10')).map(([k, ref, data]) => [k, ref.id, ...(data ? [data] : [])])
  const deletes = () => F.writes.filter(([k]) => k === 'delete').map(([, ref]) => ref.id)
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {})
  const said = () => value.notice?.text ?? value.notice

  it('takes the row off in one transaction that reads it first, only while it reads as asked; its Undo puts back exactly that row', async () => {
    const oct = asked()
    expect(await value.removePastEntry(phone, oct.id, oct.data)).toEqual({ status: 'removed' })
    render(); await settle()
    expect(F.tx.reads).toEqual([oct.id])
    expect(ops()).toEqual([['delete', oct.id]])
    expect(storedDoc('instances', oct.id)).toBeUndefined()
    expect(value.undoAction.label).toBe('Removed: Comet Mobile, Oct 2026')
    await value.undoAction.undo()
    render(); await settle()
    expect(ops()).toEqual([['delete', oct.id], ['set', oct.id, oct.data]])
    expect(storedDoc('instances', oct.id)).toEqual(oct.data)
  })

  it('with no connection nothing is queued: it says not removed, writes nothing, and works again with signal', async () => {
    const oct = asked()
    F.tx.fail = UNAVAILABLE()
    const err = quiet()
    expect(await value.removePastEntry(phone, oct.id, oct.data)).toEqual({ status: 'offline', sent: false, now: null })
    err.mockRestore()
    render(); await settle()
    expect(ops()).toEqual([]); expect(deletes()).toEqual([])
    expect(storedDoc('instances', oct.id)).toEqual(oct.data)
    expect(value.undoAction).toBe(null)
    expect(said()).toBe('Past months of Comet Mobile: Not removed: there is no connection to the server. An entry is removed only while the server can check that it is still just as you asked for it, so Remove is not kept to send later. Tap Remove again once you have signal.')
    // Signal back: nothing was kept to send, and a Remove tapped now works.
    F.tx.fail = null
    render(); await settle()
    expect(ops()).toEqual([]); expect(deletes()).toEqual([])
    expect((await value.removePastEntry(phone, oct.id, oct.data)).status).toBe('removed')
  })

  it("R5: offline tap, another phone corrects the month meanwhile, signal back: the correction is never deleted", async () => {
    const oct = asked()
    F.tx.fail = UNAVAILABLE()
    const err = quiet()
    expect((await value.removePastEntry(phone, oct.id, oct.data)).status).toBe('offline')
    err.mockRestore()
    const corrected = { ...oct.data, amount: -12, notes: 'corrected on the other phone' }
    F.cols.get('instances').set(oct.id, corrected)
    F.subs.forEach((sub) => sub())   // this phone hears of it once there is signal
    F.tx.fail = null
    render(); await settle()
    expect(ops()).toEqual([]); expect(deletes()).toEqual([])
    expect(storedDoc('instances', oct.id)).toEqual(corrected)
    // Tapped again: left as it is (and with this phone's copy changed, the sheet offers no Remove).
    expect(await value.removePastEntry(phone, oct.id, oct.data)).toEqual({ status: 'changed', sent: false, now: corrected })
    expect(storedDoc('instances', oct.id)).toEqual(corrected)
    expect(value.undoAction).toBe(null)
  })

  it('a row changed on the server that this phone has not seen yet, or changed between the read and the commit, is left as it is', async () => {
    const oct = asked()
    const changed = { ...oct.data, amount: -70 }
    F.cols.get('instances').set(oct.id, changed)   // the server's copy; this phone still reads it as asked
    expect(value.pastAsAsked(oct.id, oct.data)).toBe(true)
    expect(await value.removePastEntry(phone, oct.id, oct.data)).toEqual({ status: 'changed', sent: false, now: changed })
    expect(ops()).toEqual([]); expect(deletes()).toEqual([])
    expect(storedDoc('instances', oct.id)).toEqual(changed)
    // Between the read and the commit: the SDK runs it again and finds the change.
    const again = asked()
    F.tx.meanwhile = () => F.cols.get('instances').set(again.id, { ...again.data, paid: false })
    expect((await value.removePastEntry(phone, again.id, again.data)).status).toBe('changed')
    expect(ops()).toEqual([]); expect(deletes()).toEqual([])
    expect(storedDoc('instances', again.id)).toEqual({ ...again.data, paid: false })
    // A commit turned down because the row changed is no lost connection: the words say only what is there.
    render()
    expect(said()).toBe('Past months of Comet Mobile: Oct 2026 holds an entry another phone changed or wrote. It is left as it is.')
  })

  it('a row already gone: nothing removed, nothing written, no Undo', async () => {
    const oct = asked()
    F.cols.get('instances').delete(oct.id)
    expect(await value.removePastEntry(phone, oct.id, oct.data)).toEqual({ status: 'gone', sent: false, now: null })
    expect(ops()).toEqual([]); expect(deletes()).toEqual([])
    render()
    expect(value.undoAction).toBe(null)
    expect(said()).toBe('Past months of Comet Mobile: Nothing removed: the entry for Oct 2026 is no longer there.')
  })

  it('its Undo never writes over a row that appeared since: at its id on the server, or another entry of the bill in that month on this phone', async () => {
    let oct = asked()
    await value.removePastEntry(phone, oct.id, oct.data)
    render(); await settle()
    const theirs = { ...oct.data, amount: -66 }
    F.cols.get('instances').set(oct.id, theirs)   // on the server, not yet on this phone
    await value.undoAction.undo()
    render(); await settle()
    expect(ops()).toEqual([['delete', oct.id]])
    expect(storedDoc('instances', oct.id)).toEqual(theirs)
    expect(said()).toBe('Not put back: Oct 2026 of Comet Mobile has an entry again, so the removed one is not written over it. It is left as it is.')

    oct = asked()
    await value.removePastEntry(phone, oct.id, oct.data)
    render(); await settle()
    const extra = { ...oct.data, seq: 2, amount: -30, paid: false }
    F.cols.get('instances').set('phone_2026-10_x', extra)
    F.subs.forEach((sub) => sub())   // this phone hears of it
    render(); await settle()
    const runs = F.tx.runs
    await value.undoAction.undo()
    render(); await settle()
    expect(F.tx.runs).toBe(runs)
    expect(ops()).toEqual([['delete', oct.id]])
    expect(storedDoc('instances', oct.id)).toBeUndefined()
    expect(said()).toContain('Not put back: Oct 2026 of Comet Mobile has an entry again')
  })

  it('its Undo with no connection queues nothing, says the entry is still removed and how to put it back without an Undo; a later tap still works', async () => {
    const oct = asked()
    await value.removePastEntry(phone, oct.id, oct.data)
    render(); await settle()
    const undo = value.undoAction.undo
    F.tx.fail = UNAVAILABLE()
    const err = quiet()
    await undo()
    err.mockRestore()
    render(); await settle()
    expect(ops()).toEqual([['delete', oct.id]])
    // S2: the bar does not stay up, so the words do not send the person to it.
    expect(said()).toBe('Not undone: there is no connection to the server, so the entry for Oct 2026 of Comet Mobile is still removed. Nothing was kept to send later. To put it back, open Past months of the bill once you have signal, keep Oct 2026 at $61 and Save.')
    expect(said()).not.toMatch(/Undo again|Tap Undo/)
    F.tx.fail = null
    await undo()
    render(); await settle()
    expect(storedDoc('instances', oct.id)).toEqual(oct.data)
  })

  it('a lost answer never reads falsely: the SDK runs it again and finds it gone (cannot tell who took it), or the call ends in "unavailable" (not sure); no Undo either way', async () => {
    let oct = asked()
    F.tx.lose = true
    expect(await value.removePastEntry(phone, oct.id, oct.data)).toEqual({ status: 'gone', sent: true, now: null })
    render(); await settle()
    expect(storedDoc('instances', oct.id)).toBeUndefined()
    expect(value.undoAction).toBe(null)
    expect(said()).toBe('Past months of Comet Mobile: The entry for Oct 2026 is no longer there. This phone cannot tell whether this Remove took it or another phone did, so there is no Undo for it.')

    oct = asked()
    F.tx.failAfter = UNAVAILABLE()
    const err = quiet()
    expect(await value.removePastEntry(phone, oct.id, oct.data)).toEqual({ status: 'unsure', why: 'lost', at: expect.any(Number), sent: false, now: null })
    err.mockRestore()
    render(); await settle()
    expect(value.undoAction).toBe(null)
    expect(said()).toBe('Past months of Comet Mobile: Not sure it was removed: the connection was lost after Remove was sent, so this phone cannot tell whether the server took it. Once there is signal, Oct 2026 shows what is there.')
    expect(said()).not.toMatch(/Not removed|Nothing removed/)
  })

  it('an Undo whose answer was lost and is run again finds the row back as it was: no false "not put back"', async () => {
    const oct = asked()
    await value.removePastEntry(phone, oct.id, oct.data)
    render(); await settle()
    F.tx.lose = true
    await value.undoAction.undo()
    render(); await settle()
    expect(storedDoc('instances', oct.id)).toEqual(oct.data)
    expect(String(said() ?? '')).not.toContain('Not put back')
  })

  it('a second tap while one is on its way does nothing; an answer after a sign-out offers no Undo and is said at the next sign-in', async () => {
    const oct = asked()
    AUTH.cb({ uid: 'u1' }); render(); await settle()
    F.hold = true
    const going = value.removePastEntry(phone, oct.id, oct.data)
    for (let i = 0; i < 20 && !F.held.length; i++) await Promise.resolve()
    expect(await value.removePastEntry(phone, oct.id, oct.data)).toEqual({ status: 'busy' })
    AUTH.cb(null)
    render()
    F.held.splice(0).forEach((r) => r())
    expect((await going).status).toBe('removed')
    render()
    expect(value.undoAction).toBe(null)
    AUTH.cb({ uid: 'u1' }); render()
    expect(said()).toBe('Past months of Comet Mobile: the entry for Oct 2026 was removed, by a Remove that ended after the sign-in changed. There is no Undo for it. To put it back, open Past months of the bill, keep Oct 2026 at $61 and Save.')
  })

  it('when the sheet that asked is still open it says nothing in the app notice', async () => {
    const oct = asked()
    F.cols.get('instances').delete(oct.id)
    await value.removePastEntry(phone, oct.id, oct.data, () => true)
    render()
    expect(said()).toBeFalsy()
  })
})

const { pastWroteOf, _clearPastAsked } = await import('./pastAsked.js')
describe('Undo of a Save goes through the server check too (lead 00:01 M2)', () => {
  const UNAVAILABLE = () => Object.assign(new Error('unavailable'), { code: 'unavailable' })
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {})
  const said = () => value.notice?.text ?? value.notice
  // Aug to Nov 2026 of the phone bill saved; the writes to them after that.
  async function saved() {
    _clearPastAsked()
    seed(ALL, {})
    const planned = plan(phone, { y: 2026, m: 8 })
    await value.addPastMonths(phone, planned)
    render(); await settle()
    F.writes = []; F.commits = []
    return planned
  }
  const ops = () => F.writes.filter(([, ref]) => /^phone_2026-(08|09|10|11)/.test(ref.id)).map(([k, ref]) => [k, ref.id])
  const deletes = () => F.writes.filter(([k]) => k === 'delete').map(([, ref]) => ref.id)
  const hear = () => F.subs.forEach((s) => s())

  it('takes out only the rows that still read as the Save wrote them; a row changed since is left, and the words say which and what it holds', async () => {
    const planned = await saved()
    const sep = planned[1]
    const corrected = { ...sep.data, amount: -12, notes: 'corrected on the other phone' }
    F.cols.get('instances').set(sep.id, corrected); hear()
    render(); await settle()
    await value.undoAction.undo()
    render(); await settle()
    expect(deletes().sort()).toEqual(['phone_2026-08', 'phone_2026-10', 'phone_2026-11'])
    expect(storedDoc('instances', sep.id)).toEqual(corrected)
    expect(said()).toBe('Undo of the past entries of Comet Mobile: Aug 2026, Oct 2026 and Nov 2026 taken out. Left as it is, changed since this Save wrote it: Sep 2026 (now $12, paid).')
  })

  it('the online race: another phone corrects a month between the read and the commit; the server check leaves it', async () => {
    const planned = await saved()
    const aug = planned[0]
    F.tx.meanwhile = () => F.cols.get('instances').set(aug.id, { ...aug.data, amount: -12 })
    await value.undoAction.undo()
    render(); await settle()
    expect(storedDoc('instances', aug.id)).toEqual({ ...aug.data, amount: -12 })
    expect(deletes()).not.toContain(aug.id)
    expect(said()).toContain('Left as it is, changed since this Save wrote it: Aug 2026 (now $12, paid).')
  })

  it('a row already gone is no error, and nothing else is said when every row came out', async () => {
    const planned = await saved()
    F.cols.get('instances').delete(planned[2].id); hear()
    render(); await settle()
    await value.undoAction.undo()
    render(); await settle()
    for (const p of planned) expect(storedDoc('instances', p.id)).toBeUndefined()
    expect(said()).toBe('Undo of the past entries of Comet Mobile: Aug 2026, Sep 2026 and Nov 2026 taken out. Oct 2026 was already gone.')
    const again = await saved()
    await value.undoAction.undo()
    render(); await settle()
    for (const p of again) expect(storedDoc('instances', p.id)).toBeUndefined()
    expect(said()).toBeFalsy()
  })

  it('with no connection nothing is queued: no write then or after, the words say nothing was undone and where Remove is, and the rows get it', async () => {
    const planned = await saved()
    F.tx.fail = UNAVAILABLE()
    const err = quiet()
    await value.undoAction.undo()
    err.mockRestore()
    render(); await settle()
    expect(ops()).toEqual([]); expect(deletes()).toEqual([])
    expect(said()).toBe('Not undone: there is no connection to the server, so the 4 past entries of Comet Mobile are still in. Nothing was kept to send later. Once you have signal, open Past months of the bill: until this app is closed, a month still holding the entry this Save wrote has Remove beside it.')
    expect(said()).not.toMatch(/Undo again|Tap Undo/)
    expect([...pastWroteOf('phone').keys()]).toEqual(planned.map((p) => p.id))
    // The reader's offline queue: another phone corrects Aug, signal returns: nothing was kept to send.
    F.cols.get('instances').set(planned[0].id, { ...planned[0].data, amount: -12 }); hear()
    F.tx.fail = null
    render(); await settle()
    expect(deletes()).toEqual([])
    expect(storedDoc('instances', planned[0].id)).toEqual({ ...planned[0].data, amount: -12 })
  })

  it('its own answer lost: run again it finds the rows gone and cannot tell who took them; or "unavailable" after the commit: not sure. Nothing claimed either way', async () => {
    let planned = await saved()
    F.tx.lose = true
    await value.undoAction.undo()
    render(); await settle()
    for (const p of planned) expect(storedDoc('instances', p.id)).toBeUndefined()
    expect(said()).toBe('Undo of the past entries of Comet Mobile: Aug 2026, Sep 2026, Oct 2026 and Nov 2026 are no longer there; this phone cannot tell whether this Undo took them or another phone did.')
    expect(said()).not.toMatch(/nothing taken out|already gone/)

    planned = await saved()
    F.tx.failAfter = UNAVAILABLE()
    const err = quiet()
    await value.undoAction.undo()
    err.mockRestore()
    render(); await settle()
    expect(said()).toBe('Not sure the 4 past entries of Comet Mobile were taken out: the connection was lost after Undo was sent, so this phone cannot tell whether the server took it. Once you have signal, open Past months of the bill: until this app is closed, a month still holding the entry this Save wrote has Remove beside it.')
    expect([...pastWroteOf('phone').keys()]).toEqual(planned.map((p) => p.id))
  })

  it('every row changed since: nothing taken out, said plainly', async () => {
    const planned = await saved()
    for (const p of planned) F.cols.get('instances').set(p.id, { ...p.data, paid: false })
    hear(); render(); await settle()
    await value.undoAction.undo()
    render(); await settle()
    expect(deletes()).toEqual([])
    expect(said()).toBe('Undo of the past entries of Comet Mobile: nothing taken out. Left as they are, changed since this Save wrote them: Aug 2026 (now $61, not marked paid), Sep 2026 (now $61, not marked paid), Oct 2026 (now $61, not marked paid) and Nov 2026 (now $61, not marked paid).')
  })
})
