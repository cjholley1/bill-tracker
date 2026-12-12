// The provider's wiring, run without a browser or a database: each listener's
// answers are fed in by hand (from the server or from the saved copy, with or
// without this device's own changes still unsent) and every batch the provider
// commits is recorded. These pin which answers each kind of write waits for,
// that an ended session's answers are dropped, when the saved copy is shown, and
// what a bill edit made from an unconfirmed view writes, now and later.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { expectPassesRight, resetCommitLog } from '../testing/passLog.js'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
vi.mock('../firebase', () => ({ auth: {}, db: {} }))

const DELETE = { deleteField: true }
const fb = vi.hoisted(() => ({ authCb: null, session: null, listeners: [], commits: [], pending: false, resolvers: [], refuse: 0, throwOnWrite: false }))
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth, cb) => { fb.authCb = cb; return () => {} },
  signOut: async () => {},
}))
// The write pass (lib/writePass) is noted in testing/passLog and kept out of this mock's own record
// of commits, which stays the household data a save wrote.
vi.mock('firebase/firestore', async () => (await import('../testing/passLog.js')).withPassLog({
  collection: (_db, name) => ({ path: name }),
  doc: (_db, a, b) => ({ path: `${a}/${b}`, id: b }),
  onSnapshot: (ref, a, b) => {
    const meta = !!a && typeof a === 'object' && 'includeMetadataChanges' in a
    fb.listeners.push({ path: ref.path, meta, next: meta ? b : a, session: fb.session })
    return () => {}
  },
  writeBatch: () => {
    const ops = []
    return {
      set: (r, data, o) => { if (fb.throwOnWrite) throw new Error('invalid data'); ops.push({ kind: 'set', path: r.path, data, merge: !!o?.merge }) },
      update: (r, data) => { if (fb.throwOnWrite) throw new Error('invalid data'); ops.push({ kind: 'update', path: r.path, data }) },
      delete: (r) => ops.push({ kind: 'delete', path: r.path }),
      commit: () => {
        fb.commits.push(ops)
        if (fb.refuse > 0) { fb.refuse--; return Promise.reject(Object.assign(new Error('refused'), { code: 'permission-denied' })) }
        if (!fb.pending) return Promise.resolve()
        return new Promise((resolve, reject) => fb.resolvers.push(Object.assign(resolve, { reject })))
      },
    }
  },
  deleteField: () => ({ deleteField: true }),
  getDocs: async () => ({ size: 1, docs: [], metadata: { fromCache: false } }),
  query: () => ({}),
  where: () => ({}),
}))

const { mount } = await import('../testing/mountForm.js')
const { DataProvider } = await import('./DataContext.jsx')
const { missionAccomplishedFields } = await import('./writeGuards.js')

// ---------------------------------------------------------------- the household
// Synthetic only. Today is 4 December 2026.
const tpl = (key, name, extra = {}) => ({ id: key, key, name, category: 'Bill', type: 'Expense', amount: -100, dueDay: 10, dueLabel: '10th', autopay: false, active: true, frequency: 'monthly', ...extra })
const row = (t, y, m, extra = {}) => ({ id: `${t.key}_${y}-${String(m).padStart(2, '0')}`, templateKey: t.key, year: y, month: m, seq: 1,
  name: t.name, category: t.category, type: t.type, dueDay: t.dueDay, dueLabel: t.dueLabel, amount: t.amount, autopay: t.autopay,
  paid: false, userOverride: false, notes: '', estimated: false, ...extra })
const RENT = tpl('elm-street-rent', 'ELM STREET RENT', { amount: -1200, dueDay: 5, dueLabel: '5th' })
const GYM = tpl('gym', 'GYM', { amount: -10, dueDay: 20, dueLabel: '20th' })
const WATER = tpl('water', 'WATER', { amount: -50, dueDay: 2, dueLabel: '2nd', autopay: true })
const SAVINGS = tpl('savings-balance', 'SAVINGS BALANCE', { category: 'Balance', type: 'Balance', accountKind: 'savings', amount: 0, dueDay: 1, dueLabel: '' })

// A ledger with nothing to do: every row there, nothing due for autopay, no mission past its date.
const quiet = () => ({
  templates: [RENT, GYM],
  instances: [row(RENT, 2026, 11, { paid: true, userOverride: true }), row(RENT, 2026, 12), row(GYM, 2026, 11), row(GYM, 2026, 12),
    row(RENT, 2027, 1), row(GYM, 2027, 1), row(GYM, 2027, 2)],
  properties: [], missions: [], plan: null, prefs: { autoMarkAutopay: true }, categories: null,
})

const PATH = { templates: 'templates', instances: 'instances', properties: 'properties', missions: 'missions',
  plan: 'settings/plan', prefs: 'settings/prefs', categories: 'settings/categories' }
const OK = { fromCache: false, hasPendingWrites: false }
const CACHED = { fromCache: true, hasPendingWrites: false }

function snapOf(label, value, metadata) {
  if (label === 'plan' || label === 'prefs' || label === 'categories') {
    return { exists: () => value != null, data: () => value, metadata }
  }
  return { docs: value.map(({ id, ...d }) => ({ id, data: () => d })), size: value.length, metadata }
}
// One answer to every listener on `label` of `session` (the current one by default).
// metaOnly: the server confirming what the saved copy said -- the SDK tells only
// the listener that asked for metadata.
function answer(label, value, metadata = OK, session = fb.session, metaOnly = false) {
  for (const l of fb.listeners) {
    if (l.path === PATH[label] && l.session === session && (l.meta || !metaOnly)) l.next(snapOf(label, value, metadata))
  }
}
function feed(data, metaFor = {}, session = fb.session) {
  for (const label of Object.keys(PATH)) answer(label, data[label], metaFor[label] || OK, session)
}

const store = new Map()
function signIn(uid) { fb.session = uid; fb.authCb(uid ? { uid, email: `${uid}@example.test` } : null) }
function start(uid = 'household') {
  store.clear()
  fb.listeners = []; fb.commits = []; fb.pending = false; fb.resolvers = []; fb.session = null; fb.refuse = 0; fb.throwOnWrite = false
  const m = mount(DataProvider, { children: null })
  signIn(uid)
  return { v: () => m.tree.props.value }
}
// Lets the promise callbacks of what was sent run, as they do before the next tap.
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
const writes = () => fb.commits.flat()
const wrote = (pred) => writes().some(pred)

