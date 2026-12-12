// The data layer getting a waiting view confirmed again (lib/reconnect): while the
// rows and bills stay unconfirmed, once this session's view was the server's, the
// way to the server is tried at the gaps probeGap gives and the SDK's network is
// restarted only when the way comes back after it was gone (or the app is shown
// again), never during a transaction, never twice at once, and always left on.
// DataProvider runs on stand-in hooks and an in-memory Firestore, with a stand-in
// window, document and fetch. Made-up data only.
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
  // The SDK's network switch: each switch is counted, in order, when the SDK runs it. The SDK
  // runs them in its one queue, in the order asked, each once the one before has answered.
  f.net = []
  // netOff and netOn stand in for the SDK's switch (a test can make one hang or throw).
  f.netOff = async () => {}
  f.netOn = async () => {}
  f.queue = Promise.resolve()
  const queued = (what, run) => {
    const out = f.queue.then(() => { f.net.push(what); return run() })
    f.queue = out.catch(() => {})
    return out
  }
  f.api.disableNetwork = (...x) => queued('off', () => f.netOff(...x))
  f.api.enableNetwork = (...x) => queued('on', () => f.netOn(...x))
  f.DEL = DEL
  return f
})

// The write pass (lib/writePass) is noted in testing/passLog and kept out of F's own records of
// writes, which stay the household data a save wrote.
vi.mock('firebase/firestore', async () => (await import('../testing/passLog.js')).withPassLog(F.api))
// Every save in a test carried the write pass, last in its batch (testing/passLog).
beforeEach(resetCommitLog)
afterEach(expectPassesRight)
// Signed in as u1 at once; AUTH.cb signs in someone else later.
const AUTH = vi.hoisted(() => ({ cb: null }))
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a, cb) => { AUTH.cb = cb; cb({ uid: 'u1' }); return () => {} }, signOut: () => {} }))
// The Firestore instance describes its settings as the real one does (Firestore.toJSON).
vi.mock('../firebase', () => ({ auth: {}, db: { toJSON: () => ({ settings: { host: 'firestore.example.test', ssl: true } }) } }))
vi.mock('./dates', async (orig) => ({ ...(await orig()), todayParts: () => ({ y: 2026, m: 12, day: 4 }) }))

// A stand-in browser: the page's visibility, its listeners, and the way to the
// server (NET.through false: every try fails at once; NET.calls: each try).
const NET = { through: true, calls: [] }
const listeners = { window: new Map(), document: new Map() }
const target = (name) => ({
  addEventListener: (k, fn) => listeners[name].set(k, [...(listeners[name].get(k) || []), fn]),
  removeEventListener: (k, fn) => listeners[name].set(k, (listeners[name].get(k) || []).filter((f) => f !== fn)),
})
const fire = (name, k) => (listeners[name].get(k) || []).forEach((fn) => fn())
const hide = () => { document.visibilityState = 'hidden'; fire('document', 'visibilitychange') }
const show = () => { document.visibilityState = 'visible'; fire('document', 'visibilitychange') }

const { DataProvider } = await import('./DataContext.jsx')
const { RECONNECT, probeGap } = await import('./reconnect.js')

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
// Moves the clock on, letting every timer and answer due run, then draws again.
const pass = async (ms) => { await vi.advanceTimersByTimeAsync(ms); return render() }
// The server's copy lost (every answer now from this phone's cache), or back.
const unconfirm = () => { F.fromCache = true; F.subs.forEach((s) => s()); return render() }
const confirm = () => { F.fromCache = false; F.subs.forEach((s) => s()); return render() }
const offs = () => F.net.filter((x) => x === 'off').length
// A promise and the function that settles it.
const gate = () => { let open; const p = new Promise((res) => { open = res }); return { p, open } }

const phone = { key: 'phone', name: 'Comet Mobile', category: 'Bill', type: 'Expense', active: true, amount: -61,
  frequency: 'monthly', dueDay: 12, dueLabel: '12th', autopay: true, sortOrder: 1 }
const row = (m) => ({ id: `phone_2026-${String(m).padStart(2, '0')}`, data: { templateKey: 'phone', year: 2026, month: m, seq: 1, name: 'Comet Mobile', category: 'Bill',
  type: 'Expense', dueDay: 12, dueLabel: '12th', amount: -61, autopay: true, paid: true, userOverride: false, notes: '', estimated: false } })

