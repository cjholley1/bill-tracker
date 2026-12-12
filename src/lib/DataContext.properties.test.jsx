// B2 and B3 through the provider's own write path (send, offer, Undo), run
// without a browser or a database, with the same hand-fed listeners as
// DataContext.wiring.test.jsx: adding a property and marking one sold, their
// Undo, and what is said when the server refuses either. Made-up household.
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

// ---------------------------------------------------------------- the household
// Synthetic only. Today is 4 December 2026.
const tpl = (key, name, extra = {}) => ({ id: key, key, name, category: 'Bill', type: 'Expense', amount: -100, dueDay: 10, dueLabel: '10th', autopay: false, active: true, frequency: 'monthly', ...extra })
const row = (t, y, m, extra = {}) => ({ id: `${t.key}_${y}-${String(m).padStart(2, '0')}`, templateKey: t.key, year: y, month: m, seq: 1,
  name: t.name, category: t.category, type: t.type, dueDay: t.dueDay, dueLabel: t.dueLabel, amount: t.amount, autopay: t.autopay,
  paid: false, userOverride: false, notes: '', estimated: false, ...extra })
const RENT = tpl('elm-street-rent', 'ELM STREET RENT', { amount: -1200, dueDay: 5, dueLabel: '5th' })
const GYM = tpl('gym', 'GYM', { amount: -10, dueDay: 20, dueLabel: '20th' })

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

beforeEach(() => {
  resetCommitLog()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 4, 12, 0, 0))
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
// Every save in a test carried the write pass, last in its batch (testing/passLog).
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); expectPassesRight() })


const ELM = { id: 'elm-street', name: 'Elm Street', isRental: true, rentAmount: 1200 }
const withProps = (props = [ELM]) => ({ ...quiet(), properties: props })

