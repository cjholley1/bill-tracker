// The four Past months transactions (Save, its Undo, Remove, its Undo) when the server's answer is
// slow, lost or never comes, when the database's usage limit is reached, when a second tap comes
// while one is out, and when the sign-in changes before the answer. DataProvider runs on stand-in
// hooks and an in-memory Firestore that keeps what the real one keeps: a transaction's reads set
// the versions its commit must still find (else the SDK runs it again from the start, up to five
// tries), and an error the app's own function throws is not retried. Fake timers stand in for the
// clock. Made-up data only.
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
  const f = { cols: new Map(), vers: new Map(), subs: [], writes: [], held: [] }
  const col = (c) => { if (!f.cols.has(c)) f.cols.set(c, new Map()); return f.cols.get(c) }
  const notify = () => { for (const s of f.subs) s() }
  const ver = (ref) => f.vers.get(`${ref.col}/${ref.id}`) || 0
  const bump = (ref) => f.vers.set(`${ref.col}/${ref.id}`, ver(ref) + 1)
  const wait = (what) => new Promise((res) => f.held.push({ what, open: res }))
  // hold.read / hold.commit: each read / commit waits until the test opens it (F.open). fail: every
  // try fails with it at its first read. lose: the answer to the next commit is lost after the
  // server applied it, so the SDK runs it all again; afterLose then runs. turnDown: the reads of
  // that many next tries are turned down for the usage limit, which the SDK retries (it does not
  // count resource-exhausted as permanent), so it runs the function again.
  f.hold = { read: false, commit: false }
  f.tx = { runs: 0, fail: null, lose: false, afterLose: null, turnDown: 0 }
  f.api = {
    async runTransaction(_db, fn) {
      for (let attempt = 1; ; attempt++) {
        f.tx.runs++
        const seen = new Map()
        const staged = []
        const down = f.tx.turnDown > 0
        if (down) f.tx.turnDown--
        const limit = Object.assign(new Error('Quota exceeded.'), { code: 'resource-exhausted' })
        const tx = {
          get: async (ref) => {
            if (down) throw limit
            if (f.hold.read) await wait('read')
            if (f.tx.fail) throw f.tx.fail
            seen.set(ref, ver(ref))
            const d = col(ref.col).get(ref.id)
            return { exists: () => !!d, data: () => d && { ...d } }
          },
          set: (ref, data) => { staged.push([ref, data]); return tx },
          delete: (ref) => { staged.push([ref, null]); return tx },
        }
        // An error the app's own function throws ends the call; the SDK does not retry it. A read
        // the server turned down for the limit is retried, up to the fifth try.
        let result
        try { result = await fn(tx) } catch (e) {
          if (e === limit && attempt < 5) continue
          throw e
        }
        if (f.hold.commit) await wait('commit')
        // Every row read must still be at the version read (the SDK's preconditions), else the
        // server turns the commit down and the SDK runs the function again.
        if ([...seen].some(([ref, v]) => ver(ref) !== v)) {
          if (attempt < 5) continue
          throw Object.assign(new Error('stale'), { code: 'failed-precondition' })
        }
        for (const [ref, data] of staged) {
          bump(ref)
          if (data === null) { f.writes.push(['delete', ref.id]); col(ref.col).delete(ref.id) } else { f.writes.push(['set', ref.id, data]); col(ref.col).set(ref.id, { ...data }) }
        }
        notify()
        if (f.tx.lose) { f.tx.lose = false; f.tx.afterLose?.(); continue }
        return result
      }
    },
    collection: (_db, c) => ({ col: c }),
    doc: (_db, c, id) => ({ col: c, id }),
    query: (ref, ...wheres) => ({ col: ref.col, wheres }),
    where: (field, _op, value) => ({ field, value }),
    deleteField: () => ({ __delete: true }),
    onSnapshot(ref, a, b) {
      const cb = typeof a === 'function' ? a : b
      const fire = () => {
        const metadata = { fromCache: false, hasPendingWrites: false }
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
    writeBatch() {
      const ops = []
      return {
        set: (ref, data) => ops.push(() => { bump(ref); col(ref.col).set(ref.id, { ...data }) }),
        update: (ref, data) => ops.push(() => { bump(ref); col(ref.col).set(ref.id, { ...(col(ref.col).get(ref.id) || {}), ...data }) }),
        delete: (ref) => ops.push(() => { bump(ref); col(ref.col).delete(ref.id) }),
        commit: () => { ops.forEach((o) => o()); notify(); return Promise.resolve() },
      }
    },
    disableNetwork: async () => {},
    enableNetwork: async () => {},
  }
  // Opens the oldest held read or commit.
  f.open = () => f.held.shift().open()
  return f
})
// The write pass (lib/writePass) is noted in testing/passLog and kept out of F's own records of
// writes, which stay the household data a save wrote.
vi.mock('firebase/firestore', async () => (await import('../testing/passLog.js')).withPassLog(F.api))
// Every save in a test carried the write pass, last in its batch (testing/passLog).
beforeEach(resetCommitLog)
afterEach(expectPassesRight)
const AUTH = vi.hoisted(() => ({ cb: null }))
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a, cb) => { AUTH.cb = cb; cb({ uid: 'u1' }); return () => {} }, signOut: () => {} }))
vi.mock('../firebase', () => ({ auth: {}, db: {} }))
vi.mock('./dates', async (orig) => ({ ...(await orig()), todayParts: () => ({ y: 2026, m: 12, day: 4 }) }))

