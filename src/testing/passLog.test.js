// The checker the provider tests lean on (testing/passLog): it must say so when a save
// goes out without its pass, or with a wrong one, or with the pass anywhere but last.
import { describe, it, expect } from 'vitest'
import { passProblems, withPassLog, commitLog, resetCommitLog, SERVER_TS, PASS_PATH } from './passLog.js'

const PASS = { op: 'set', path: PASS_PATH, data: { gen: 1, at: SERVER_TS } }
const ROW = { op: 'update', path: 'instances/a_2026-12', data: { paid: true } }
const batch = (...writes) => ({ kind: 'batch', writes })
const tx = (...writes) => ({ kind: 'tx', writes })

describe('passProblems', () => {
  it('is empty for a batch with its pass last, and a transaction that writes with its pass last', () => {
    expect(passProblems([batch(ROW, PASS), tx(ROW, ROW, PASS)])).toEqual([])
  })
  it('is empty for a transaction that wrote nothing and carries no pass', () => {
    expect(passProblems([tx()])).toEqual([])
  })
  it('names a batch with no pass', () => {
    expect(passProblems([batch(ROW)])).toEqual(['#0 batch: 0 passes, not 1'])
  })
  it('names a transaction that wrote and has no pass', () => {
    expect(passProblems([tx(ROW)])).toEqual(['#0 tx: 0 passes, not 1'])
  })
  it('names two passes in one batch or transaction', () => {
    expect(passProblems([batch(ROW, PASS, PASS), tx(ROW, PASS, PASS)])).toEqual(['#0 batch: 2 passes, not 1', '#1 tx: 2 passes, not 1'])
  })
  it('names a pass that is not the last write', () => {
    expect(passProblems([batch(PASS, ROW), tx(PASS, ROW)])).toEqual(['#0 batch: the pass is not the last write', '#1 tx: the pass is not the last write'])
  })
  it('names a transaction that wrote nothing but the pass, and a batch holding only the pass', () => {
    expect(passProblems([tx(PASS), batch(PASS)])).toEqual(['#0 tx: wrote nothing but the pass', '#1 batch: a batch with no data in it'])
  })
  it('names a pass with the wrong generation, the wrong time, or other fields', () => {
    const with_ = (data) => batch(ROW, { ...PASS, data })
    expect(passProblems([with_({ gen: 2, at: SERVER_TS })])).toEqual(['#0 batch: gen 2, not 1'])
    expect(passProblems([with_({ gen: 1, at: 12345 })])).toEqual(['#0 batch: "at" is not the server timestamp'])
    expect(passProblems([with_({ gen: 1, at: SERVER_TS, who: 'me' })])).toEqual(['#0 batch: the pass has fields at,gen,who'])
    expect(passProblems([batch(ROW, { ...PASS, op: 'update' })])).toEqual(['#0 batch: the pass is a update, not a set'])
  })
})

describe('withPassLog', () => {
  const inner = () => {
    const kept = []
    const batchOf = () => {
      const b = {
        set: (ref, data) => { kept.push(['set', ref.path, data]); return b },
        update: (ref, data) => { kept.push(['update', ref.path, data]); return b },
        delete: (ref) => { kept.push(['delete', ref.path]); return b },
        commit: async () => {},
      }
      return b
    }
    return { kept, api: { writeBatch: batchOf } }
  }
  it('notes the pass in the log and keeps it out of what the wrapped mock records', async () => {
    resetCommitLog()
    const { kept, api } = inner()
    const w = withPassLog(api)
    const b = w.writeBatch({})
    b.update({ path: 'instances/a' }, { paid: true })
    b.set({ path: PASS_PATH }, { gen: 1, at: w.serverTimestamp() })
    await b.commit()
    expect(kept).toEqual([['update', 'instances/a', { paid: true }]])
    expect(commitLog).toEqual([{ kind: 'batch', writes: [
      { op: 'update', path: 'instances/a', data: { paid: true } },
      { op: 'set', path: PASS_PATH, data: { gen: 1, at: SERVER_TS } },
    ] }])
    expect(passProblems()).toEqual([])
    resetCommitLog()
  })
  it('notes a transaction attempt when its update function returns, and not one that throws', async () => {
    resetCommitLog()
    const staged = []
    const w = withPassLog({ runTransaction: async (_db, fn) => fn({ get: async () => 'snap', set: (r) => { staged.push(r.path) } }) })
    expect(await w.runTransaction({}, async (t) => { await t.get({}); t.set({ path: 'instances/a' }, {}); t.set({ path: PASS_PATH }, {}); return 'ok' })).toBe('ok')
    await expect(w.runTransaction({}, async (t) => { t.set({ path: 'instances/b' }, {}); throw new Error('no') })).rejects.toThrow('no')
    expect(staged).toEqual(['instances/a', 'instances/b'])
    expect(commitLog.map((e) => [e.kind, e.writes.map((x) => x.path)])).toEqual([['tx', ['instances/a', PASS_PATH]]])
    resetCommitLog()
  })
})