function seed({ cached = false } = {}) {
  F.cols = new Map(); F.subs = []; F.writes = []; F.commits = []; F.fromCache = cached; F.hold = false; F.held = []; F.net = []
  F.netOff = async () => {}; F.netOn = async () => {}; F.queue = Promise.resolve()
  F.tx = { runs: 0, reads: [], fail: null, meanwhile: null }
  H.slots = []
  F.cols.set('templates', new Map([[phone.key, { ...phone }]]))
  F.cols.set('instances', new Map())
  F.cols.set('properties', new Map()); F.cols.set('missions', new Map())
  return render()
}
// The view unconfirmed with no way through for `ms`, then the way back: the
// next try (at most PROBE_STEPS' gap later) gets through. Returns when that try
// has been made; a restart is then owed and due GRACE_MS later.
const outage = async (ms) => {
  NET.through = false
  unconfirm()
  await pass(ms)
  NET.through = true
  const before = NET.calls.length
  for (let i = 0; i < 400 && NET.calls.length === before; i++) await pass(10)
  expect(NET.calls.length).toBe(before + 1)
}
// Tries made in `ms` of a wait with no way through, by the schedule.
const triesIn = (ms) => { let n = 0; for (let t = RECONNECT.FIRST_MS; t <= ms; t += probeGap(t)) n++; return n }

beforeEach(() => {
  vi.useFakeTimers()
  value = null
  NET.through = true; NET.calls = []
  listeners.window.clear(); listeners.document.clear()
  globalThis.window = target('window')
  globalThis.document = { visibilityState: 'visible', ...target('document') }
  globalThis.fetch = vi.fn(async (url) => { NET.calls.push(url); if (!NET.through) throw new TypeError('Failed to fetch'); return { type: 'opaque' } })
})
afterEach(() => {
  vi.useRealTimers()
  delete globalThis.window; delete globalThis.document; delete globalThis.fetch
})

describe('a household whose view stays the server\'s', () => {
  it('never tries the way to the server, never restarts anything, writes nothing', async () => {
    seed()
    expect(value.viewConfirmed).toBe(true)
    await pass(5 * 60_000)
    expect(NET.calls).toEqual([])
    expect(F.net).toEqual([])
    expect(F.writes).toEqual([])
  })
  it('a wait shorter than FIRST_MS (a change on its way) is not even tried', async () => {
    seed()
    unconfirm()
    await pass(RECONNECT.FIRST_MS - 1)
    confirm()
    await pass(60_000)
    expect(NET.calls).toEqual([])
    expect(F.net).toEqual([])
  })
  it('nothing new is handed to the screens (no offer, no flag)', () => {
    seed()
    expect(value).not.toHaveProperty('retryConnection')
    expect(value).not.toHaveProperty('connectionStalled')
  })
})

describe('a slow network that is working: tried, never restarted', () => {
  it('the way through all along, the view waiting ten minutes: tries by the schedule, no restart', async () => {
    seed()
    unconfirm()
    await pass(10 * 60_000)
    expect(NET.calls).toHaveLength(triesIn(10 * 60_000))
    expect(NET.calls.every((u) => u === 'https://firestore.example.test/')).toBe(true)
    expect(F.net).toEqual([])
  })
  it('tries that never answer (they time out) then the view confirmed: no restart', async () => {
    seed()
    globalThis.fetch = vi.fn((url, { signal }) => { NET.calls.push(url); return new Promise((_r, rej) => signal.addEventListener('abort', () => rej(new Error('aborted')))) })
    unconfirm()
    await pass(60_000)
    expect(NET.calls.length).toBeGreaterThan(10)
    confirm()
    await pass(60_000)
    expect(F.net).toEqual([])
  })
})