beforeEach(() => {
  resetCommitLog()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 4, 12, 0, 0))
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
// Every save in a test carried the write pass, last in its batch (testing/passLog).
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); expectPassesRight() })

describe('which answers each kind of write waits for', () => {
  it('a ledger with nothing pending, every answer from the server: nothing is written', () => {
    const { v } = start()
    feed(quiet())
    v().materializeMonth(2027, 1)
    expect(v().ready).toBe(true)
    expect(writes()).toEqual([])
  })

  it('opening a month waits for the bills as well as the rows', () => {
    const { v } = start()
    const d = quiet()
    d.instances = d.instances.filter((r) => r.id !== 'gym_2027-02')
    feed(d, { templates: CACHED })
    v().materializeMonth(2027, 2)
    expect(writes()).toEqual([])
    answer('templates', d.templates, OK)
    expect(wrote((o) => o.kind === 'set' && o.path === 'instances/gym_2027-02')).toBe(true)
  })

  it('and for its own unsent changes to be acknowledged', () => {
    const { v } = start()
    const d = quiet()
    d.instances = d.instances.filter((r) => r.id !== 'gym_2027-02')
    feed(d, { instances: { fromCache: false, hasPendingWrites: true } })
    v().materializeMonth(2027, 2)
    expect(writes()).toEqual([])
  })

  it('the autopay sweep waits for its setting as well as the rows and bills', () => {
    const { v } = start()
    const d = quiet()
    d.templates.push(WATER)
    d.instances.push(row(WATER, 2026, 12))
    feed(d, { prefs: CACHED })
    expect(v().ready).toBe(true)
    expect(wrote((o) => o.path === 'instances/water_2026-12')).toBe(false)
    answer('prefs', d.prefs, OK)
    expect(wrote((o) => o.kind === 'update' && o.path === 'instances/water_2026-12' && o.data.paid === true)).toBe(true)
  })

  it('the autopay sweep also waits for the rows', () => {
    const { v } = start()
    const d = quiet()
    d.templates.push(WATER)
    d.instances.push(row(WATER, 2026, 12))
    feed(d, { instances: CACHED })
    expect(v().ready).toBe(true)
    expect(writes()).toEqual([])
  })

  it('settling a mission waits for the missions as well as the rows and bills', () => {
    const { v } = start()
    const d = quiet()
    d.templates.push(SAVINGS)
    d.instances.push(row(SAVINGS, 2026, 11, { amount: 5000 }))
    d.missions = [{ id: 'm1', description: 'CABIN FUND', targetAmount: 1000, targetDate: { year: 2026, month: 11 }, checked: true, status: 'active' }]
    feed(d, { missions: CACHED })
    expect(v().ready).toBe(true)
    expect(wrote((o) => o.path === 'missions/m1')).toBe(false)
    answer('missions', d.missions, OK)
    expect(wrote((o) => o.path === 'missions/m1' && o.data.status === 'achieved')).toBe(true)
  })

  it('settling a mission also waits for the bills', () => {
    start()
    const d = quiet()
    d.templates.push(SAVINGS)
    d.instances.push(row(SAVINGS, 2026, 11, { amount: 5000 }))
    d.missions = [{ id: 'm1', description: 'CABIN FUND', targetAmount: 1000, targetDate: { year: 2026, month: 11 }, checked: true, status: 'active' }]
    feed(d, { templates: CACHED })
    expect(wrote((o) => o.path === 'missions/m1')).toBe(false)
  })
})

describe('sessions', () => {
  it('answers that arrive for a session that has ended are dropped', () => {
    const { v } = start('household')
    feed(quiet())
    expect(v().templates.length).toBe(2)
    signIn(null)
    expect(v().templates).toEqual([])
    signIn('other')
    // the household's listeners answer late
    feed(quiet(), {}, 'household')
    expect(v().templates).toEqual([])
    expect(v().ready).toBe(false)
  })

  it('a sign-in made on this page is shown nothing from the saved copy until the server answers', () => {
    const { v } = start('household')
    signIn(null)
    signIn('other')
    feed(quiet(), Object.fromEntries(Object.keys(PATH).map((k) => [k, CACHED])))
    expect(v().templates).toEqual([])
    expect(v().ready).toBe(false)
    for (const label of Object.keys(PATH)) answer(label, quiet()[label], OK)
    expect(v().ready).toBe(true)
    expect(v().templates.length).toBe(2)
  })

  it('when the server only confirms the saved copy, what was held back is shown', () => {
    const { v } = start('household')
    signIn(null)
    signIn('other')
    feed(quiet(), Object.fromEntries(Object.keys(PATH).map((k) => [k, CACHED])))
    expect(v().ready).toBe(false)
    for (const label of Object.keys(PATH)) answer(label, quiet()[label], OK, fb.session, true)
    expect(v().ready).toBe(true)
  })

  it('an account signed in when the app opens reads the saved copy with no signal', () => {
    const { v } = start('household')
    feed(quiet(), Object.fromEntries(Object.keys(PATH).map((k) => [k, CACHED])))
    expect(v().ready).toBe(true)
  })

  it('a sign-out clears the unsent count; a late answer to the last account moves nothing', async () => {
    const { v } = start()
    feed(quiet())
    fb.pending = true
    v().setPaid({ ...row(GYM, 2026, 12) }, true)
    expect(v().unsent).toBe(true)
    signIn(null)
    expect(v().unsent).toBe(false)
    signIn('household')
    feed(quiet())
    fb.resolvers.shift()()
    await Promise.resolve(); await Promise.resolve()
    v().setPaid({ ...row(RENT, 2026, 12) }, true)
    expect(v().unsent).toBe(true)
    fb.resolvers.shift()()
    await Promise.resolve(); await Promise.resolve()
    expect(v().unsent).toBe(false)
  })
})