const { DataProvider } = await import('./DataContext.jsx')
const { pastAskedOf, pastWroteOf, pastLateOf, _clearPastAsked } = await import('./pastAsked.js')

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
// Lets the held read or commit that is due be reached.
const reach = async (n = 1) => { for (let i = 0; i < 50 && F.held.length < n; i++) await vi.advanceTimersByTimeAsync(0); expect(F.held.length).toBe(n); render() }
const said = () => value.notice?.text ?? null
const sets = (id) => F.writes.filter(([k, i]) => k === 'set' && i === id).length

const phone = { key: 'phone', name: 'Comet Mobile', category: 'Bill', type: 'Expense', active: true, amount: -61,
  frequency: 'monthly', dueDay: 12, dueLabel: '12th', autopay: true, sortOrder: 1 }
const row = (m, amount = -61) => ({ id: `phone_2026-${String(m).padStart(2, '0')}`, data: { templateKey: 'phone', year: 2026, month: m, seq: 1, name: 'Comet Mobile', category: 'Bill',
  type: 'Expense', dueDay: 12, dueLabel: '12th', amount, autopay: true, paid: true, userOverride: false, notes: '', estimated: false } })
const stored = (id) => F.cols.get('instances').get(id)

function seed(rows = []) {
  F.cols = new Map(); F.vers = new Map(); F.subs = []; F.writes = []; F.held = []
  F.hold = { read: false, commit: false }
  F.tx = { runs: 0, fail: null, lose: false, afterLose: null, turnDown: 0 }
  H.slots = []
  _clearPastAsked()
  F.cols.set('templates', new Map([[phone.key, { ...phone }]]))
  F.cols.set('instances', new Map(rows.map((r) => [r.id, { ...r.data }])))
  F.cols.set('properties', new Map()); F.cols.set('missions', new Map())
  return render()
}
const LIMIT = () => Object.assign(new Error('Quota exceeded.'), { code: 'resource-exhausted' })
// When the free plan's daily limit starts again, as this phone says it, at 01:30 New York time on
// 10 Dec 2026 (the clock below): 3:00 AM in New York, 9:00 PM in Auckland.
const RESET = { 'America/New_York': '3:00 AM today', 'Pacific/Auckland': '9:00 PM today' }[Intl.DateTimeFormat().resolvedOptions().timeZone]
const resetWords = RESET
  ? `Most often that is the free plan's daily limit, which starts again at midnight Pacific time: ${RESET}, your time.`
  : null