describe('the way to the server gone, then back', () => {
  it('restarted once, GRACE_MS after the first try that got through, and the tries stop once confirmed', async () => {
    seed()
    await outage(25_000)
    expect(F.net).toEqual([])
    await pass(RECONNECT.GRACE_MS - 1)
    expect(F.net).toEqual([])
    await pass(1)
    expect(F.net).toEqual(['off', 'on'])
    // still waiting: nothing more while the way stays through
    await pass(5 * 60_000)
    expect(F.net).toEqual(['off', 'on'])
    confirm()
    const tries = NET.calls.length
    await pass(10 * 60_000)
    expect(NET.calls.length).toBe(tries)
    expect(F.writes).toEqual([])
    expect(F.commits).toEqual([])
  })
  it('the view confirmed within the grace: left to the SDK, nothing restarted', async () => {
    seed()
    await outage(25_000)
    await pass(RECONNECT.GRACE_MS - 100)
    confirm()
    await pass(60_000)
    expect(F.net).toEqual([])
  })
  it('after two minutes gone: restarted within PROBE_STEPS\' 4 s gap plus GRACE_MS of the way back', async () => {
    seed()
    NET.through = false
    unconfirm()
    await pass(120_000)
    NET.through = true
    await pass(4000 + RECONNECT.GRACE_MS)
    expect(F.net).toEqual(['off', 'on'])
  })
  it('the way gone again: each return is a new restart owed', async () => {
    seed()
    await outage(20_000)
    await pass(RECONNECT.GRACE_MS)
    expect(offs()).toBe(1)
    NET.through = false
    await pass(20_000)
    expect(offs()).toBe(1)
    NET.through = true
    await pass(probeGap(60_000) + RECONNECT.GRACE_MS)
    expect(offs()).toBe(2)
  })
  it('the way gone again before a restart owed was made (held by a transaction): the restart is no longer owed', async () => {
    seed()
    F.hold = true
    const saving = value.addPastMonths(phone, [row(7)])
    await pass(0)
    await outage(10_000)
    await pass(RECONNECT.GRACE_MS)
    expect(F.net).toEqual([])
    NET.through = false
    await pass(5000)
    F.held.shift()()
    await saving
    await pass(60_000)
    expect(F.net).toEqual([])
  })
  it('the browser saying it is online again just after the way came back puts the restart off to GAP_MS after it', async () => {
    seed()
    await outage(25_000)
    await pass(1500)
    fire('window', 'online')
    // without the online event the restart would be made by now (GRACE_MS after the way came back)
    await pass(RECONNECT.GAP_MS - 500)
    expect(F.net).toEqual([])
    await pass(500)
    expect(F.net).toEqual(['off', 'on'])
  })
  it('the browser saying it is online again counts as a restart: none within GAP_MS of it', async () => {
    seed()
    NET.through = false
    unconfirm()
    await pass(30_000)
    NET.through = true
    fire('window', 'online')
    await pass(RECONNECT.GAP_MS - 1)
    expect(F.net).toEqual([])
    await pass(1)
    expect(F.net).toEqual(['off', 'on'])
  })
})

describe('a phone with no way to the server is not hammered', () => {
  it('an hour with the app open and on screen: the tries by the schedule, one a minute at the end, no restart', async () => {
    seed()
    NET.through = false
    unconfirm()
    await pass(50 * 60_000)
    const at50 = NET.calls.length
    await pass(10 * 60_000)
    expect(NET.calls).toHaveLength(triesIn(60 * 60_000))
    expect(NET.calls.length - at50).toBe(10)
    expect(F.net).toEqual([])
  })
  it('out of sight: no tries and no restarts, however long; shown again with the way back: tried at once, restarted GRACE_MS later', async () => {
    seed()
    NET.through = false
    unconfirm()
    await pass(10_000)
    hide()
    const tries = NET.calls.length
    await pass(60 * 60_000)
    expect(NET.calls.length).toBe(tries)
    NET.through = true
    await pass(60_000)
    expect(NET.calls.length).toBe(tries)
    expect(F.net).toEqual([])
    show()
    await pass(0)
    expect(NET.calls.length).toBe(tries + 1)
    await pass(RECONNECT.GRACE_MS)
    expect(F.net).toEqual(['off', 'on'])
  })
  it('out of sight through the whole outage, the way already back when shown (no try ever failed): restarted all the same', async () => {
    seed()
    unconfirm()
    hide()
    await pass(5 * 60_000)
    expect(NET.calls).toEqual([])
    show()
    await pass(RECONNECT.GRACE_MS)
    expect(NET.calls).toHaveLength(1)
    expect(F.net).toEqual(['off', 'on'])
  })
  it('shown again with the way still gone: tried, not restarted', async () => {
    seed()
    NET.through = false
    unconfirm()
    hide()
    await pass(60_000)
    show()
    await pass(30_000)
    expect(NET.calls.length).toBeGreaterThan(0)
    expect(F.net).toEqual([])
  })
})

describe('never tried before this session\'s view was the server\'s once', () => {
  it('the app opened with no signal: no tries and no restarts', async () => {
    seed({ cached: true })
    expect(value.viewConfirmed).toBe(false)
    await pass(5 * 60_000)
    expect(NET.calls).toEqual([])
    expect(F.net).toEqual([])
  })
  it('someone else signs in: their first wait is a new session\'s, not tried', async () => {
    seed()
    F.fromCache = true
    AUTH.cb({ uid: 'u2' })
    render()
    expect(value.viewConfirmed).toBe(false)
    await pass(5 * 60_000)
    expect(NET.calls).toEqual([])
    expect(F.net).toEqual([])
  })
})