describe('a bill edit made from an unconfirmed view', () => {
  it('saves the bill at once with its record; its rows are judged from the first confirmed view, then the record goes', () => {
    const { v } = start()
    const d = quiet()
    feed(d, { instances: CACHED })
    v().saveTemplate(GYM, { ...GYM, amount: 20 })
    expect(fb.commits).toEqual([[{ kind: 'update', path: 'templates/gym', data: { amount: -20, rowsFrom: { fields: { amount: -10 }, absent: [] } } }]])
    // a second edit before the server answers joins the first
    const gymNow = { ...GYM, amount: -20, rowsFrom: { fields: { amount: -10 }, absent: [] } }
    answer('templates', [RENT, gymNow], CACHED)
    v().saveTemplate(gymNow, { ...gymNow, amount: 30 })
    expect(fb.commits[1]).toEqual([{ kind: 'update', path: 'templates/gym', data: { amount: -30, rowsFrom: { fields: { amount: -10 }, absent: [] } } }])
    expect(fb.commits.length).toBe(2)
    // the view is confirmed (after a restart too: the record is on the bill)
    answer('templates', [RENT, { ...GYM, amount: -30, rowsFrom: { fields: { amount: -10 }, absent: [] } }], OK)
    answer('instances', d.instances, OK)
    const judged = fb.commits[2]
    expect(judged.filter((o) => o.path.startsWith('instances/gym_2027')).map((o) => [o.path, o.data.amount]))
      .toEqual([['instances/gym_2027-01', -30], ['instances/gym_2027-02', -30]])
    expect(judged.at(-1)).toEqual({ kind: 'update', path: 'templates/gym', data: { rowsFrom: DELETE } })
  })

  it('a judging the server refused is tried again with the next edit to that bill, which joins the record', async () => {
    const { v } = start()
    const d = quiet()
    const marked = { ...GYM, amount: -20, rowsFrom: { fields: { amount: -10 }, absent: [] } }
    fb.refuse = 1
    feed({ ...d, templates: [RENT, marked] })
    expect(fb.commits.length).toBe(1)
    await flush()
    expect(v().notice?.text).toBe('Not saved: Rows of GYM. The server refused it, so it is back as it was.')
    // still confirmed, record still there: the next edit joins it and the rows are judged again
    v().saveTemplate(marked, { ...marked, amount: 30 })
    expect(fb.commits[1]).toEqual([{ kind: 'update', path: 'templates/gym', data: { amount: -30, rowsFrom: { fields: { amount: -10 }, absent: [] } } }])
    answer('templates', [RENT, { ...marked, amount: -30 }], OK)
    const judged = fb.commits[2]
    expect(judged.filter((o) => o.path.startsWith('instances/gym_2027')).map((o) => o.data.amount)).toEqual([-30, -30])
    expect(judged.at(-1).data).toEqual({ rowsFrom: DELETE })
  })

  it('a judging the server refused is not sent again when the next answer still shows its record', async () => {
    const { v } = start()
    const d = quiet()
    const marked = { ...GYM, amount: -20, rowsFrom: { fields: { amount: -10 }, absent: [] } }
    fb.refuse = 1
    feed({ ...d, templates: [RENT, marked] })
    expect(fb.commits.length).toBe(1)
    await flush()
    expect(v().notice?.text).toBe('Not saved: Rows of GYM. The server refused it, so it is back as it was.')
    // The SDK takes the refused change back: both lists answer again, confirmed, the record still on the bill.
    answer('instances', [...d.instances], OK)
    answer('templates', [RENT, { ...marked }], OK)
    await flush()
    expect(fb.commits.length).toBe(1)
  })

  it('with a confirmed view and no record, the bill and its rows go in one batch, as before', () => {
    const { v } = start()
    feed(quiet())
    v().saveTemplate(GYM, { ...GYM, amount: 20 })
    expect(fb.commits.length).toBe(1)
    expect(fb.commits[0][0]).toEqual({ kind: 'update', path: 'templates/gym', data: { amount: -20 } })
    expect(fb.commits[0].some((o) => o.path === 'instances/gym_2027-01' && o.data.amount === -20)).toBe(true)
  })
})

// The household's documents as this device and the server hold them once every
// recorded batch has landed (the fake acknowledges at once). show() answers the
// bill and row listeners from it, as the server (OK) or as the saved copy with no
// signal (CACHED); settle() answers as the server until nothing more is written.
// echo() is the SDK showing this device's own writes before the server takes
// them (unsent), as it does before the next tap can land; settle() does the same
// after each answer.
function ledger(d) {
  const db = { templates: new Map(d.templates.map((t) => [t.id, { ...t }])), instances: new Map(d.instances.map((r) => [r.id, { ...r }])) }
  let applied = 0
  const apply = () => {
    for (; applied < fb.commits.length; applied++) {
      for (const o of fb.commits[applied]) {
        const [col, id] = o.path.split('/')
        if (o.kind === 'delete') { db[col].delete(id); continue }
        const out = o.kind === 'update' || o.merge ? { ...(db[col].get(id) || { id }) } : { id }
        for (const [k, val] of Object.entries(o.data)) { if (val && val.deleteField) delete out[k]; else out[k] = val }
        db[col].set(id, out)
      }
    }
  }
  // The rows answer before the bills: one remote change reaches both listeners together, and a bill
  // edit's rows are judged from the rows of that same change.
  const show = async (meta) => { await flush(); apply(); answer('instances', [...db.instances.values()], meta); answer('templates', [...db.templates.values()], meta) }
  const echo = async () => { await flush(); const n = applied; apply(); if (applied > n) { answer('instances', [...db.instances.values()], { fromCache: false, hasPendingWrites: true }); answer('templates', [...db.templates.values()], { fromCache: false, hasPendingWrites: true }) } }
  const settle = async () => { for (let i = 0; i < 6; i++) { const n = fb.commits.length; await show(OK); await echo(); if (fb.commits.length === n) return } throw new Error('never settled') }
  return { db, show, settle, echo }
}