describe('B2: adding a property', () => {
  it('a name and the toggle: one write of { name, isRental }, and Undo removes it', () => {
    const { v } = start()
    feed(withProps())
    expect(v().addProperty({ name: 'Maple Duplex', isRental: false })).toBe(null)
    expect(fb.commits).toEqual([[{ kind: 'set', path: 'properties/maple-duplex', data: { name: 'Maple Duplex', isRental: false }, merge: false }]])
    expect(v().undoAction.label).toBe('Added Maple Duplex')
    v().undoAction.undo()
    expect(fb.commits[1]).toEqual([{ kind: 'delete', path: 'properties/maple-duplex' }])
  })

  it('with a rent: the record, its rent bill and this month\'s row in one batch', () => {
    const { v } = start()
    feed(withProps())
    v().addProperty({ name: 'Birch Loft', isRental: true, rent: '1350', dueDay: '4' })
    expect(fb.commits).toHaveLength(1)
    const [batch] = fb.commits
    expect(batch.map((o) => `${o.kind} ${o.path}`)).toEqual(['set properties/birch-loft', 'set templates/birch-loft-rent', 'set instances/birch-loft-rent_2026-12'])
    expect(batch[0].data).toEqual({ name: 'Birch Loft', isRental: true })
    expect(batch[1].data).toMatchObject({ key: 'birch-loft-rent', name: 'Birch Loft Rent', category: 'Birch Loft', type: 'Income', amount: 1350, dueDay: 4, active: true })
    expect(batch[2].data).toMatchObject({ templateKey: 'birch-loft-rent', year: 2026, month: 12, amount: 1350, paid: false, estimated: false })
  })

  // The listeners answer with what the add wrote; `change` alters that first.
  const added = (change = (x) => x) => {
    const { v } = start()
    const d = withProps()
    feed(d)
    v().addProperty({ name: 'Birch Loft', isRental: true, rent: '1350', dueDay: '4' })
    const [prop, bill, dec] = fb.commits[0]
    const back = change({
      properties: [...d.properties, { id: 'birch-loft', ...prop.data }],
      templates: [...d.templates, { id: 'birch-loft-rent', ...bill.data }],
      instances: [...d.instances, { id: 'birch-loft-rent_2026-12', ...dec.data }],
    })
    feed({ ...d, ...back })
    return { v, dec }
  }
  const undoSent = (v) => { const before = fb.commits.length; v().undoAction.undo(); return fb.commits.slice(before) }

  it('one Undo removes the record, the bill and the row, each still as the add made it', () => {
    const { v } = added()
    expect(undoSent(v).flat().map((o) => `${o.kind} ${o.path}`)).toEqual([
      'delete properties/birch-loft', 'delete templates/birch-loft-rent', 'delete instances/birch-loft-rent_2026-12'])
  })

  it('an Undo tapped before the listeners have answered removes the same three', () => {
    const { v } = start()
    feed(withProps())
    v().addProperty({ name: 'Birch Loft', isRental: true, rent: '1350', dueDay: '4' })
    expect(undoSent(v).flat().map((o) => o.path)).toEqual(['properties/birch-loft', 'templates/birch-loft-rent', 'instances/birch-loft-rent_2026-12'])
  })

  // S3: Undo never removes what the owner has used since.
  for (const [what, change, why] of [
    ['the row was ticked paid (another device, within the Undo time)', (b) => ({ ...b, instances: b.instances.map((r) => (r.id === 'birch-loft-rent_2026-12' ? { ...r, paid: true, userOverride: true, amount: 733, notes: 'tenant paid late' } : r)) }),
      'Its rent for this month was ticked or changed since.'],
    ['the row got a note', (b) => ({ ...b, instances: b.instances.map((r) => (r.id === 'birch-loft-rent_2026-12' ? { ...r, notes: 'late' } : r)) }),
      'Its rent for this month was ticked or changed since.'],
    ['another row of the bill was made (a later month opened)', (b) => ({ ...b, instances: [...b.instances, { ...b.instances.at(-1), id: 'birch-loft-rent_2027-01', month: 1, year: 2027 }] }),
      'Its rent bill has another month\'s row now.'],
    ['the bill was edited', (b) => ({ ...b, templates: b.templates.map((t) => (t.id === 'birch-loft-rent' ? { ...t, amount: 1400 } : t)) }),
      'Its rent bill was changed since.'],
    ['the property was saved with a figure', (b) => ({ ...b, properties: b.properties.map((p) => (p.id === 'birch-loft' ? { ...p, rentAmount: 1350 } : p)) }),
      'The property was changed since.'],
  ]) {
    it(`Undo changes nothing and says why when ${what}`, () => {
      const { v } = added(change)
      expect(undoSent(v)).toEqual([])
      expect(v().notice.text).toBe(`Not undone: Added Birch Loft. ${why} Nothing was removed.`)
    })
  }

  // S1: ids are picked from this phone's copy, so only a copy the server has
  // confirmed may pick them.
  for (const [what, metaFor] of [
    ['the properties are read from the cache (offline, or a stale copy)', { properties: { fromCache: true, hasPendingWrites: false } }],
    ['the bills hold a change not yet acknowledged', { templates: { fromCache: false, hasPendingWrites: true } }],
    ['the rows are read from the cache', { instances: { fromCache: true, hasPendingWrites: false } }],
  ]) {
    it(`from an unconfirmed view (${what}): nothing is written, no Undo, and the sheet is told it needs a connection`, () => {
      const { v } = start()
      feed(withProps(), metaFor)
      expect(v().addProperty({ name: 'Maple Duplex', isRental: true, rent: '999', dueDay: '9' })).toEqual({ connection: 'unconfirmed' })
      expect(fb.commits).toEqual([])
      expect(v().undoAction).toBe(null)
    })
  }
  it('once the server confirms the copy, the same add goes', () => {
    const { v } = start()
    feed(withProps(), { properties: { fromCache: true, hasPendingWrites: false } })
    expect(v().addProperty({ name: 'Maple Duplex', isRental: false })).toEqual({ connection: 'unconfirmed' })
    answer('properties', [ELM])
    expect(v().addProperty({ name: 'Maple Duplex', isRental: false })).toBe(null)
    expect(fb.commits).toHaveLength(1)
  })

  it('S2: a stored row already at the rent row\'s id (filed under another bill) is never written over', () => {
    const { v } = start()
    const d = withProps()
    d.instances = [...d.instances, { ...row(GYM, 2026, 12), id: 'lakeside-rent_2026-12', templateKey: 'legacy-oddity', paid: true, notes: 'keep me' }]
    feed(d)
    v().addProperty({ name: 'Lakeside', isRental: true, rent: '800', dueDay: '3' })
    const paths = fb.commits[0].map((o) => o.path)
    expect(paths).toEqual(['properties/lakeside', 'templates/lakeside-rent-2', 'instances/lakeside-rent-2_2026-12'])
    expect(paths).not.toContain('instances/lakeside-rent_2026-12')
  })

  it('problems write nothing and are handed back', () => {
    const { v } = start()
    feed(withProps())
    expect(v().addProperty({ name: 'elm street', isRental: true })).toEqual({ name: 'taken' })
    expect(v().addProperty({ name: 'Birch', isRental: true, rent: 'x' })).toEqual({ rent: 'unreadable' })
    expect(fb.commits).toEqual([])
    expect(v().undoAction).toBe(null)
  })

  it('a second property of a name whose id is taken gets -2', () => {
    const { v } = start()
    feed(withProps([ELM, { id: 'birch-loft', name: 'Old Birch' }]))
    v().addProperty({ name: 'Birch Loft', isRental: false })
    expect(fb.commits[0][0].path).toBe('properties/birch-loft-2')
  })

  it('refused by the server: its Undo goes and the screen says what was not saved', async () => {
    const { v } = start()
    feed(withProps())
    fb.refuse = 1
    v().addProperty({ name: 'Birch Loft', isRental: true, rent: '900' })
    expect(v().undoAction).not.toBe(null)
    await flush()
    expect(v().undoAction).toBe(null)
    expect(v().notice.text).toBe('Not saved: Added Birch Loft. The server refused it, so it is back as it was.')
  })

  it('handed over with no answer yet (no signal): Undo is on offer at once', () => {
    const { v } = start()
    feed(withProps())
    fb.pending = true
    v().addProperty({ name: 'Birch Loft', isRental: false })
    expect(v().undoAction.label).toBe('Added Birch Loft')
    expect(v().unsent).toBe(true)
  })

  it('an Undo the server refuses says so', async () => {
    const { v } = start()
    feed(withProps())
    v().addProperty({ name: 'Birch Loft', isRental: false })
    await flush()
    fb.refuse = 1
    v().undoAction.undo()
    await flush()
    expect(v().notice.text).toBe('Not saved: Undo of "Added Birch Loft". The server refused it, so it is back as it was.')
  })
})