// The app waits at most 30 s for a transaction (lib/txLimit TX_LIMIT_MS); the outages below end
// within it, so the answer comes while the app still waits. Past it, see 'a transaction the app
// stopped waiting for'.
describe('never during a transaction', () => {
  it('a Past months Save under way: the restart owed waits for its answer, then is made', async () => {
    seed()
    F.hold = true
    const saving = value.addPastMonths(phone, [row(11)])
    await pass(0)
    expect(F.held).toHaveLength(1)
    await outage(10_000)
    await pass(5000)
    expect(F.net).toEqual([])
    F.held.shift()()
    await saving
    await pass(1000)
    expect(F.net).toEqual(['off', 'on'])
    expect(F.writes.map(([op, ref]) => [op, ref.id])).toEqual([['set', 'phone_2026-11']])
  })
  it('its Undo under way: the same', async () => {
    seed()
    await value.addPastMonths(phone, [row(10)])
    render()
    expect(value.undoAction.label).toBe('Added 1 past entry: Comet Mobile')
    F.hold = true
    const undoing = value.undoAction.undo()
    await pass(0)
    expect(F.held).toHaveLength(1)
    await outage(10_000)
    await pass(5000)
    expect(F.net).toEqual([])
    F.held.shift()()
    await undoing
    await pass(1000)
    expect(F.net).toEqual(['off', 'on'])
    expect(F.writes.map(([op, ref]) => [op, ref.id])).toEqual([['set', 'phone_2026-10'], ['delete', 'phone_2026-10']])
  })
  it('a Remove of a past month under way, and its Undo under way: the same', async () => {
    seed()
    await value.addPastMonths(phone, [row(8)])
    render()
    F.hold = true
    const removing = value.removePastEntry(phone, row(8).id, row(8).data)
    await pass(0)
    expect(F.held).toHaveLength(1)
    await outage(10_000)
    await pass(5000)
    expect(F.net).toEqual([])
    F.held.shift()()
    expect((await removing).status).toBe('removed')
    await pass(1000)
    expect(F.net).toEqual(['off', 'on'])
    confirm()
    render()
    const undoing = value.undoAction.undo()
    await pass(0)
    expect(F.held).toHaveLength(1)
    await outage(10_000)
    await pass(5000)
    expect(offs()).toBe(1)
    F.held.shift()()
    await undoing
    await pass(1000)
    expect(offs()).toBe(2)
    expect(F.writes.map(([op, ref]) => [op, ref.id])).toEqual([['set', 'phone_2026-08'], ['delete', 'phone_2026-08'], ['set', 'phone_2026-08']])
  })
  it('a transaction asked for while a restart is under way starts only once the restart has ended', async () => {
    seed()
    const off = gate()
    F.netOff = () => off.p
    await outage(20_000)
    await pass(RECONNECT.GRACE_MS)
    expect(F.net).toEqual(['off'])
    confirm()
    const saving = value.addPastMonths(phone, [row(9)])
    await pass(5000)
    expect(F.tx.runs).toBe(0)
    off.open()
    await pass(0)
    await saving
    expect(F.net).toEqual(['off', 'on'])
    expect(F.tx.runs).toBe(1)
    expect(F.writes.map(([op, ref]) => [op, ref.id])).toEqual([['set', 'phone_2026-09']])
  })
})