const hasReset = (text) => (resetWords ? expect(text).toContain(resetWords) : expect(text).toMatch(/starts again at midnight Pacific time: \d{1,2}:\d\d [AP]M (today|tomorrow), your time\./))

let quiet
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-10T06:30:00Z'))
  quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  value = null
})
afterEach(() => {
  quiet.mockRestore()
  vi.useRealTimers()
})

describe('a Save that gets no answer ends at 30 s and says what this phone knows', () => {
  it('a read that never answers: at 30 s (not before) "not saved", nothing sent; the bill, the unsent note and Save are free; the read answering later writes nothing', async () => {
    seed()
    F.hold.read = true
    let answer = null
    value.addPastMonths(phone, [row(10), row(11)]).then((o) => { answer = o })
    await reach(2)
    expect(value.unsent).toBe(true)
    expect(value.pastSaving(phone.key)).toBe(true)
    await pass(29_999)
    expect(answer).toBe(null)
    await pass(1)
    expect(answer).toEqual({ status: 'slow', written: [], same: [], left: [] })
    expect(value.unsent).toBe(false)
    expect(value.pastSaving(phone.key)).toBe(false)
    expect(said()).toBe('Not saved: past months of Comet Mobile. 30 seconds passed with no answer from the server, so the app stopped waiting. The months had not been sent yet, so nothing was changed. Try again from Past months of the bill.')
    // The read answers now: that try of the Save may not write any more.
    F.hold.read = false
    while (F.held.length) F.open()
    await pass(0)
    expect(F.writes).toEqual([])
    expect(stored(row(10).id)).toBeUndefined()
    // Save again: not turned away as busy, and it writes each month once.
    expect(await value.addPastMonths(phone, [row(10), row(11)])).toEqual({ status: 'saved', written: [row(10).id, row(11).id], same: [], left: [] })
    expect(F.writes.map(([k, id]) => [k, id])).toEqual([['set', row(10).id], ['set', row(11).id]])
  })

  it('a commit with no answer: at 30 s "not sure"; a second Save then writes the months once, and the first commit, reaching the server after, writes nothing over them', async () => {
    seed()
    F.hold.commit = true
    let answer = null
    value.addPastMonths(phone, [row(10), row(11)]).then((o) => { answer = o })
    await reach()
    await pass(30_000)
    expect(answer).toEqual({ status: 'unsure', why: 'slow', at: expect.any(Number), written: [], same: [], left: [] })
    expect(said()).toBe('Past months of Comet Mobile: not sure they were saved. No answer came within 30 seconds after Save was sent, so this phone cannot tell whether the server took it. Open Past months of the bill once you have signal: its months show what is there, with Remove beside an entry just as you asked for it until the app is closed.')
    // The person types another figure for Nov and saves again.
    F.hold.commit = false
    expect(await value.addPastMonths(phone, [row(10), row(11, -64)])).toEqual({ status: 'saved', written: [row(10).id, row(11).id], same: [], left: [] })
    render()
    expect(value.undoAction.label).toBe('Added 2 past entries: Comet Mobile')
    // The first commit reaches the server now: its reads are stale, so the SDK runs it again, and
    // that try may not write.
    F.open()
    await pass(0)
    expect(sets(row(10).id)).toBe(1)
    expect(sets(row(11).id)).toBe(1)
    expect(stored(row(11).id).amount).toBe(-64)
    expect(F.writes.filter(([k]) => k === 'delete')).toEqual([])
    expect(said()).not.toMatch(/after all/)
  })

  it('the first commit applied while the second Save is on its way: the second finds the months as asked and writes nothing; the late answer is said, with Remove and no Undo', async () => {
    seed()
    F.hold.commit = true
    value.addPastMonths(phone, [row(10)])
    await reach()
    await pass(30_000)
    expect(pastAskedOf(phone.key).has(row(10).id)).toBe(false)   // the sheet notes it (PastMonthsSheet)
    let second = null
    value.addPastMonths(phone, [row(10)]).then((o) => { second = o })
    await reach(2)
    F.hold.commit = false
    F.open()          // the first: applied
    await pass(0)
    expect(said()).toBe('Past months of Comet Mobile: the Save that had no answer within 30 seconds went through after all: Oct 2026 added. There is no Undo for it; until the app is closed, Past months of the bill has Remove beside it.')
    expect(pastLateOf(phone.key).get(row(10).id)).toEqual(row(10).data)
    F.open()          // the second: stale, run again, finds it as asked
    await pass(0)
    expect(second).toEqual({ status: 'saved', written: [], same: [row(10).id], left: [] })
    expect(sets(row(10).id)).toBe(1)
    render()
    expect(value.undoAction).toBe(null)
  })

  it('a commit applied but its answer lost or cut, the next try after 30 s finding the month as asked: what is there is said, not who wrote it, and nothing is written again', async () => {
    seed()
    F.hold.commit = true
    F.tx.lose = true
    value.addPastMonths(phone, [row(10)])
    await reach()
    await pass(30_000)
    expect(said()).toMatch(/^Past months of Comet Mobile: not sure they were saved\. No answer came within 30 seconds after Save was sent/)
    F.hold.commit = false
    F.open()          // applied; the answer lost, so the SDK runs it again and finds Oct as asked
    await pass(0)
    expect(F.tx.runs).toBe(2)
    expect(sets(row(10).id)).toBe(1)
    expect(said()).toBe('Past months of Comet Mobile: Oct 2026 has exactly the entry you asked for, found there once the server answered the Save that had no answer within 30 seconds.')
    expect(pastLateOf(phone.key).has(row(10).id)).toBe(false)   // not marked as this phone's
    render()
    expect(value.undoAction).toBe(null)
  })

  it('a second tap while one is out is turned away as busy and the sheet is told the bill is busy; both end by 30 s', async () => {
    seed()
    F.hold.read = true
    value.addPastMonths(phone, [row(10)])
    await reach()
    expect(await value.addPastMonths(phone, [row(10)])).toEqual({ status: 'busy', written: [], same: [], left: [] })
    expect(value.pastSaving(phone.key)).toBe(true)
    await pass(30_000)
    expect(value.pastSaving(phone.key)).toBe(false)
  })
})

