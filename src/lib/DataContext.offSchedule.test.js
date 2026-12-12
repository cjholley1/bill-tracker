// The data layer with rows off their bill's schedule (lib/offSchedule): what the
// screens read, what is written, and what marking such a row paid does to the
// bill's next due month. DataProvider runs on a small stand-in for React's hooks
// and an in-memory Firestore, as in DataContext.cards.test.js. Synthetic data only.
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

const { payAheadPlan } = await import('./payAhead.js')

// Today is 4 December 2026. Every 6 months from April (April, October); every
// 3 months from February on autopay (February, May, August, November); monthly.
const ins = { key: 'ins', name: 'Meadow Home Insurance', category: 'Bill', type: 'Expense', active: true, amount: -624,
  frequency: 'semiannual', nextDue: { year: 2027, month: 4 }, dueDay: 5, autopay: false, sortOrder: 1 }
const water = { key: 'water', name: 'Brookside Water', category: 'Bill', type: 'Expense', active: true, amount: -92,
  frequency: 'quarterly', nextDue: { year: 2027, month: 2 }, dueDay: 2, autopay: true, sortOrder: 2 }
const phone = { key: 'phone', name: 'Comet Mobile', category: 'Bill', type: 'Expense', active: true, amount: -61,
  frequency: 'monthly', dueDay: 12, autopay: false, sortOrder: 3 }
const id = (t, y, m) => `${t.key}_${y}-${String(m).padStart(2, '0')}`
const row = (t, y, m, extra = {}) => ({ templateKey: t.key, name: t.name, category: t.category, type: t.type, year: y, month: m, seq: 1,
  amount: t.amount, dueDay: t.dueDay, autopay: !!t.autopay, paid: false, userOverride: false, notes: '', ...extra })
// Imported history: a row of each bill in every month, the off-schedule ones unpaid at the full figure.
const ROWS = {
  [id(ins, 2026, 10)]: row(ins, 2026, 10, { paid: true }),
  [id(ins, 2026, 11)]: row(ins, 2026, 11),
  [id(ins, 2026, 12)]: row(ins, 2026, 12),
  [id(ins, 2027, 1)]: row(ins, 2027, 1),
  [id(water, 2026, 11)]: row(water, 2026, 11, { paid: true }),
  [id(water, 2026, 12)]: row(water, 2026, 12),
  [id(phone, 2026, 12)]: row(phone, 2026, 12),
}
const ASIDE = [id(ins, 2026, 11), id(ins, 2026, 12), id(ins, 2027, 1), id(water, 2026, 12)]
const household = () => seed([ins, water, phone], structuredClone(ROWS))
const offIds = (v) => v.offSchedule.map((i) => i.id).sort()
const touched = () => new Set(F.writes.map((w) => `${w[1].col}/${w[1].id}`))

describe('reading: set-aside rows are kept apart, nothing is written', () => {
  it('instances leave them out; offSchedule lists them with their marks', () => {
    const v = household()
    expect(v.ready).toBe(true)
    expect(offIds(v)).toEqual([...ASIDE].sort())
    expect(v.instances.map((i) => i.id).filter((x) => ASIDE.includes(x))).toEqual([])
    expect(v.offSchedule.find((i) => i.id === id(ins, 2026, 12)).offSchedule).toEqual({ next: { year: 2027, month: 4 } })
    expect(v.offSchedule.find((i) => i.id === id(water, 2026, 12)).offSchedule).toEqual({ next: { year: 2027, month: 2 } })
    expect('offSchedule' in storedDoc('instances', id(ins, 2026, 12))).toBe(false)
  })
  it('the autopay sweep does not mark a set-aside autopay row paid (nothing is owed on it)', () => {
    household()
    expect(touched().has(`instances/${id(water, 2026, 12)}`)).toBe(false)
    expect(storedDoc('instances', id(water, 2026, 12)).paid).toBe(false)
  })
  it('opening this month and the next writes nothing to a row off schedule, and removes none', async () => {
    let v = household()
    v = await settle(v.materializeMonth(2026, 12))
    v = await settle(v.materializeMonth(2027, 1))
    for (const x of ASIDE) expect(touched().has(`instances/${x}`)).toBe(false)
    expect(F.writes.filter((w) => w[0] === 'delete')).toEqual([])
    for (const x of ASIDE) expect(storedDoc('instances', x)).toEqual(ROWS[x])
  })
  it('a household with no row off schedule reads every row, and nothing is set aside', () => {
    const v = seed([ins, water, phone], { [id(ins, 2026, 10)]: row(ins, 2026, 10), [id(phone, 2026, 12)]: row(phone, 2026, 12) })
    expect(v.offSchedule).toEqual([])
    expect(v.instances.map((i) => i.id).sort()).toEqual([id(ins, 2026, 10), id(phone, 2026, 12)])
  })
  it('the figure a new row starts with still reads every stored row (a bill with no figure of its own)', () => {
    const blank = { ...ins, key: 'blank', name: 'Lantern Dues', amount: 0, nextDue: { year: 2027, month: 4 } }
    const v = seed([blank], {
      [id(blank, 2026, 9)]: row(blank, 2026, 9, { amount: -80 }),
      [id(blank, 2026, 10)]: row(blank, 2026, 10, { amount: -80, paid: true }),
      [id(blank, 2026, 11)]: row(blank, 2026, 11, { amount: -80 }),
    })
    expect(offIds(v)).toEqual([id(blank, 2026, 9), id(blank, 2026, 11)])
    expect(v.effectiveAmount(v.templates.find((t) => t.key === 'blank'))).toBe(-80)
  })
})

