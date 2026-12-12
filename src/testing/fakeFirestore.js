// Test-only: an in-memory stand-in for the parts of firebase/firestore that
// DataContext calls, so a test can run the real DataProvider (under mountForm)
// and read back exactly what it wrote.
//
// In a test file:
//   vi.mock('firebase/firestore', async () => (await import('../testing/fakeFirestore.js')).firestore)
//   const { resetStore, storeDump } = await import('../testing/fakeFirestore.js')
//
// Like the real one: a batch is applied whole or not at all, an update of a
// missing document fails, a field set to deleteField() is removed, and
// listeners hear about a change after the write returns, never during it.
// Only `==` filters are understood.
//
// The write pass: meta/writer is stored like any document (serverTimestamp()
// gives the SERVER_TS sentinel of passLog.js), so a test can read it back with
// storeDump('meta'). A dump of no collection in particular leaves it out, so a
// suite that compares whole dumps compares household data only; every commit,
// pass included, is also noted in passLog's commitLog, which is where a test
// asks whether a save carried the pass.
import { SERVER_TS, record, resetCommitLog } from './passLog.js'

const store = new Map()   // 'collection/id' -> data
const listeners = new Set()
const DELETE = Symbol('deleteField')

const clone = (v) => structuredClone(v)

export function resetStore(seed = {}) {
  store.clear()
  listeners.clear()
  resetCommitLog()
  control.retryTx = 0
  for (const [col, docs] of Object.entries(seed)) {
    for (const [id, data] of Object.entries(docs)) store.set(`${col}/${id}`, clone(data))
  }
}

// A test's switches. retryTx: this many attempts of the next transaction are
// thrown away after the update function has run, as the SDK does when the
// server turns a commit down because what it read has changed; the function
// then runs again from the start.
export const control = { retryTx: 0 }

// Every document, in path order, as JSON: two stores are byte-identical when
// their dumps are equal strings. With no collection named, the write pass
// (meta/writer) is left out: it is not household data.
export function storeDump(col) {
  return JSON.stringify([...store.entries()]
    .filter(([p]) => (col ? p.startsWith(`${col}/`) : p !== 'meta/writer'))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

// A commit as passLog sees it: every write in staging order, by path.
const noted = (kind, writes) => record(kind, writes.map((w) => ({ op: w.op, path: w.ref.path, data: w.data })))

const notify = () => queueMicrotask(() => { for (const l of [...listeners]) l() })

const docsOf = (ref) => [...store.entries()]
  .filter(([p]) => p.startsWith(`${ref.name}/`) && !p.slice(ref.name.length + 1).includes('/'))
  .filter(([, d]) => (ref.where || []).every(({ field, value }) => d[field] === value))
  .map(([p, d]) => ({ id: p.slice(ref.name.length + 1), data: () => clone(d) }))

const snapOf = (ref) => (ref.kind === 'doc'
  ? { id: ref.id, exists: () => store.has(ref.path), data: () => (store.has(ref.path) ? clone(store.get(ref.path)) : undefined) }
  : { docs: docsOf(ref), metadata: { fromCache: false } })

const patched = (cur, patch) => {
  const next = { ...cur }
  for (const [k, v] of Object.entries(patch)) { if (v === DELETE) delete next[k]; else next[k] = clone(v) }
  return next
}

// Applies a list of writes to a copy first, so a failing write leaves the store as it was.
function apply(writes) {
  const work = new Map(store)
  for (const w of writes) {
    if (w.op === 'set') work.set(w.ref.path, patched({}, w.data))
    else if (w.op === 'update') {
      if (!work.has(w.ref.path)) throw Object.assign(new Error(`No document to update: ${w.ref.path}`), { code: 'not-found' })
      work.set(w.ref.path, patched(work.get(w.ref.path), w.data))
    } else work.delete(w.ref.path)
  }
  store.clear()
  for (const [p, d] of work) store.set(p, d)
  notify()
}

export const firestore = {
  collection: (_db, name) => ({ kind: 'collection', name }),
  doc: (_db, name, id) => ({ kind: 'doc', name, id, path: `${name}/${id}` }),
  where: (field, op, value) => {
    if (op !== '==') throw new Error(`fakeFirestore: only == filters, not ${op}`)
    return { field, value }
  },
  query: (ref, ...where) => ({ ...ref, where: [...(ref.where || []), ...where] }),
  // (ref, onNext) or (ref, options, onNext), as the SDK takes them. Every answer
  // is the server's, with nothing of this device's left to send.
  onSnapshot(ref, a, b) {
    const onNext = typeof a === 'function' ? a : b
    const l = () => onNext({ ...snapOf(ref), metadata: { fromCache: false, hasPendingWrites: false } })
    listeners.add(l)
    queueMicrotask(l)
    return () => listeners.delete(l)
  },
  getDocs: async (ref) => snapOf(ref),
  setDoc: async (ref, data) => apply([{ op: 'set', ref, data }]),
  updateDoc: async (ref, data) => apply([{ op: 'update', ref, data }]),
  deleteDoc: async (ref) => apply([{ op: 'delete', ref }]),
  deleteField: () => DELETE,
  serverTimestamp: () => SERVER_TS,
  writeBatch() {
    const writes = []
    const batch = {
      set: (ref, data) => { writes.push({ op: 'set', ref, data }); return batch },
      update: (ref, data) => { writes.push({ op: 'update', ref, data }); return batch },
      delete: (ref) => { writes.push({ op: 'delete', ref }); return batch },
      commit: async () => { noted('batch', writes); return apply(writes) },
    }
    return batch
  },
  // The update function gets a transaction whose reads see the store as it is;
  // what it stages is applied whole when it returns, or thrown away and run
  // again (control.retryTx). Each attempt that returns is noted, as a batch is.
  async runTransaction(_db, fn) {
    for (;;) {
      const writes = []
      const tx = {
        get: async (ref) => snapOf(ref),
        set: (ref, data) => { writes.push({ op: 'set', ref, data }); return tx },
        update: (ref, data) => { writes.push({ op: 'update', ref, data }); return tx },
        delete: (ref) => { writes.push({ op: 'delete', ref }); return tx },
      }
      const result = await fn(tx)
      noted('tx', writes)
      if (control.retryTx > 0) { control.retryTx--; continue }
      apply(writes)
      return result
    }
  },
}
