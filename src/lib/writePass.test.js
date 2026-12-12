// The write pass (lib/writePass): what goes into a batch and into a transaction.
import { describe, it, expect, vi } from 'vitest'

const STAMP = { serverTimestamp: true }
vi.mock('firebase/firestore', () => ({
  doc: (_db, a, b) => ({ path: `${a}/${b}` }),
  serverTimestamp: () => STAMP,
}))

const { WRITE_GEN, passRef, passData, addPass, withPass } = await import('./writePass.js')

const recorder = () => {
  const writes = []
  const w = {
    writes,
    get: async (ref) => ({ ref }),
    set: (ref, data) => { writes.push(['set', ref.path, data]); return w },
    update: (ref, data) => { writes.push(['update', ref.path, data]); return w },
    delete: (ref) => { writes.push(['delete', ref.path]); return w },
  }
  return w
}
const PASS = ['set', 'meta/writer', { gen: WRITE_GEN, at: STAMP }]
const row = { path: 'instances/a_2026-12' }

describe('the pass document', () => {
  it('is one fixed document, with a whole-number generation and the server\'s own time', () => {
    expect(passRef({}).path).toBe('meta/writer')
    expect(Number.isInteger(WRITE_GEN) && WRITE_GEN >= 1).toBe(true)
    expect(passData()).toEqual({ gen: WRITE_GEN, at: STAMP })
  })
})

describe('a batch', () => {
  it('gets the pass as one more set, after what it already held, and is handed back', () => {
    const b = recorder()
    b.update(row, { paid: true })
    expect(addPass({}, b)).toBe(b)
    expect(b.writes).toEqual([['update', row.path, { paid: true }], PASS])
  })
})

describe('a transaction', () => {
  it('that writes gets the pass once, after its own writes, whatever kind they are', () => {
    for (const write of [(t) => t.set(row, { a: 1 }), (t) => t.update(row, { a: 1 }), (t) => t.delete(row)]) {
      const tx = recorder(); const t = withPass({}, tx)
      write(t); t.seal()
      expect(tx.writes).toHaveLength(2)
      expect(tx.writes[1]).toEqual(PASS)
    }
  })
  it('that only reads gets none', async () => {
    const tx = recorder(); const t = withPass({}, tx)
    await t.get(row); t.seal()
    expect(tx.writes).toEqual([])
  })
  it('passes reads through and chains writes as the transaction does', async () => {
    const tx = recorder(); const t = withPass({}, tx)
    expect(await t.get(row)).toEqual({ ref: row })
    expect(t.set(row, { a: 1 }).update(row, { b: 2 })).toBe(t)
  })
  it('counts each try on its own: a second try that only reads carries no pass', () => {
    const first = recorder(); const a = withPass({}, first); a.set(row, { a: 1 }); a.seal()
    const second = recorder(); const b = withPass({}, second); b.seal()
    expect(first.writes).toHaveLength(2)
    expect(second.writes).toEqual([])
  })
  it('a write the transaction refuses is not counted as written past the refusal', () => {
    const tx = recorder(); tx.set = () => { throw new Error('stopped') }
    const t = withPass({}, tx)
    expect(() => t.set(row, { a: 1 })).toThrow('stopped')
  })
})