describe('marking a row off schedule paid moves the next due month on by the interval from the month paid', () => {
  const nextDue = () => storedDoc('templates', 'ins').nextDue
  it('the tick: row and next due month in one write; Undo puts both back exactly', async () => {
    let v = household()
    const r = v.offSchedule.find((i) => i.id === id(ins, 2026, 12))
    F.writes = []
    v = await settle(v.setPaid(r, true))
    expect(nextDue()).toEqual({ year: 2027, month: 6 })
    expect(storedDoc('instances', r.id)).toEqual({ ...ROWS[r.id], paid: true, userOverride: true })
    expect(v.instances.find((i) => i.id === r.id).paid).toBe(true)
    expect(offIds(v)).not.toContain(r.id)
    v = await settle(v.undoAction.undo())
    expect(nextDue()).toEqual({ year: 2027, month: 4 })
    expect(storedDoc('instances', r.id)).toEqual(ROWS[r.id])
    expect(offIds(v)).toContain(r.id)
  })
  it('un-ticking it again in the same session puts the next due month back', async () => {
    let v = household()
    const r = v.offSchedule.find((i) => i.id === id(ins, 2026, 12))
    v = await settle(v.setPaid(r, true))
    v = await settle(v.setPaid(v.instances.find((i) => i.id === r.id), false))
    expect(nextDue()).toEqual({ year: 2027, month: 4 })
  })
  it('the sheet: Paid turned on and saved does the same, and its Undo puts both back', async () => {
    let v = household()
    const r = v.offSchedule.find((i) => i.id === id(ins, 2027, 1))
    v = await settle(v.updateInstance(r, { notes: '', paid: true, amount: 624, dueDay: 5 }))
    expect(nextDue()).toEqual({ year: 2027, month: 7 })
    expect(storedDoc('instances', r.id).paid).toBe(true)
    v = await settle(v.undoAction.undo())
    expect(nextDue()).toEqual({ year: 2027, month: 4 })
    expect(storedDoc('instances', r.id)).toEqual(ROWS[r.id])
  })
  it('a past month off schedule: paid in November, next due May 2027', async () => {
    let v = household()
    v = await settle(v.setPaid(v.offSchedule.find((i) => i.id === id(ins, 2026, 11)), true))
    expect(nextDue()).toEqual({ year: 2027, month: 5 })
    expect(offIds(v)).not.toContain(id(ins, 2026, 11))
  })
  it('once the date has moved, the rows of the old cycle are the ones off schedule', async () => {
    let v = household()
    v = await settle(v.setPaid(v.offSchedule.find((i) => i.id === id(ins, 2026, 12)), true))
    // Next due June 2027: December and June now; October 2026 is paid and stays a fact.
    expect(v.instances.find((i) => i.id === id(ins, 2026, 10)).paid).toBe(true)
    expect(offIds(v)).toEqual([id(ins, 2026, 11), id(ins, 2027, 1), id(water, 2026, 12)].sort())
  })
  it('pay ahead never pays a month off schedule: it only makes rows for months the bill is due in', () => {
    const plan = payAheadPlan(ins, [{ y: 2027, m: 2 }, { y: 2027, m: 3 }], Object.entries(ROWS).map(([k, d]) => ({ id: k, ...d })), -624, { y: 2026, m: 12, day: 4 })
    expect(plan.rows).toEqual([])
    expect(plan.nextDue).toBeNull()
  })
})