describe('a session\'s history of bill edits', () => {
  it('the same edit made offline a second time is judged again', async () => {
    const { v } = start()
    const d = quiet()
    feed(d)
    const L = ledger(d)
    const gym = () => v().templates.find((t) => t.id === 'gym')
    await L.show(CACHED); v().saveTemplate(gym(), { ...gym(), amount: 20 }); await L.settle()
    await L.show(OK); v().saveTemplate(gym(), { ...gym(), amount: 10 }); await L.settle()
    await L.show(CACHED); v().saveTemplate(gym(), { ...gym(), amount: 20 })
    expect(fb.commits.at(-1)[0].data.rowsFrom).toEqual({ fields: { amount: -10 }, absent: [] })
    await L.settle()
    expect('rowsFrom' in L.db.templates.get('gym')).toBe(false)
    for (const id of ['gym_2026-12', 'gym_2027-01', 'gym_2027-02']) expect(L.db.instances.get(id).amount).toBe(-20)
    // a ledger with nothing pending gets no write
    const n = fb.commits.length
    await L.show(OK)
    expect(fb.commits.length).toBe(n)
  })

  it('an edit made while the judging of its record is on its way, from a view still showing it, reaches the rows', async () => {
    const { v } = start()
    const d = quiet()
    feed(d)
    const L = ledger(d)
    const gym = () => v().templates.find((t) => t.id === 'gym')
    await L.show(CACHED); v().saveTemplate(gym(), { ...gym(), amount: 20 })
    await L.show(OK) // judged: rows to 20 and the record removed, sent
    expect(gym().rowsFrom).toEqual({ fields: { amount: -10 }, absent: [] })
    v().saveTemplate(gym(), { ...gym(), amount: 25 })
    expect(fb.commits.at(-1)[0].data.rowsFrom).toEqual({ fields: { amount: -20 }, absent: [] })
    await L.settle()
    expect('rowsFrom' in L.db.templates.get('gym')).toBe(false)
    for (const id of ['gym_2026-12', 'gym_2027-01', 'gym_2027-02']) expect(L.db.instances.get(id).amount).toBe(-25)
  })

  it('a judging on its way is not sent again before the SDK reports it unsent', async () => {
    const { v } = start()
    const d = quiet()
    feed(d, { instances: CACHED })
    v().saveTemplate(GYM, { ...GYM, amount: 20 })
    fb.pending = true
    const marked = { ...GYM, amount: -20, rowsFrom: { fields: { amount: -10 }, absent: [] } }
    feed({ ...d, templates: [RENT, marked] })
    expect(fb.commits.length).toBe(2)
    // another answer from the server, before the one that says the judging is unsent
    answer('instances', d.instances.map((r) => ({ ...r })), OK)
    answer('templates', [RENT, { ...marked }], OK)
    expect(fb.commits.length).toBe(2)
  })

  it('a judging the last session sent, taken after a sign-out, does not let the next session send its own twice', async () => {
    const { v } = start()
    const d = quiet()
    feed(d, { instances: CACHED })
    v().saveTemplate(GYM, { ...GYM, amount: 20 })
    fb.pending = true
    const marked = { ...GYM, amount: -20, rowsFrom: { fields: { amount: -10 }, absent: [] } }
    feed({ ...d, templates: [RENT, marked] })
    expect(fb.commits.length).toBe(2)
    signIn(null)
    signIn('household')
    feed({ ...d, templates: [RENT, marked] })
    expect(fb.commits.length).toBe(3) // this session's own judging of the record it sees
    fb.resolvers.shift()() // the last session's judging is taken
    await flush()
    answer('templates', [RENT, { ...marked }], OK)
    expect(fb.commits.length).toBe(3)
  })

  it('made dormant offline, back on, dormant offline again: the future rows go both times', async () => {
    const { v } = start()
    const d = quiet()
    feed(d)
    const L = ledger(d)
    const gym = () => v().templates.find((t) => t.id === 'gym')
    const future = () => [...L.db.instances.keys()].filter((id) => /^gym_2027/.test(id)).sort()
    expect(future()).toEqual(['gym_2027-01', 'gym_2027-02'])
    await L.show(CACHED); v().saveTemplate(gym(), { ...gym(), active: false }); await L.settle()
    expect(future()).toEqual([])
    await L.show(OK); v().saveTemplate(gym(), { ...gym(), active: true }); await L.settle()
    for (const m of [1, 2]) { v().materializeMonth(2027, m); await L.settle() }
    expect(future()).toEqual(['gym_2027-01', 'gym_2027-02'])
    await L.show(CACHED); v().saveTemplate(gym(), { ...gym(), active: false })
    expect(fb.commits.at(-1)[0].data.rowsFrom).toEqual({ fields: { active: true }, absent: [] })
    await L.settle()
    expect(future()).toEqual([])
    expect('rowsFrom' in L.db.templates.get('gym')).toBe(false)
  })

  it('any history of edits, offline or not, repeating earlier figures and confirmed at any point, ends with the rows at the bill', async () => {
    let seed = 7
    const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 16) % n }
    for (let round = 0; round < 60; round++) {
      const { v } = start()
      const d = quiet()
      feed(d)
      const L = ledger(d)
      const gym = () => v().templates.find((t) => t.id === 'gym')
      const steps = []
      for (let i = 0, n = 2 + rand(8); i < n; i++) {
        const step = ['offline', 'offline', 'online', 'confirm'][rand(4)]
        const figure = [10, 20, 30][rand(3)]
        steps.push(step === 'confirm' ? step : `${step} ${figure}`)
        if (step === 'confirm') { await L.settle(); continue }
        await L.show(step === 'offline' ? CACHED : OK)
        await L.echo()
        v().saveTemplate(gym(), { ...gym(), amount: figure })
      }
      await L.settle()
      const bill = L.db.templates.get('gym')
      const rows = ['gym_2026-12', 'gym_2027-01', 'gym_2027-02'].map((id) => L.db.instances.get(id).amount)
      expect({ steps, record: 'rowsFrom' in bill, rows }).toEqual({ steps, record: false, rows: [bill.amount, bill.amount, bill.amount] })
      const n = fb.commits.length
      await L.show(OK)
      expect({ steps, wrote: fb.commits.length - n }).toEqual({ steps, wrote: 0 })
    }
  })
})