// A transaction whose answer never comes holds nothing back for good: the app stops waiting at
// 30 s, and from then on a restart owed is made even though the request may still be out.
describe('a transaction the app stopped waiting for', () => {
  it('a Save whose answer is lost on a connection that stays open: answered at 30 s, the bill and the unsent note freed, the restart owed made; the late answer is then said and nothing is written twice', async () => {
    seed()
    F.hold = true
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    let answer = null
    value.addPastMonths(phone, [row(11)]).then((o) => { answer = o })
    await pass(0)
    expect(F.held).toHaveLength(1)
    await pass(29_999)
    expect(answer).toBe(null)
    expect(value.unsent).toBe(true)
    await pass(1)
    expect(answer).toEqual({ status: 'unsure', why: 'slow', at: expect.any(Number), written: [], same: [], left: [] })
    expect(value.unsent).toBe(false)
    expect(value.pastSaving(phone.key)).toBe(false)
    expect(value.notice.text).toBe('Past months of Comet Mobile: not sure they were saved. No answer came within 30 seconds after Save was sent, so this phone cannot tell whether the server took it. Open Past months of the bill once you have signal: its months show what is there, with Remove beside an entry just as you asked for it until the app is closed.')
    // The way gone and back while the request is still out: the restart is made.
    await outage(10_000)
    await pass(RECONNECT.GRACE_MS + 100)
    expect(F.net).toEqual(['off', 'on'])
    expect(F.held).toHaveLength(1)
    // The answer comes after all: the row was written once, and the notice says so.
    F.held.shift()()
    await pass(0)
    expect(F.writes.map(([op, ref]) => [op, ref.id])).toEqual([['set', 'phone_2026-11']])
    expect(value.notice.text).toBe('Past months of Comet Mobile: the Save that had no answer within 30 seconds went through after all: Nov 2026 added. There is no Undo for it; until the app is closed, Past months of the bill has Remove beside it.')
    expect(value.undoAction).toBe(null)
    err.mockRestore()
  })
  it('a Save asked for while a restart hangs: answered at 30 s, "not saved" (nothing was sent), and it never starts once the restart ends', async () => {
    seed()
    const off = gate()
    F.netOff = () => off.p
    await outage(20_000)
    await pass(RECONNECT.GRACE_MS)
    expect(F.net).toEqual(['off'])
    confirm()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    let answer = null
    value.addPastMonths(phone, [row(9)]).then((o) => { answer = o })
    await pass(30_000)
    expect(answer).toEqual({ status: 'slow', written: [], same: [], left: [] })
    expect(value.notice.text).toBe('Not saved: past months of Comet Mobile. 30 seconds passed with no answer from the server, so the app stopped waiting. The months had not been sent yet, so nothing was changed. Try again from Past months of the bill.')
    expect(value.unsent).toBe(false)
    off.open()
    await pass(60_000)
    expect(F.tx.runs).toBe(0)
    expect(F.writes).toEqual([])
    err.mockRestore()
  })
})

describe('one restart at a time, and the network always left on', () => {
  it('a second restart due while the first hangs is not made until the first has ended', async () => {
    seed()
    const off = gate()
    F.netOff = () => off.p
    await outage(20_000)
    await pass(RECONNECT.GRACE_MS)
    expect(F.net).toEqual(['off'])
    // a new wait begins (confirmed, then not) and its own restart falls due
    confirm()
    await outage(20_000)
    await pass(RECONNECT.GRACE_MS + 5000)
    expect(F.net).toEqual(['off'])
    off.open()
    await pass(0)
    expect(F.net).toEqual(['off', 'on'])
    await pass(1000)
    expect(F.net).toEqual(['off', 'on', 'off', 'on'])
  })
  it('switching the network on fails twice: tried again at 1 s and 5 s, on in the end, nothing switched off meanwhile', async () => {
    seed()
    let fails = 2
    F.netOn = async () => { if (fails-- > 0) throw new Error('enableNetwork failed') }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await outage(20_000)
    await pass(RECONNECT.GRACE_MS)
    expect(F.net).toEqual(['off', 'on'])
    await pass(999)
    expect(F.net).toEqual(['off', 'on'])
    await pass(1)
    expect(F.net).toEqual(['off', 'on', 'on'])
    await pass(5000)
    expect(F.net).toEqual(['off', 'on', 'on', 'on'])
    await pass(10 * 60_000)
    expect(F.net).toEqual(['off', 'on', 'on', 'on'])
    expect(errors).toHaveBeenCalledTimes(2)
    errors.mockRestore()
  })
  it('switching it on keeps failing: tried every 30 s for as long as it takes, never switched off again', async () => {
    seed()
    let fails = 40
    F.netOn = async () => { if (fails-- > 0) throw new Error('enableNetwork failed') }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await outage(20_000)
    await pass(RECONNECT.GRACE_MS)
    await pass(30 * 60_000)
    expect(offs()).toBe(1)
    expect(F.net.filter((x) => x === 'on')).toHaveLength(41)
    // on at last: a later outage is restarted as usual
    confirm()
    await outage(20_000)
    await pass(RECONNECT.GRACE_MS)
    expect(offs()).toBe(2)
    expect(F.net.at(-1)).toBe('on')
    errors.mockRestore()
  })
  it('switching it off throws: switched on all the same', async () => {
    seed()
    F.netOff = async () => { throw new Error('disableNetwork failed') }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await outage(20_000)
    await pass(RECONNECT.GRACE_MS)
    expect(F.net).toEqual(['off', 'on'])
    errors.mockRestore()
  })
})