describe('the Undo of a Save, Remove and its Undo end at 30 s too', () => {
  async function savedOct() {
    seed()
    await value.addPastMonths(phone, [row(10)])
    render()
    return value.undoAction
  }
  it('Undo of a Save: its deletes sent and no answer: "not sure", Remove offered beside the entry; the late answer is said', async () => {
    const undo = await savedOct()
    F.hold.commit = true
    const going = undo.undo()
    await reach()
    await pass(30_000)
    await going
    expect(said()).toBe('Not sure the past entry of Comet Mobile was taken out: no answer came within 30 seconds after Undo was sent, so this phone cannot tell whether the server took it. Once you have signal, open Past months of the bill: until this app is closed, a month still holding the entry this Save wrote has Remove beside it.')
    expect(pastWroteOf(phone.key).has(row(10).id)).toBe(true)
    expect(value.unsent).toBe(false)
    F.open()
    await pass(0)
    expect(stored(row(10).id)).toBeUndefined()
    expect(said()).toBe('Undo of the past entries of Comet Mobile went through after all: Oct 2026 taken out.')
  })
  it('Undo of a Save: a read that never answers: "not undone", nothing sent, and nothing deleted when it answers later', async () => {
    const undo = await savedOct()
    F.hold.read = true
    const going = undo.undo()
    await reach()
    await pass(30_000)
    await going
    expect(said()).toBe('Not undone: 30 seconds passed with no answer from the server, so the app stopped waiting. The Undo had not been sent yet, so the past entry of Comet Mobile is still in. Once you have signal, open Past months of the bill: until this app is closed, a month still holding the entry this Save wrote has Remove beside it.')
    F.hold.read = false
    while (F.held.length) F.open()
    await pass(0)
    expect(stored(row(10).id)).toEqual(row(10).data)
    expect(F.writes.filter(([k]) => k === 'delete')).toEqual([])
  })
  it('Remove: a read that never answers ends at 30 s, "not removed", the entry free to Remove again; a delete sent and unanswered is "not sure", and said when it lands', async () => {
    seed([row(10)])
    F.hold.read = true
    let o = null
    value.removePastEntry(phone, row(10).id, row(10).data).then((x) => { o = x })
    await reach()
    expect(value.pastRemoving(row(10).id)).toBe(true)
    await pass(30_000)
    expect(o).toEqual({ status: 'slow', sent: false, now: null })
    expect(value.pastRemoving(row(10).id)).toBe(false)
    expect(said()).toBe('Past months of Comet Mobile: Not removed: 30 seconds passed with no answer from the server, so the app stopped waiting. Remove had not been sent yet, so nothing was changed. Tap Remove again.')
    F.hold.read = false
    while (F.held.length) F.open()
    await pass(0)
    expect(stored(row(10).id)).toEqual(row(10).data)

    F.hold.commit = true
    value.removePastEntry(phone, row(10).id, row(10).data).then((x) => { o = x })
    await reach()
    await pass(30_000)
    expect(o).toEqual({ status: 'unsure', why: 'slow', at: expect.any(Number), sent: false, now: null })
    expect(said()).toBe('Past months of Comet Mobile: Not sure it was removed: no answer came within 30 seconds after Remove was sent, so this phone cannot tell whether the server took it. Once there is signal, Oct 2026 shows what is there.')
    F.open()
    await pass(0)
    expect(stored(row(10).id)).toBeUndefined()
    expect(said()).toBe('Past months of Comet Mobile: the entry for Oct 2026 was removed after all, by the Remove that had no answer within 30 seconds. There is no Undo for it. To put it back, open Past months of the bill, keep Oct 2026 at $61 and Save.')
  })
  it('Put back (the Undo of a Remove): no answer in 30 s is "not sure"; when it lands it is said; a second entry is never written over', async () => {
    seed([row(10)])
    await value.removePastEntry(phone, row(10).id, row(10).data)
    render()
    const putBack = value.undoAction
    F.hold.commit = true
    const going = putBack.undo()
    await reach()
    await pass(30_000)
    await going
    expect(said()).toBe('Not sure the entry for Oct 2026 of Comet Mobile was put back: no answer came within 30 seconds after Undo was sent. Once there is signal, Past months of the bill shows what is there; if Oct 2026 is listed to fill in, it is not back. To put it back, open Past months of the bill once you have signal, keep Oct 2026 at $61 and Save.')
    // Another entry for Oct reaches the server before the late commit: it is not written over.
    F.cols.get('instances').set(row(10).id, { ...row(10, -70).data }); F.vers.set(`instances/${row(10).id}`, 99)
    F.hold.commit = false
    F.open()
    await pass(0)
    expect(stored(row(10).id).amount).toBe(-70)
    expect(sets(row(10).id)).toBe(0)
  })
  it('Put back that lands after the app stopped waiting is said', async () => {
    seed([row(10)])
    await value.removePastEntry(phone, row(10).id, row(10).data)
    render()
    F.hold.commit = true
    const going = value.undoAction.undo()
    await reach()
    await pass(30_000)
    await going
    F.open()
    await pass(0)
    expect(stored(row(10).id)).toEqual(row(10).data)
    expect(said()).toBe('Past months of Comet Mobile: the entry for Oct 2026 is back in place, after the Undo that had no answer within 30 seconds.')
  })
})