describe('a record on a bill of a shape no edit writes (a hand-edited document)', () => {
  const shapes = [{}, [], { fields: 5 }, 'amount', 7, null, { fields: {}, absent: 3 }, { fields: {}, absent: { amount: true } }]
  it.each(shapes.map((r) => [JSON.stringify(r), r]))('%s: the app opens, the record is removed, no row is written', async (_n, r) => {
    const { v } = start()
    const d = quiet()
    expect(() => feed({ ...d, templates: [RENT, { ...GYM, rowsFrom: r }] })).not.toThrow()
    expect(v().ready).toBe(true)
    expect(fb.commits).toEqual([[{ kind: 'update', path: 'templates/gym', data: { rowsFrom: DELETE } }]])
    // an edit of that bill with no signal starts a sound record
    answer('instances', d.instances, CACHED)
    expect(() => v().saveTemplate({ ...GYM, rowsFrom: r }, { ...GYM, amount: 20 })).not.toThrow()
    expect(fb.commits.at(-1)).toEqual([{ kind: 'update', path: 'templates/gym', data: { amount: -20, rowsFrom: { fields: { amount: -10 }, absent: [] } } }])
  })
})

describe('a bill paid with a card, with no signal', () => {
  const CARD = tpl('cedar-visa', 'CEDAR VISA', { category: 'Credit Card', amount: -300, dueDay: 25, dueLabel: '25th' })
  const withCard = () => { const d = quiet(); d.templates.push(CARD); d.instances.push(row(CARD, 2026, 12), row(CARD, 2027, 1)); return d }

  it('marking it saves the field at once with its record; judged once confirmed, it changes no row', () => {
    const { v } = start()
    const d = withCard()
    feed(d, { instances: CACHED })
    v().saveTemplate(GYM, { ...GYM, paidWith: { card: 'cedar-visa' } })
    const record = { fields: {}, absent: ['paidWith'] }
    expect(fb.commits).toEqual([[{ kind: 'update', path: 'templates/gym', data: { paidWith: { card: 'cedar-visa' }, rowsFrom: record } }]])
    const marked = { ...GYM, paidWith: { card: 'cedar-visa' }, rowsFrom: record }
    feed({ ...d, templates: [RENT, marked, CARD] })
    // the record goes and nothing else is written: a mark is read through, never written to a row
    expect(fb.commits.slice(1)).toEqual([[{ kind: 'update', path: 'templates/gym', data: { rowsFrom: DELETE } }]])
    expect(v().instances.find((i) => i.id === 'gym_2026-12').onCard).toEqual({ key: 'cedar-visa', name: 'CEDAR VISA' })
  })

  it('a mark joined with a figure change before confirmation: the rows take the figure, never the mark', () => {
    const { v } = start()
    const d = withCard()
    feed(d, { instances: CACHED })
    v().saveTemplate(GYM, { ...GYM, paidWith: { card: 'cedar-visa' } })
    const m1 = { ...GYM, paidWith: { card: 'cedar-visa' }, rowsFrom: { fields: {}, absent: ['paidWith'] } }
    answer('templates', [RENT, m1, CARD], CACHED)
    v().saveTemplate(m1, { ...m1, amount: 30 })
    expect(fb.commits[1]).toEqual([{ kind: 'update', path: 'templates/gym',
      data: { amount: -30, rowsFrom: { fields: { amount: -10 }, absent: ['paidWith'] } } }])
    feed({ ...d, templates: [RENT, { ...m1, amount: -30, rowsFrom: { fields: { amount: -10 }, absent: ['paidWith'] } }, CARD] })
    const judged = fb.commits[2]
    expect(judged.filter((o) => o.path.startsWith('instances/')).map((o) => [o.path, o.data]))
      .toEqual([['instances/gym_2026-12', { amount: -30 }], ['instances/gym_2027-01', { amount: -30 }], ['instances/gym_2027-02', { amount: -30 }]])
    expect(judged.at(-1)).toEqual({ kind: 'update', path: 'templates/gym', data: { rowsFrom: DELETE } })
  })

  it('back to the bank with no signal removes the field, as with signal', () => {
    const { v } = start()
    const d = withCard()
    const marked = { ...GYM, paidWith: { card: 'cedar-visa' } }
    feed({ ...d, templates: [RENT, marked, CARD] }, { instances: CACHED })
    v().saveTemplate(marked, { ...marked, paidWith: null })
    expect(fb.commits).toEqual([[{ kind: 'update', path: 'templates/gym',
      data: { paidWith: DELETE, rowsFrom: { fields: { paidWith: { card: 'cedar-visa' } }, absent: [] } } }]])
  })

  it('a row only shown carries onCard on screen; ticking it writes the row without it', () => {
    const { v } = start()
    const d = withCard()
    d.instances = d.instances.filter((r) => r.id !== 'gym_2027-02')
    const marked = { ...GYM, paidWith: { card: 'cedar-visa' } }
    feed({ ...d, templates: [RENT, marked, CARD] }, { instances: CACHED })
    v().materializeMonth(2027, 2)
    const shown = v().instances.find((i) => i.id === 'gym_2027-02')
    expect(shown.onCard).toEqual({ key: 'cedar-visa', name: 'CEDAR VISA' })
    v().setPaid(shown, true)
    expect(writes().filter((o) => o.path === 'instances/gym_2027-02')).toHaveLength(1)
    expect(writes().some((o) => o.data && 'onCard' in o.data)).toBe(false)
  })

  it('deleting a row only shown writes nothing and offers no Undo; one gone from the server comes back as stored', () => {
    const { v } = start()
    const d = withCard()
    d.instances = d.instances.filter((r) => r.id !== 'gym_2027-02')
    const marked = { ...GYM, paidWith: { card: 'cedar-visa' } }
    feed({ ...d, templates: [RENT, marked, CARD] }, { instances: CACHED })
    v().materializeMonth(2027, 2)
    v().deleteInstance(v().instances.find((i) => i.id === 'gym_2027-02'))
    expect(fb.commits).toEqual([])
    expect(v().undoAction).toBe(null)
    const read = v().instances.find((i) => i.id === 'gym_2026-12')
    answer('instances', d.instances.filter((r) => r.id !== 'gym_2026-12'), CACHED)
    v().deleteInstance(read)
    v().undoAction.undo()
    const back = writes().find((o) => o.kind === 'set' && o.path === 'instances/gym_2026-12')
    expect(back.data).toEqual((({ id, ...rest }) => rest)(row(GYM, 2026, 12)))
  })
})

