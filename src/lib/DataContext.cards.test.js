// The data layer itself with bills on cards: what the screens read and what is
// written. DataProvider runs here on a small stand-in for React's hooks and an
// in-memory Firestore, so the wiring is tested as built, not a copy of it.
// Synthetic data only.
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
  const f = { cols: new Map(), subs: [], writes: [] }
  const col = (c) => { if (!f.cols.has(c)) f.cols.set(c, new Map()); return f.cols.get(c) }
  const notify = () => { for (const s of f.subs) s() }
  const apply = (ref, data, merge) => {
    const c = col(ref.col)
    const out = merge ? { ...(c.get(ref.id) || {}) } : {}
    for (const [k, v] of Object.entries(data)) { if (v === DEL) delete out[k]; else out[k] = v }
    c.set(ref.id, out)
  }
  f.api = {
    collection: (_db, c) => ({ col: c }),
    doc: (_db, c, id) => ({ col: c, id }),
    query: (ref, ...wheres) => ({ col: ref.col, wheres }),
    where: (field, _op, value) => ({ field, value }),
    deleteField: () => DEL,
    // Every answer is the server's, with nothing unsent: the provider also listens
    // for that (with an options argument) before it plans writes from a view.
    onSnapshot(ref, a, b) {
      const cb = typeof a === 'function' ? a : b
      const metadata = { fromCache: false, hasPendingWrites: false }
      const fire = () => {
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
        set: (ref, data, opts) => ops.push(() => { f.writes.push(['set', ref, data]); apply(ref, data, !!opts?.merge) }),
        update: (ref, data) => ops.push(() => { f.writes.push(['update', ref, data]); apply(ref, data, true) }),
        delete: (ref) => ops.push(() => { f.writes.push(['delete', ref]); col(ref.col).delete(ref.id) }),
        commit: async () => { ops.forEach((o) => o()); notify() },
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
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a, cb) => { cb({ uid: 'u1' }); return () => {} }, signOut: () => {} }))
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

const visa = { key: 'visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true, amount: -300, frequency: 'monthly', dueDay: 25, sortOrder: 1 }
const tune = { key: 'tune', name: 'Tunewave Music', category: 'Subscription', type: 'Expense', active: true, amount: -10.99, frequency: 'monthly', dueDay: 14, sortOrder: 2 }
const row = (t, extra = {}) => ({ templateKey: t.key, name: t.name, category: t.category, type: t.type, year: 2026, month: 12,
  amount: t.amount, dueDay: t.dueDay, autopay: false, paid: false, userOverride: false, notes: '', ...extra })

function seed(templates, rows) {
  F.cols = new Map(); F.subs = []; F.writes = []
  H.slots = []
  for (const t of templates) F.cols.set('templates', (F.cols.get('templates') || new Map()).set(t.key, { ...t }))
  F.cols.set('instances', new Map(Object.entries(rows)))
  F.cols.set('properties', new Map()); F.cols.set('missions', new Map())
  return render()
}
const storedDoc = (c, id) => F.cols.get(c)?.get(id)

beforeEach(() => { value = null })

describe('DataProvider with a bill on a card', () => {
  it('reads every row through the marks: the marked bill carries onCard, nothing is written for it', () => {
    const v = seed([visa, { ...tune, paidWith: { card: 'visa' } }],
      { 'visa_2026-12': row(visa), 'tune_2026-12': row(tune) })
    expect(v.ready).toBe(true)
    expect(v.instances.find((i) => i.id === 'tune_2026-12').onCard).toEqual({ key: 'visa', name: 'Skyline Visa' })
    expect(v.instances.find((i) => i.id === 'visa_2026-12').onCard).toBeUndefined()
    expect('onCard' in storedDoc('instances', 'tune_2026-12')).toBe(false)
  })
  it('with nothing marked, the rows are the stored documents as read', () => {
    const v = seed([visa, tune], { 'tune_2026-12': row(tune) })
    expect(v.instances.find((i) => i.id === 'tune_2026-12').onCard).toBeUndefined()
  })
  it('unmarking removes the field from the bill, leaving no null behind', async () => {
    const t = { ...tune, paidWith: { card: 'visa' } }
    let v = seed([visa, t], {})
    const before = { ...storedDoc('templates', 'tune') }
    v = await settle(v.saveTemplate({ ...t, id: 'tune' }, { ...t, paidWith: null }))
    const after = storedDoc('templates', 'tune')
    expect('paidWith' in after).toBe(false)
    const { paidWith, ...rest } = before
    expect(after).toEqual(rest)
    expect(F.writes.filter((w) => w[0] !== 'delete').map((w) => w[1].col)).toEqual(['templates'])
  })
  it('marking writes the one field on the bill and nothing on its rows', async () => {
    let v = seed([visa, tune], { 'tune_2026-12': row(tune) })
    v = await settle(v.saveTemplate({ ...tune, id: 'tune' }, { ...tune, paidWith: { card: 'visa' } }))
    expect(storedDoc('templates', 'tune').paidWith).toEqual({ card: 'visa' })
    expect(F.writes).toEqual([['update', { col: 'templates', id: 'tune' }, { paidWith: { card: 'visa' } }]])
    expect(v.instances.find((i) => i.id === 'tune_2026-12').onCard).toEqual({ key: 'visa', name: 'Skyline Visa' })
  })
  it('Undo of a delete puts back the stored document, not the row as read', async () => {
    // An undated monthly bill: stored on day 1, read with no day. Marked, so the
    // read row also carries onCard.
    const loose = { ...tune, dueDay: null, paidWith: { card: 'visa' } }
    const stored = row(loose, { dueDay: 1 })
    let v = seed([visa, loose], { 'tune_2026-12': stored })
    const read = v.instances.find((i) => i.id === 'tune_2026-12')
    expect(read.dueDay).toBeNull()
    expect(read.onCard).toBeTruthy()
    v = await settle(v.deleteInstance(read))
    v = await settle(v.undoAction.undo())
    expect(storedDoc('instances', 'tune_2026-12')).toEqual(stored)
  })
  it('Undo of a delete never writes onCard, even when the stored document had already gone', async () => {
    const extra = row(tune, { amount: -4.5, adhoc: true, name: 'Tunewave Music (extra)' })
    let v = seed([visa, { ...tune, paidWith: { card: 'visa' } }], { 'tune_2026-12_x1': extra })
    const read = v.instances.find((i) => i.id === 'tune_2026-12_x1')
    expect(read.onCard).toBeTruthy() // an extra charge goes on the card too
    // Removed from another device while this sheet was open.
    F.cols.get('instances').delete('tune_2026-12_x1'); F.subs.forEach((s) => s()); v = render()
    v = await settle(v.deleteInstance(read))
    v = await settle(v.undoAction.undo())
    const back = storedDoc('instances', 'tune_2026-12_x1')
    expect('onCard' in back).toBe(false)
    expect('id' in back).toBe(false)
    expect(back).toEqual(extra)
  })
})