describe('removing a row off schedule', () => {
  it('only on his press: the one row goes, and Undo puts back the stored document', async () => {
    let v = household()
    const r = v.offSchedule.find((i) => i.id === id(ins, 2026, 12))
    F.writes = []
    v = await settle(v.deleteInstance(r))
    expect(F.writes).toEqual([['delete', { col: 'instances', id: r.id }]])
    expect(storedDoc('instances', r.id)).toBeUndefined()
    expect(offIds(v)).not.toContain(r.id)
    v = await settle(v.undoAction.undo())
    expect(storedDoc('instances', r.id)).toEqual(ROWS[r.id])
    expect(offIds(v)).toContain(r.id)
  })
  it('Undo never writes the read-only mark, even when the stored document had already gone', async () => {
    let v = household()
    const r = v.offSchedule.find((i) => i.id === id(ins, 2027, 1))
    F.cols.get('instances').delete(r.id); F.subs.forEach((s) => s()); v = render()
    v = await settle(v.deleteInstance(r))
    v = await settle(v.undoAction.undo())
    const back = storedDoc('instances', r.id)
    expect('offSchedule' in back).toBe(false)
    expect(back).toEqual(ROWS[r.id])
  })
  it('a removed month is not made again when it is opened', async () => {
    let v = household()
    v = await settle(v.deleteInstance(v.offSchedule.find((i) => i.id === id(ins, 2027, 1))))
    F.writes = []
    v = await settle(v.materializeMonth(2027, 1))
    expect(touched().has(`instances/${id(ins, 2027, 1)}`)).toBe(false)
  })
})

describe('round 2: a past row off schedule, and a bill whose next due month has passed', () => {
  const all = () => JSON.parse(JSON.stringify(Object.fromEntries([...F.cols].map(([c, m]) => [c, Object.fromEntries(m)]))))
  it('a past row un-paid by hand (counted, missed) is removed on his press; Undo puts the store back exactly', async () => {
    let v = household()
    // Paid in November by mistake, then un-paid in the sheet: the mark keeps userOverride, so it now counts.
    v = await settle(v.setPaid(v.offSchedule.find((i) => i.id === id(ins, 2026, 11)), true))
    v = await settle(v.updateInstance(v.instances.find((i) => i.id === id(ins, 2026, 11)), { notes: '', paid: false, amount: 624, dueDay: 5 }))
    const r = v.instances.find((i) => i.id === id(ins, 2026, 11))
    expect(r.offSchedule).toBeTruthy()
    expect(r.userOverride).toBe(true)
    const before = all()
    F.writes = []
    v = await settle(v.deleteInstance(r))
    expect(F.writes).toEqual([['delete', { col: 'instances', id: r.id }]])
    expect(v.instances.some((i) => i.id === r.id)).toBe(false)
    v = await settle(v.undoAction.undo())
    expect(all()).toEqual(before)
  })
  it('paying December of a bill owed since November moves it a year on; Undo restores bill and row exactly', async () => {
    const stale = { ...ins, key: 'stale', name: 'Harbor Storage', frequency: 'annual', nextDue: { year: 2026, month: 11 } }
    let v = seed([stale, phone], { [id(stale, 2026, 11)]: row(stale, 2026, 11), [id(stale, 2026, 12)]: row(stale, 2026, 12) })
    expect(v.instances.some((i) => i.id === id(stale, 2026, 11))).toBe(true)
    expect(v.offSchedule.find((i) => i.id === id(stale, 2026, 12)).offSchedule.due).toEqual({ year: 2026, month: 11 })
    const before = all()
    v = await settle(v.setPaid(v.offSchedule.find((i) => i.id === id(stale, 2026, 12)), true))
    expect(storedDoc('templates', 'stale').nextDue).toEqual({ year: 2027, month: 12 })
    // As the sheet said: November stops being counted.
    expect(v.offSchedule.map((i) => i.id)).toEqual([id(stale, 2026, 11)])
    v = await settle(v.undoAction.undo())
    expect(all()).toEqual(before)
    expect(v.instances.some((i) => i.id === id(stale, 2026, 11))).toBe(true)
  })
})