describe('the month note', () => {
  it('names planned rows only while the view is unconfirmed', () => {
    const { v } = start()
    const d = quiet()
    d.instances = d.instances.filter((r) => r.id !== 'gym_2027-02')
    feed(d, { instances: CACHED })
    v().materializeMonth(2027, 2)
    expect(v().planned.has('gym_2027-02')).toBe(true)
    answer('instances', d.instances, OK)
    expect(v().planned.size).toBe(0)
  })

  it('with signal, opening a month never names its rows, even when the SDK reports them unsent before it shows them', () => {
    const { v } = start()
    const d = quiet()
    d.instances = d.instances.filter((r) => r.id !== 'gym_2027-02')
    feed(d)
    fb.pending = true
    v().materializeMonth(2027, 2)
    expect(writes().some((o) => o.kind === 'set' && o.path === 'instances/gym_2027-02')).toBe(true)
    expect(v().planned.size).toBe(0)
    // the metadata listener first: unsent changes, and the rows not shown yet
    answer('instances', d.instances, { fromCache: false, hasPendingWrites: true }, fb.session, true)
    expect(v().planned.size).toBe(0)
    // then the rows, still unacknowledged
    answer('instances', [...d.instances, row(GYM, 2027, 2)], { fromCache: false, hasPendingWrites: true })
    expect(v().planned.size).toBe(0)
  })

  it('rows whose writing the server refused are named again while the view is unconfirmed', async () => {
    const { v } = start()
    const d = quiet()
    d.instances = d.instances.filter((r) => r.id !== 'gym_2027-02')
    feed(d)
    fb.pending = true
    v().materializeMonth(2027, 2)
    fb.resolvers.shift().reject(Object.assign(new Error('refused'), { code: 'permission-denied' }))
    for (let i = 0; i < 5; i++) await Promise.resolve()
    answer('instances', d.instances, CACHED)
    expect(v().planned.has('gym_2027-02')).toBe(true)
  })
})

describe('refusals', () => {
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
  it('a write the SDK will not even take offers no Undo, and says so', () => {
    const { v } = start()
    feed(quiet())
    fb.throwOnWrite = true
    v().setPaid({ ...row(GYM, 2026, 12) }, true)
    expect(v().undoAction).toBe(null)
    expect(v().notice?.text).toMatch(/^Not saved: /)
  })

  it('an un-tick of an interval bill the server refuses can be tried again and still puts its next due month back', async () => {
    const WATER_Q = tpl('water-q', 'WATER', { amount: -90, dueDay: 20, frequency: 'quarterly', nextDue: { year: 2027, month: 2 } })
    const { v } = start()
    const d = quiet()
    d.templates.push(WATER_Q)
    const r = row(WATER_Q, 2027, 2)
    d.instances.push(r)
    feed(d)
    v().setPaid(r, true)
    const moved = fb.commits[0].find((o) => o.path === 'templates/water-q').data.nextDue
    expect(moved).toEqual({ year: 2027, month: 5 })
    await flush()
    answer('templates', d.templates.map((t) => (t.key === 'water-q' ? { ...t, nextDue: moved } : t)))
    answer('instances', d.instances.map((x) => (x.id === r.id ? { ...x, paid: true, userOverride: true } : x)))
    fb.refuse = 1
    v().setPaid({ ...r, paid: true, userOverride: true }, false)
    await flush()
    expect(v().notice?.text).toMatch(/^Not saved: /)
    v().setPaid({ ...r, paid: true, userOverride: true }, false)
    const retry = fb.commits.at(-1)
    expect(retry.find((o) => o.path === 'templates/water-q')?.data).toEqual({ nextDue: { year: 2027, month: 2 } })
  })
})

describe('the Month screen\'s sheets go through the same path', () => {
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }
  const CHK = tpl('elm-checking', 'ELM CHECKING BALANCE', { category: 'Balance', type: 'Balance', accountKind: 'checking', amount: 0, dueDay: 1, dueLabel: '' })

  it('a balance typed into a row only shown (unconfirmed month) lands on that row, and nothing waits for the server', () => {
    const { v } = start()
    const d = quiet()
    d.templates.push(CHK)
    d.instances.push(row(CHK, 2026, 12, { amount: 2500 }))
    feed(d, { instances: CACHED })
    v().materializeMonth(2027, 1)
    expect(v().instances.some((i) => i.id === 'elm-checking_2027-01')).toBe(true)
    fb.pending = true
    const write = v().saveBalances([{ id: 'elm-checking_2027-01', patch: { amount: 2600, estimated: false, userOverride: true } }])
    expect(write).toBeInstanceOf(Promise)
    const [op] = fb.commits[0]
    expect(op).toEqual({ kind: 'set', path: 'instances/elm-checking_2027-01', merge: true,
      data: { templateKey: 'elm-checking', year: 2027, month: 1, seq: 1, amount: 2600, estimated: false, userOverride: true } })
    expect(v().undoAction?.label).toMatch(/balance/)
    expect(v().unsent).toBe(true)
  })

  it('a one-off the server refuses: its Undo goes and the one notice says the server refused it', async () => {
    const { v } = start()
    feed(quiet())
    fb.refuse = 1
    v().addOneOff('none_2026-12_x123', { templateKey: null, year: 2026, month: 12, seq: 99, name: 'GUTTER REPAIR', category: 'Home', type: 'Expense',
      dueDay: 4, dueLabel: '', amount: -80, autopay: false, paid: false, userOverride: true, adhoc: true, isCredit: false, notes: '' })
    expect(fb.commits[0][0].path).toBe('instances/none_2026-12_x123')
    expect(v().undoAction).not.toBe(null)
    await flush()
    expect(v().undoAction).toBe(null)
    expect(v().notice.text).toBe('Not saved: one-off GUTTER REPAIR. The server refused it, so it is back as it was.')
  })

  it('a change that goes wrong on the phone is not blamed on the server', () => {
    const { v } = start()
    feed(quiet())
    fb.throwOnWrite = true
    v().setPaid({ ...row(GYM, 2026, 12) }, true)
    expect(v().notice.text).toBe('Not saved: Marked paid: GYM. It went wrong on this phone before it was sent, so nothing was changed.')
  })

  it('a sign-out takes the notice away; a refusal that arrives later for the old session says nothing', async () => {
    const { v } = start()
    feed(quiet())
    fb.throwOnWrite = true
    v().setPaid({ ...row(RENT, 2026, 12) }, true)
    expect(v().notice).not.toBe(null)
    signIn(null)
    expect(v().notice).toBe(null)
    signIn('household')
    feed(quiet())
    fb.throwOnWrite = false
    fb.pending = true
    v().setPaid({ ...row(GYM, 2026, 12) }, true)
    signIn(null)
    signIn('household')
    feed(quiet())
    fb.resolvers.shift().reject(Object.assign(new Error('refused'), { code: 'permission-denied' }))
    await flush()
    expect(v().notice).toBe(null)
    expect(v().unsent).toBe(false)
  })
})