describe('the usage limit (resource-exhausted) is said as such on all four, never as a refusal', () => {
  it('Save: limit reached, nothing changed, try again after the reset (in local time)', async () => {
    seed()
    F.tx.fail = LIMIT()
    const o = await value.addPastMonths(phone, [row(10)])
    expect(o).toEqual({ status: 'limit', at: Date.now(), written: [], same: [], left: [] })
    render()
    expect(said()).toMatch(/^Not saved: past months of Comet Mobile\. The database's usage limit was reached, so nothing was changed\. Most often that is the free plan's daily limit, which starts again at midnight Pacific time: .+, your time\. Try again from Past months of the bill after that\.$/)
    hasReset(said())
    expect(said()).not.toMatch(/refused/)
    expect(F.writes).toEqual([])
  })
  it('Save: a try sent, its answer lost, then the limit on the try after: not sure, and the limit named', async () => {
    seed()
    F.tx.lose = true
    F.tx.afterLose = () => { F.tx.fail = LIMIT() }
    const o = await value.addPastMonths(phone, [row(10)])
    expect(o.status).toBe('unsure')
    expect(o.why).toBe('limit')
    render()
    expect(said()).toMatch(/^Past months of Comet Mobile: not sure they were saved\. The database's usage limit was reached while Save was being sent, so this phone cannot tell whether the server took it\./)
    hasReset(said())
    expect(said()).not.toMatch(/nothing was changed|refused/)
  })
  it('Undo of a Save, Remove and Put back: the limit in their own words, with what is still there', async () => {
    seed()
    await value.addPastMonths(phone, [row(10)])
    render()
    F.tx.fail = LIMIT()
    await value.undoAction.undo()
    render()
    expect(said()).toMatch(/^Not undone: the database's usage limit was reached, so the past entry of Comet Mobile is still in\. Most often/)
    hasReset(said())
    expect(pastWroteOf(phone.key).has(row(10).id)).toBe(true)

    const o = await value.removePastEntry(phone, row(10).id, row(10).data)
    expect(o).toEqual({ status: 'limit', at: Date.now(), sent: false, now: null })
    render()
    expect(said()).toMatch(/^Past months of Comet Mobile: Not removed: the database's usage limit was reached, so nothing was changed\. Most often .+ Tap Remove again after that\.$/)
    hasReset(said())

    F.tx.fail = null
    await value.removePastEntry(phone, row(10).id, row(10).data)
    render()
    F.tx.fail = LIMIT()
    await value.undoAction.undo()
    render()
    expect(said()).toMatch(/^Not undone: the database's usage limit was reached, so the entry for Oct 2026 of Comet Mobile is still removed\. Most often .+ To put it back, open Past months of the bill once you have signal, keep Oct 2026 at \$61 and Save\.$/)
    hasReset(said())
    for (const text of [said()]) expect(text).not.toMatch(/refused/)
  })
})

// The SDK runs a transaction again when the server turns a try down for the usage limit, so the
// 30 s may end the wait while it is still trying: the person reads the limit, never "no answer".
describe('a try turned down for the usage limit, then the 30 s ending the wait: the limit is what is said', () => {
  const noSlow = (text) => expect(text).not.toMatch(/30 seconds|no answer|No answer|refused/)
  it('Save, nothing sent: "not saved", the limit and its reset; what was typed is kept (status limit) and Save is free', async () => {
    seed()
    F.tx.turnDown = 1
    F.hold.read = true
    let answer = null
    value.addPastMonths(phone, [row(10)]).then((o) => { answer = o })
    await reach()
    expect(F.tx.runs).toBe(2)
    await pass(30_000)
    expect(answer).toEqual({ status: 'limit', at: Date.now(), written: [], same: [], left: [] })
    expect(value.pastSaving(phone.key)).toBe(false)
    expect(said()).toMatch(/^Not saved: past months of Comet Mobile\. The database's usage limit was reached, so nothing was changed\. Most often .+ Try again from Past months of the bill after that\.$/)
    hasReset(said()); noSlow(said())
    F.hold.read = false
    while (F.held.length) F.open()
    await pass(0)
    expect(F.writes).toEqual([])
  })
  it('Save, a later try sent: "not sure", with the limit and its reset, not "no answer came"', async () => {
    seed()
    F.tx.turnDown = 1
    F.hold.commit = true
    let answer = null
    value.addPastMonths(phone, [row(10)]).then((o) => { answer = o })
    await reach()
    await pass(30_000)
    expect(answer).toEqual({ status: 'unsure', why: 'limit', at: Date.now(), written: [], same: [], left: [] })
    expect(said()).toMatch(/^Past months of Comet Mobile: not sure they were saved\. The database's usage limit was reached while Save was being sent, so this phone cannot tell whether the server took it\./)
    hasReset(said()); noSlow(said())
  })
  it('Undo of a Save, Remove and Put back: the limit in their own words when the 30 s ends a wait the limit began', async () => {
    seed()
    await value.addPastMonths(phone, [row(10)])
    render()
    F.tx.turnDown = 1
    F.hold.read = true
    let going = value.undoAction.undo()
    await reach()
    await pass(30_000)
    await going
    expect(said()).toMatch(/^Not undone: the database's usage limit was reached, so the past entry of Comet Mobile is still in\. Most often/)
    hasReset(said()); noSlow(said())
    F.hold.read = false
    while (F.held.length) F.open()
    await pass(0)

    F.tx.turnDown = 1
    F.hold.read = true
    let o = null
    value.removePastEntry(phone, row(10).id, row(10).data).then((x) => { o = x })
    await reach()
    await pass(30_000)
    expect(o).toEqual({ status: 'limit', at: Date.now(), sent: false, now: null })
    expect(value.pastRemoving(row(10).id)).toBe(false)
    expect(said()).toMatch(/^Past months of Comet Mobile: Not removed: the database's usage limit was reached, so nothing was changed\. Most often .+ Tap Remove again after that\.$/)
    hasReset(said()); noSlow(said())
    F.hold.read = false
    while (F.held.length) F.open()
    await pass(0)
    expect(stored(row(10).id)).toEqual(row(10).data)

    await value.removePastEntry(phone, row(10).id, row(10).data)
    render()
    F.tx.turnDown = 1
    F.hold.read = true
    going = value.undoAction.undo()
    await reach()
    await pass(30_000)
    await going
    expect(said()).toMatch(/^Not undone: the database's usage limit was reached, so the entry for Oct 2026 of Comet Mobile is still removed\. Most often .+ To put it back, open Past months of the bill once you have signal, keep Oct 2026 at \$61 and Save\.$/)
    hasReset(said()); noSlow(said())
  })
})

describe('an end after the sign-in changed is said, to the account that made it', () => {
  it('Undo of a Save and Put back that end after a sign-out: said at the next sign-in of that account', async () => {
    seed()
    await value.addPastMonths(phone, [row(10)])
    render()
    F.hold.commit = true
    const undoing = value.undoAction.undo()
    await reach()
    AUTH.cb(null); render()
    F.open()
    await undoing
    render()
    expect(said()).toBe(null)
    AUTH.cb({ uid: 'u1' }); render()
    expect(said()).toBe('Undo of the past entries of Comet Mobile: Oct 2026 taken out.')

    seed([row(11)])
    await value.removePastEntry(phone, row(11).id, row(11).data)
    render()
    F.hold.commit = true
    const putting = value.undoAction.undo()
    await reach()
    AUTH.cb(null); render()
    F.open()
    await putting
    AUTH.cb({ uid: 'u1' }); render()
    expect(said()).toBe('Past months of Comet Mobile: the entry for Nov 2026 is back in place, by an Undo that ended after the sign-in changed.')
  })
})