describe('B3: marking a property sold', () => {
  it('stores soldAt on the property, with Undo that removes it again', () => {
    const { v } = start()
    feed(withProps())
    v().markPropertySold(ELM, { year: 2026, month: 12 })
    expect(fb.commits).toEqual([[{ kind: 'update', path: 'properties/elm-street', data: { soldAt: { year: 2026, month: 12 } } }]])
    expect(v().undoAction.label).toBe('Marked sold: Elm Street')
    v().undoAction.undo()
    expect(fb.commits[1]).toEqual([{ kind: 'update', path: 'properties/elm-street', data: { soldAt: DELETE } }])
  })

  it('the sheet\'s other changes go with it, and Undo puts each back as it was', () => {
    const { v } = start()
    feed(withProps())
    v().markPropertySold(ELM, { year: 2026, month: 11 }, { rentAmount: 1250, managementFee: 0 })
    expect(fb.commits[0][0].data).toEqual({ rentAmount: 1250, managementFee: 0, soldAt: { year: 2026, month: 11 } })
    v().undoAction.undo()
    expect(fb.commits[1][0].data).toEqual({ rentAmount: 1200, managementFee: DELETE, soldAt: DELETE })
  })

  it('not sold after all: soldAt removed, and Undo puts it back', () => {
    const { v } = start()
    const sold = { ...ELM, soldAt: { year: 2026, month: 10 } }
    feed(withProps([sold]))
    v().markPropertySold(sold, null)
    expect(fb.commits[0][0]).toEqual({ kind: 'update', path: 'properties/elm-street', data: { soldAt: DELETE } })
    expect(v().undoAction.label).toBe('Not sold: Elm Street')
    v().undoAction.undo()
    expect(fb.commits[1][0].data).toEqual({ soldAt: { year: 2026, month: 10 } })
  })

  it('only the year and month are stored, whatever else the caller passed', () => {
    const { v } = start()
    feed(withProps())
    v().markPropertySold(ELM, { year: 2026, month: 12, label: 'December 2026' })
    expect(fb.commits[0][0].data).toEqual({ soldAt: { year: 2026, month: 12 } })
  })

  it('refused by the server: its Undo goes and the screen says so', async () => {
    const { v } = start()
    feed(withProps())
    fb.refuse = 1
    v().markPropertySold(ELM, { year: 2026, month: 12 })
    await flush()
    expect(v().undoAction).toBe(null)
    expect(v().notice.text).toBe('Not saved: Marked sold: Elm Street. The server refused it, so it is back as it was.')
  })

  it('nothing is written by the provider on its own for a sold property', () => {
    const { v } = start()
    feed(withProps([{ ...ELM, soldAt: { year: 2026, month: 1 } }]))
    v().materializeMonth(2026, 12)
    expect(writes()).toEqual([])
  })
})

describe('addTemplate after its document moved into newTemplateDoc', () => {
  // addTemplate's document exactly as 4d89493 built it inline.
  const before = (key, fields, templates) => {
    const maxSort = Math.max(0, ...templates.map((t) => t.sortOrder ?? 0))
    const type = fields.type || 'Expense'
    const amt = Number(fields.amount ?? 0) || 0
    const amount = (type === 'Transfer' || type === 'Balance') ? amt : (type === 'Expense' ? -Math.abs(amt) : Math.abs(amt)) || 0
    return { key, active: true, autopay: false, notes: '', dueLabel: '', dueDay: null, frequency: 'monthly', nextDue: null, anchorDate: null, dueDay2: null,
      sortOrder: maxSort + 1, ...fields, amount }
  }
  it('writes the same document, field for field and in the same order', () => {
    for (const fields of [
      { name: 'SAVINGS BALANCE', category: 'Balance', type: 'Balance', accountKind: 'savings', frequency: 'monthly', dueDay: 1, amount: 0 },
      { name: 'GARDEN', category: 'Bill', type: 'Expense', amount: 45, dueDay: 9, dueLabel: '9TH', autopay: true, active: true, episodic: false, currentOverride: null },
      { name: 'SIDE PAY', category: 'Income', type: 'Income', amount: -300 },
      { name: 'MOVE', category: 'Transfer', type: 'Transfer', amount: -150, savingsContribution: true },
      { name: 'NO TYPE' },
    ]) {
      const { v } = start()
      const d = quiet()
      feed(d)
      v().addTemplate(fields)
      const [op] = fb.commits[0]
      expect(JSON.stringify(op.data)).toBe(JSON.stringify(before(op.data.key, fields, d.templates)))
    }
  })
})