// Paying ahead from the Matrix (lib/payAhead) obeys what every other write does.
describe('paying ahead', () => {
  const QUARTER = tpl('water-q', 'WATER', { amount: -90, dueDay: 20, frequency: 'quarterly', nextDue: { year: 2027, month: 2 } })
  const MAR = { y: 2027, m: 3 }
  const gym = (v) => v().templates.find((t) => t.key === 'gym')

  it('from a confirmed view: the whole row, as opening the month writes it, ticked, with the date the tick moves', () => {
    const { v } = start()
    const d = quiet()
    d.templates.push(QUARTER)
    feed(d)
    expect(v().viewConfirmed).toBe(true)
    v().payAhead(gym(v), [MAR])
    v().payAhead(v().templates.find((t) => t.key === 'water-q'), [{ y: 2027, m: 2 }])
    const [gymRow] = fb.commits[0]
    const { id: _i, ...want } = row(GYM, 2027, 3, { paid: true, userOverride: true })
    expect(gymRow).toEqual({ kind: 'set', path: 'instances/gym_2027-03', merge: false, data: want })
    expect(fb.commits[1].map((o) => [o.kind, o.path, o.kind === 'update' ? o.data : o.data.paid]))
      .toEqual([['set', 'instances/water-q_2027-02', true], ['update', 'templates/water-q', { nextDue: { year: 2027, month: 5 } }]])
  })

  it('from a view the server has not confirmed: each row ticked as a row only shown is, nothing else written; Undo un-ticks it the same way', async () => {
    const { v } = start()
    const d = quiet()
    feed(d, { instances: CACHED })
    expect(v().viewConfirmed).toBe(false)
    expect(await v().payAhead(gym(v), [MAR, { y: 2027, m: 4 }])).toBe(2)
    expect(fb.commits).toEqual([[
      { kind: 'set', path: 'instances/gym_2027-03', merge: true, data: { templateKey: 'gym', year: 2027, month: 3, seq: 1, paid: true, userOverride: true } },
      { kind: 'set', path: 'instances/gym_2027-04', merge: true, data: { templateKey: 'gym', year: 2027, month: 4, seq: 1, paid: true, userOverride: true } },
    ]])
    expect(v().undoAction.label).toBe('Paid ahead: GYM (2)')
    // The SDK shows the ticks at once, as rows holding only them.
    answer('instances', [...d.instances, ...fb.commits[0].map((o) => ({ id: o.path.split('/')[1], ...o.data }))], { fromCache: true, hasPendingWrites: true })
    v().undoAction.undo()
    expect(fb.commits[1]).toEqual([
      { kind: 'update', path: 'instances/gym_2027-03', data: { paid: false, userOverride: false } },
      { kind: 'update', path: 'instances/gym_2027-04', data: { paid: false, userOverride: false } },
    ])
  })

  it('a row another device already made, with a figure and a note typed in, keeps them: only the tick lands', async () => {
    const { v } = start()
    const d = quiet()
    // The server has March, opened and filled in on another device; this phone's copy does not.
    const server = quiet()
    server.instances.push(row(GYM, 2027, 3, { amount: -35, notes: 'class pack', userOverride: true }))
    const L = ledger(server)
    feed(d, { instances: CACHED })
    v().payAhead(gym(v), [MAR])
    await L.settle()
    const { id: _i, ...stored } = L.db.instances.get('gym_2027-03')
    expect(stored).toEqual({ ...row(GYM, 2027, 3), id: undefined, amount: -35, notes: 'class pack', paid: true, userOverride: true })
  })

  it('a row nobody made is filled in once the view is confirmed, with the figure opening the month gives it', async () => {
    const { v } = start()
    const d = quiet()
    const L = ledger(d)
    feed(d, { instances: CACHED })
    v().payAhead(gym(v), [MAR])
    await L.settle()
    const { id: _i, notes: _n, ...want } = row(GYM, 2027, 3, { paid: true, userOverride: true })
    const { id: _j, ...got } = L.db.instances.get('gym_2027-03')
    // A note is never filled in on someone's behalf (lib/materialize LEFT_ALONE): it reads as none.
    expect(got).toEqual(want)
    const n = fb.commits.length
    await L.show(OK)
    expect(fb.commits.length).toBe(n)
  })

  it('a bill whose ticks move its next due date is not paid ahead from an unconfirmed view: nothing written, and the screen says so', () => {
    const { v } = start()
    const d = quiet()
    d.templates.push(QUARTER)
    feed(d, { templates: CACHED })
    const q = v().templates.find((t) => t.key === 'water-q')
    v().payAhead(q, [{ y: 2027, m: 2 }])
    expect(writes()).toEqual([])
    expect(v().undoAction).toBe(null)
    expect(v().notice.text).toBe("Not saved: paying WATER ahead. It moves the bill's next due date, which waits for the saved copy of your bills online, and this phone does not have it yet. Nothing was changed; try again with signal.")
    // A bill whose ticks move no date goes from the same view.
    v().payAhead(gym(v), [MAR])
    expect(writes().map((o) => [o.path, o.merge])).toEqual([['instances/gym_2027-03', true]])
  })

  it('refused from an unconfirmed view: its Undo goes, and the notice says the server refused it', async () => {
    const { v } = start()
    feed(quiet(), { instances: CACHED })
    fb.refuse = 1
    v().payAhead(gym(v), [MAR])
    await flush()
    expect(v().undoAction).toBe(null)
    expect(v().notice.text).toBe('Not saved: Paid ahead: GYM. The server refused it, so it is back as it was.')
  })

  it('refused from a confirmed view: the Undo goes, and an un-tick later does not move the date back for it', async () => {
    const { v } = start()
    const d = quiet()
    d.templates.push(QUARTER)
    feed(d)
    fb.refuse = 1
    const q = v().templates.find((t) => t.key === 'water-q')
    v().payAhead(q, [{ y: 2027, m: 2 }])
    await flush()
    expect(v().undoAction).toBe(null)
    expect(v().notice.text).toBe('Not saved: Paid ahead: WATER. The server refused it, so it is back as it was.')
    // Another device then pays February and moves the date on. Un-ticking that row here is
    // not this session's tick to take back: the date stays.
    const paidThere = row(QUARTER, 2027, 2, { paid: true, userOverride: true })
    answer('instances', [...d.instances, paidThere])
    answer('templates', d.templates.map((t) => (t.key === 'water-q' ? { ...t, nextDue: { year: 2027, month: 5 } } : t)))
    v().setPaid(paidThere, false)
    expect(fb.commits.at(-1)).toEqual([{ kind: 'update', path: 'instances/water-q_2027-02', data: { paid: false, userOverride: true } }])
  })

  it('Undo from a confirmed view: the rows go, the date goes back, and the tick is forgotten', async () => {
    const { v } = start()
    const d = quiet()
    d.templates.push(QUARTER)
    feed(d)
    v().payAhead(v().templates.find((t) => t.key === 'water-q'), [{ y: 2027, m: 2 }])
    v().undoAction.undo()
    expect(fb.commits[1]).toEqual([
      { kind: 'delete', path: 'instances/water-q_2027-02' },
      { kind: 'update', path: 'templates/water-q', data: { nextDue: { year: 2027, month: 2 } } },
    ])
    await flush()
    // Another device pays February afterwards; un-ticking it here leaves the date it set.
    const paidThere = row(QUARTER, 2027, 2, { paid: true, userOverride: true })
    answer('instances', [...d.instances, paidThere])
    answer('templates', d.templates.map((t) => (t.key === 'water-q' ? { ...t, nextDue: { year: 2027, month: 5 } } : t)))
    v().setPaid(paidThere, false)
    expect(fb.commits.at(-1)).toEqual([{ kind: 'update', path: 'instances/water-q_2027-02', data: { paid: false, userOverride: true } }])
  })

  it('handed over, not waited for: the server has not answered and the Undo is already offered', async () => {
    const { v } = start()
    feed(quiet())
    fb.pending = true
    const n = await v().payAhead(gym(v), [MAR])
    expect(n).toBe(1)
    expect(fb.resolvers.length).toBe(1)
    expect(v().undoAction.label).toBe('Paid ahead: GYM')
  })
})

