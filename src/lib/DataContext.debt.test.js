// The debt mark through the data layer itself: what saving a bill's sheet
// writes to the store, and that opening the app or a month writes nothing new
// to any bill or row for it. DataProvider runs here on a small stand-in for
// React's hooks and an in-memory Firestore (as DataContext.cards.test.js).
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

const loan = { key: 'truck-loan', name: 'Truck Loan', category: 'Auto', type: 'Expense', active: true, amount: -450, frequency: 'monthly', dueDay: 12, sortOrder: 1 }
const home = { key: 'home-mortgage', name: 'Home Mortgage', category: 'Home', type: 'Expense', active: true, amount: -1400, frequency: 'monthly', dueDay: 1, sortOrder: 2, debtPayment: true }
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
const asStored = (t) => ({ ...t, id: t.key })
const dump = () => JSON.parse(JSON.stringify({ templates: [...F.cols.get('templates')], instances: [...F.cols.get('instances')] }))

describe('the debt mark in the store', () => {
  it('opening the app with a marked and an unmarked bill writes nothing', () => {
    const before = (seed([loan, home], { 'truck-loan_2026-12': row(loan), 'home-mortgage_2026-12': row(home) }), dump())
    render()
    expect(F.writes).toEqual([])
    expect(dump()).toEqual(before)
  })
  it('opening a month writes its new rows exactly as before: no debt field on any row, nothing on any bill', async () => {
    let v = seed([loan, home], { 'truck-loan_2026-12': row(loan), 'home-mortgage_2026-12': row(home) })
    v = await settle(v.materializeMonth(2027, 1))
    expect(F.writes.length).toBeGreaterThan(0)
    expect(F.writes.every((w) => w[1].col === 'instances')).toBe(true)
    for (const w of F.writes) expect(JSON.stringify(w[2] || {})).not.toContain('debt')
    expect(storedDoc('templates', 'truck-loan')).toEqual(loan)
    expect(storedDoc('templates', 'home-mortgage')).toEqual(home)
  })
  it('switched on: the one field, true, on the bill, and nothing on its rows', async () => {
    let v = seed([loan], { 'truck-loan_2026-12': row(loan) })
    v = await settle(v.saveTemplate(asStored(loan), { ...loan, debtPayment: true }))
    expect(F.writes).toEqual([['update', { col: 'templates', id: 'truck-loan' }, { debtPayment: true }]])
    expect(storedDoc('templates', 'truck-loan')).toEqual({ ...loan, debtPayment: true })
    expect(storedDoc('instances', 'truck-loan_2026-12')).toEqual(row(loan))
  })
  it('switched off: the field is removed, and the bill is exactly as before it was marked', async () => {
    let v = seed([home], {})
    v = await settle(v.saveTemplate(asStored(home), { ...home, debtPayment: false }))
    expect(F.writes).toEqual([['update', { col: 'templates', id: 'home-mortgage' }, { debtPayment: F.DEL }]])
    const { debtPayment, ...unmarked } = home
    expect(storedDoc('templates', 'home-mortgage')).toEqual(unmarked)
  })
  it('unmarked and put back on the bank in one save: both fields removed', async () => {
    const t = { ...home, paidWith: { card: 'visa' } }
    let v = seed([t, { key: 'visa', name: 'Skyline Visa', category: 'Credit Card', type: 'Expense', active: true, amount: -300, frequency: 'monthly', dueDay: 25, sortOrder: 3 }], {})
    v = await settle(v.saveTemplate(asStored(t), { ...t, paidWith: null, debtPayment: false }))
    expect(F.writes).toEqual([['update', { col: 'templates', id: 'home-mortgage' }, { paidWith: F.DEL, debtPayment: F.DEL }]])
    const { debtPayment, ...unmarked } = home
    expect(storedDoc('templates', 'home-mortgage')).toEqual(unmarked)
  })
  it('a save that leaves the mark alone writes nothing about it; a save with no change writes nothing at all', async () => {
    let v = seed([loan, home], {})
    v = await settle(v.saveTemplate(asStored(home), { ...home, autopay: true }))
    expect(F.writes).toEqual([['update', { col: 'templates', id: 'home-mortgage' }, { autopay: true }]])
    F.writes = []
    v = await settle(v.saveTemplate(asStored(loan), { ...loan }))
    const now = asStored(storedDoc('templates', 'home-mortgage'))
    v = await settle(v.saveTemplate(now, { ...now, autopay: true }))
    expect(F.writes).toEqual([])
  })
  it('marked and made dormant in one save, then Undo: the bill is back exactly as it was, with no field', async () => {
    let v = seed([loan], { 'truck-loan_2027-01': row(loan, { month: 1, year: 2027 }) })
    const before = { ...storedDoc('templates', 'truck-loan') }
    v = await settle(v.saveTemplate(asStored(loan), { ...loan, active: false, debtPayment: true }))
    expect(storedDoc('templates', 'truck-loan')).toMatchObject({ active: false, debtPayment: true })
    expect(v.undoAction).toBeTruthy()
    v = await settle(v.undoAction.undo())
    expect(storedDoc('templates', 'truck-loan')).toEqual(before)
  })
  it('unmarked and made dormant in one save, then Undo: the mark is back', async () => {
    let v = seed([home], {})
    v = await settle(v.saveTemplate(asStored(home), { ...home, active: false, debtPayment: false }))
    expect('debtPayment' in storedDoc('templates', 'home-mortgage')).toBe(false)
    v = await settle(v.undoAction.undo())
    expect(storedDoc('templates', 'home-mortgage')).toEqual(home)
  })
})
