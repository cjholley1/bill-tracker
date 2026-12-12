// Test-only: how the tests see the write pass (lib/writePass).
//
// Every save the app sends also writes meta/writer, in the same batch or
// transaction. The in-memory Firestores the tests use each record what was
// written their own way, and an assertion about "what this save wrote" is an
// assertion about household data. So the pass is accounted for apart from the
// data:
//   - a mock built on withPassLog() (below) keeps the pass out of its own
//     records of writes, and notes it here instead;
//   - fakeFirestore.js stores the pass like any document and notes it here too.
// Either way each committed batch, and each attempt of a transaction, becomes
// one entry in commitLog: { kind: 'batch' | 'tx', writes: [{ op, path, data }] },
// every write in the order it was staged, the pass included. passProblems()
// reads the log and says what is wrong with it; a test file runs it after each
// test, so no save in the suite can go out without its pass unseen.
import { expect } from 'vitest'

export const PASS_PATH = 'meta/writer'
// What serverTimestamp() returns in the mocks. A plain frozen object, so it
// survives structuredClone and compares by shape.
export const SERVER_TS = Object.freeze({ __serverTimestamp: true })

export const commitLog = []
export const resetCommitLog = () => { commitLog.length = 0 }
export const record = (kind, writes) => { commitLog.push({ kind, writes: writes.map((w) => ({ ...w })) }) }

export const isPass = (w) => w.path === PASS_PATH
export const passesOf = (entry) => entry.writes.filter(isPass)
export const dataOf = (entry) => entry.writes.filter((w) => !isPass(w))

// The whole log, or the entries of one kind.
export const entries = (kind) => commitLog.filter((e) => !kind || e.kind === kind)

// What is wrong with the log, as readable lines; [] when every entry is right.
//   - a batch: exactly one pass, the last write, and data before it
//   - a transaction attempt that wrote data: exactly one pass, the last write
//   - a transaction attempt that wrote nothing: no pass
//   - the pass itself: { gen: 1, at: <server timestamp> } and nothing else
export function passProblems(log = commitLog) {
  const out = []
  log.forEach((e, i) => {
    const where = `#${i} ${e.kind}`
    const passes = passesOf(e)
    const data = dataOf(e)
    if (e.kind === 'tx' && data.length === 0) {
      if (passes.length) out.push(`${where}: wrote nothing but the pass`)
      return
    }
    if (e.kind === 'batch' && data.length === 0) out.push(`${where}: a batch with no data in it`)
    if (passes.length !== 1) { out.push(`${where}: ${passes.length} passes, not 1`); return }
    if (!isPass(e.writes[e.writes.length - 1])) out.push(`${where}: the pass is not the last write`)
    const p = passes[0]
    if (p.op !== 'set') out.push(`${where}: the pass is a ${p.op}, not a set`)
    const keys = Object.keys(p.data || {}).sort().join(',')
    if (keys !== 'at,gen') out.push(`${where}: the pass has fields ${keys}`)
    else if (p.data.gen !== 1) out.push(`${where}: gen ${p.data.gen}, not 1`)
    else if (p.data.at !== SERVER_TS && JSON.stringify(p.data.at) !== JSON.stringify(SERVER_TS)) out.push(`${where}: "at" is not the server timestamp`)
  })
  return out
}
export const expectPassesRight = () => expect(passProblems()).toEqual([])

// Wraps a mock's firebase/firestore API (anything with writeBatch and,
// optionally, runTransaction) so the pass is noted here and kept out of the
// mock's own records of writes. Everything else goes through as it was.
// A transaction attempt is noted when the update function has returned, which
// is also when the real SDK would send it, or run it again.
export function withPassLog(api) {
  const staging = (recorded, forward) => {
    const w = (op) => (ref, data, ...rest) => {
      const path = ref.path ?? `${ref.col ?? ref.name}/${ref.id}`
      recorded.push({ op, path, data })
      return path === PASS_PATH ? undefined : forward(op, ref, data, ...rest)
    }
    return { set: w('set'), update: w('update'), delete: (ref) => w('delete')(ref) }
  }
  const out = { ...api, serverTimestamp: () => SERVER_TS }
  if (api.writeBatch) {
    out.writeBatch = (...a) => {
      const inner = api.writeBatch(...a)
      const recorded = []
      const stage = staging(recorded, (op, ...args) => inner[op](...args))
      const batch = {
        ...inner,
        set: (...x) => { stage.set(...x); return batch },
        update: (...x) => { stage.update(...x); return batch },
        delete: (...x) => { stage.delete(...x); return batch },
        commit: (...x) => { record('batch', recorded); return inner.commit(...x) },
      }
      return batch
    }
  }
  if (api.runTransaction) {
    out.runTransaction = (db, fn, ...rest) => api.runTransaction(db, async (tx) => {
      const recorded = []
      const stage = staging(recorded, (op, ...args) => tx[op](...args))
      const seen = {
        get: (...x) => tx.get(...x),
        set: (...x) => { stage.set(...x); return seen },
        update: (...x) => { stage.update(...x); return seen },
        delete: (...x) => { stage.delete(...x); return seen },
      }
      const result = await fn(seen)
      record('tx', recorded)
      return result
    }, ...rest)
  }
  return out
}