// "Mission accomplished" goes through saveMission like Drop: one update of the
// three fields the app's own settlement writes, an Undo that puts each back as
// stored (a field the mission never had is removed again), and nothing the app
// writes afterwards, whatever the balance or the date. Made-up household.
describe('Mission accomplished', () => {
  const withSavings = (amount, missions) => {
    const d = quiet()
    d.templates.push(SAVINGS)
    d.instances.push(row(SAVINGS, 2026, 11, { amount }))
    d.missions = missions
    return d
  }
  it('active, ticked, a future month, no resolvedAt ever stored: one update; Undo restores and removes', () => {
    const { v } = start()
    const g = { id: 'm1', description: 'CABIN FUND', targetAmount: 1000, targetDate: { year: 2027, month: 3 }, checked: true, status: 'active' }
    feed(withSavings(50, [g]))
    expect(writes()).toEqual([])
    v().saveMission(g, missionAccomplishedFields(Date.now()))
    expect(writes()).toEqual([{ kind: 'update', path: 'missions/m1', data: { checked: false, status: 'achieved', resolvedAt: Date.now() } }])
    expect(v().undoAction.label).toBe('Edited CABIN FUND')
    v().undoAction.undo()
    expect(writes()[1]).toEqual({ kind: 'update', path: 'missions/m1', data: { checked: true, status: 'active', resolvedAt: DELETE } })
    expect(writes()).toHaveLength(2)
  })
  it('lapsed: Undo puts lapsed, unticked and its own resolvedAt back', () => {
    const { v } = start()
    const g = { id: 'm2', description: 'DECK STAIN', targetAmount: 900, targetDate: { year: 2026, month: 10 }, checked: false, status: 'lapsed', resolvedAt: 111 }
    feed(withSavings(50, [g]))
    v().saveMission(g, missionAccomplishedFields(Date.now()))
    v().undoAction.undo()
    expect(writes()).toEqual([
      { kind: 'update', path: 'missions/m2', data: { checked: false, status: 'achieved', resolvedAt: Date.now() } },
      { kind: 'update', path: 'missions/m2', data: { checked: false, status: 'lapsed', resolvedAt: 111 } },
    ])
  })
  it('once stored, the app never judges it again: past month, balance short or covered, or none', () => {
    for (const amount of [10, 5000, null]) {
      const { v } = start()
      const done = { id: 'm3', description: 'CABIN FUND', targetAmount: 1000, targetDate: { year: 2026, month: 11 }, ...missionAccomplishedFields(5) }
      const d = amount == null ? { ...quiet(), missions: [done] } : withSavings(amount, [done])
      feed(d)
      expect(v().ready).toBe(true)
      expect(writes()).toEqual([])
    }
  })
})
