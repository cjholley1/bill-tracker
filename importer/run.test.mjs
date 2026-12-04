import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runImport, saveBackup, seedEntries, createBatchWriter } from './run.mjs'
import { COUNTED_COLLECTIONS, writeGate, decideImport } from '../src/lib/importGuard.js'

// A fake Firestore. Synthetic data only.
function fakeBackend(initial = {}, opts = {}) {
  const store = Object.fromEntries(COUNTED_COLLECTIONS.map((n) => [n, new Map(Object.entries(initial[n] || {}))]))
  const log = { counts: [], reads: [], commits: [], order: [] }
  let commitNo = 0
  return {
    store, log,
    countCollection: async (name) => {
      log.order.push(`count:${name}`)
      if (opts.countFails?.includes(name)) { const e = new Error('denied'); e.code = 'permission-denied'; throw e }
      return store[name].size
    },
    readCollection: async (name) => {
      log.order.push(`read:${name}`)
      if (opts.readFails === name) throw new Error('read broke')
      const docs = [...store[name]].map(([id, data]) => ({ id, data }))
      return opts.readShort === name ? docs.slice(1) : docs
    },
    commit: async (name, entries) => {
      commitNo++
      log.order.push(`commit:${name}:${entries.length}`)
      if (opts.hold) await opts.hold(commitNo, name)
      if (opts.failOn === commitNo) { const e = new Error('x'); e.code = 'deadline-exceeded'; throw e }
      for (const { id, data } of entries) store[name].set(id, data)
      log.commits.push([name, entries.length])
    },
  }
}

const seed = {
  templates: [{ key: 'elm-rent', amount: -100 }, { key: 'elm-power', amount: -40 }],
  instances: Array.from({ length: 7 }, (_, i) => ({ templateKey: 'elm-rent', year: 2026, month: i + 1, paid: false })),
  properties: [{ name: 'Elm Street 12' }],
}
const liveDocs = {
  templates: { 'elm-rent': { key: 'elm-rent', amount: -125 } },
  instances: { 'elm-rent_2026-01': { paid: true, notes: 'typed' }, 'extra_2026-01': { paid: true } },
  properties: {}, missions: { m1: { name: 'Roof' } }, settings: { plan: { a: 1 } },
}
const PHRASE = 'overwrite 3 rows'   // 1 template + 2 instances + 0 properties

let root
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'import-test-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

function harness(over = {}) {
  const out = [], err = []
  const signals = new EventEmitter()
  const exits = []
  const o = {
    seed, force: false, interactive: true, askPhrase: async () => { throw new Error('should not ask') },
    backupRoot: join(root, 'live', 'backups'), io: { out: (s) => out.push(s), err: (s) => err.push(s) },
    now: () => new Date('2026-12-04T10:05:33.000Z'), signals, exit: (c) => exits.push(c), chunk: 3,
    ...over,
  }
  return { o, out, err, signals, exits, text: () => out.join('') + err.join('') }
}

describe('seedEntries', () => {
  it('keeps the deterministic document ids the importer has always used', () => {
    const e = seedEntries({ templates: [{ key: 'elm-rent' }], instances: [{ templateKey: 'elm-rent', year: 2026, month: 3 }], properties: [{ name: 'Elm Street #12!' }] })
    expect(e.templates[0].id).toBe('elm-rent')
    expect(e.instances[0].id).toBe('elm-rent_2026-03')
    expect(e.properties[0].id).toBe('elm-street-12')
  })
})

describe('runImport on an empty project', () => {
  it('counts all five collections, then writes all three, in batches, with no copy needed', async () => {
    const b = fakeBackend()
    const h = harness()
    expect(await runImport({ backend: b, ...h.o })).toBe(0)
    expect(b.log.order.slice(0, 5)).toEqual(COUNTED_COLLECTIONS.map((n) => `count:${n}`))
    expect(b.store.templates.size).toBe(2)
    expect(b.store.instances.size).toBe(7)
    expect(b.store.properties.size).toBe(1)
    expect(b.log.commits.map((c) => c[1])).toEqual([2, 3, 3, 1, 1])
    expect(readdirSync(root)).toEqual([])   // no backup folder was made
    expect(h.text()).toMatch(/Import complete/)
  })
})

describe('runImport on a ledger that holds data', () => {
  it('without --force writes nothing, reads nothing but counts, and says what it found', async () => {
    const b = fakeBackend(liveDocs)
    const h = harness()
    expect(await runImport({ backend: b, ...h.o })).toBe(2)
    expect(b.log.commits).toEqual([])
    expect(b.log.order.every((s) => s.startsWith('count:'))).toBe(true)
    expect(h.text()).toMatch(/instances\s+2/)
    expect(h.text()).toMatch(/missions\s+1/)
  })

  it('--force with no terminal writes nothing and does not ask', async () => {
    const b = fakeBackend(liveDocs)
    const h = harness({ force: true, interactive: false })
    expect(await runImport({ backend: b, ...h.o })).toBe(2)
    expect(b.log.commits).toEqual([])
  })

  it('--force with the wrong phrase writes nothing and makes no copy', async () => {
    const b = fakeBackend(liveDocs)
    const h = harness({ force: true, askPhrase: async () => 'overwrite my live data' })
    expect(await runImport({ backend: b, ...h.o })).toBe(2)
    expect(b.log.commits).toEqual([])
    expect(readdirSync(root)).toEqual([])
  })

  it('the prompt shows the phrase with the live row count', async () => {
    const b = fakeBackend(liveDocs)
    const h = harness({ force: true, askPhrase: async () => 'no' })
    await runImport({ backend: b, ...h.o })
    expect(h.err.join('')).toContain(`type exactly: ${PHRASE}`)
  })

  it('a forced run saves all five collections BEFORE the first write, then overwrites', async () => {
    const b = fakeBackend(liveDocs)
    const h = harness({ force: true, askPhrase: async () => PHRASE })
    expect(await runImport({ backend: b, ...h.o })).toBe(0)

    const firstCommit = b.log.order.findIndex((s) => s.startsWith('commit:'))
    const reads = b.log.order.slice(0, firstCommit).filter((s) => s.startsWith('read:'))
    expect(reads).toEqual(COUNTED_COLLECTIONS.map((n) => `read:${n}`))

    const folders = readdirSync(join(root, 'live', 'backups'))
    expect(folders).toEqual(['2026-12-04T10-05-33Z-before-import'])
    const dir = join(root, 'live', 'backups', folders[0])
    expect(readdirSync(dir).sort()).toEqual(['instances.json', 'manifest.json', 'missions.json', 'properties.json', 'settings.json', 'templates.json'])
    const inst = JSON.parse(readFileSync(join(dir, 'instances.json'), 'utf8'))
    expect(inst.find((d) => d.id === 'elm-rent_2026-01').data).toEqual({ paid: true, notes: 'typed' })
    expect(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).counts)
      .toEqual({ templates: 1, instances: 2, properties: 0, missions: 1, settings: 1 })
    // the live row was overwritten by the seed (this is what the copy is for)
    expect(b.store.instances.get('elm-rent_2026-01').paid).toBe(false)
    expect(h.text()).toContain(dir)
  })

  it('if the copy cannot be read, nothing is written', async () => {
    const b = fakeBackend(liveDocs, { readFails: 'missions' })
    const h = harness({ force: true, askPhrase: async () => PHRASE })
    expect(await runImport({ backend: b, ...h.o })).toBe(1)
    expect(b.log.commits).toEqual([])
    expect(h.err.join('')).toMatch(/Could not save a copy.*\n.*Nothing was written/)
  })

  it('if the copy is incomplete, nothing is written', async () => {
    const b = fakeBackend(liveDocs, { readShort: 'instances' })
    const h = harness({ force: true, askPhrase: async () => PHRASE })
    expect(await runImport({ backend: b, ...h.o })).toBe(1)
    expect(b.log.commits).toEqual([])
    expect(h.err.join('')).toMatch(/incomplete: read 1 documents, expected 2/)
  })

  it('if the copy cannot be written to disk, nothing is written', async () => {
    const blocker = join(root, 'blocker')
    writeFileSync(blocker, 'a file where a folder is needed')
    const b = fakeBackend(liveDocs)
    const h = harness({ force: true, askPhrase: async () => PHRASE, backupRoot: join(blocker, 'backups') })
    expect(await runImport({ backend: b, ...h.o })).toBe(1)
    expect(b.log.commits).toEqual([])
  })

  it('a count that cannot be read refuses, even with --force and the phrase, and says so', async () => {
    const b = fakeBackend(liveDocs, { countFails: ['settings'] })
    const h = harness({ force: true, askPhrase: async () => PHRASE })
    expect(await runImport({ backend: b, ...h.o })).toBe(2)
    expect(b.log.commits).toEqual([])
    expect(h.err.join('')).toMatch(/Could not count settings: permission-denied/)
    expect(h.err.join('')).toMatch(/settings\s+could not be read/)
  })
})

describe('runImport when the upload fails or is interrupted', () => {
  it('a failure after some writes ends with per-collection counts, "partly overwritten" and the copy path', async () => {
    const b = fakeBackend(liveDocs, { failOn: 3 })   // commits: templates 2, instances 3, instances 3(fails)
    const h = harness({ force: true, askPhrase: async () => PHRASE, showProgress: true })
    expect(await runImport({ backend: b, ...h.o })).toBe(1)
    const all = h.out.join('') + h.err.join('')
    const last = all.slice(all.lastIndexOf('IMPORT DID NOT FINISH'))
    expect(last).toMatch(/no restore tool/)
    expect(last).toMatch(/putting back every saved document, and deleting the documents the import added/)
    expect(last).toMatch(/templates 2, instances 3, properties 0/)
    expect(last).toMatch(/partly overwritten/)
    expect(last).toMatch(/before-import/)
    expect(last).toMatch(/in flight/)   // the failed batch may or may not have been applied
  })

  it('the progress counter is ended before the error text, so they do not share a line', async () => {
    const b = fakeBackend(liveDocs, { failOn: 3 })
    const h = harness({ force: true, askPhrase: async () => PHRASE, showProgress: true })
    await runImport({ backend: b, ...h.o })
    const all = [...h.out, ...h.err].join('')
    expect(all).toMatch(/\r  instances 3\n/)
    for (const line of all.split('\n')) expect(line).not.toMatch(/\r.*(Upload failed|IMPORT DID NOT)/)
  })

  it('a failure on the very first batch is reported, with zero counts and the batch marked as in flight', async () => {
    const b = fakeBackend(), h = harness()
    const b2 = { ...b, commit: async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }) } }
    expect(await runImport({ backend: b2, ...h.o })).toBe(1)
    // the failed batch is reported as possibly written, never silently ignored
    expect(h.err.join('')).toMatch(/IMPORT DID NOT FINISH: unavailable/)
    expect(h.err.join('')).toMatch(/templates 0, instances 0, properties 0/)
  })

  it('Ctrl-C during a write prints the counts as the last thing, exits 130, and removes its handlers', async () => {
    let release
    const b = fakeBackend(liveDocs, { hold: async (n) => { if (n === 3) await new Promise((r) => { release = r }) } })
    const h = harness({ force: true, askPhrase: async () => PHRASE })
    const run = runImport({ backend: b, ...h.o })
    await new Promise((r) => setTimeout(r, 50))
    expect(h.signals.listenerCount('SIGINT')).toBe(1)
    h.signals.emit('SIGINT')
    expect(h.exits).toEqual([130])
    const last = h.err.join('').slice(h.err.join('').lastIndexOf('IMPORT DID NOT FINISH'))
    expect(last).toMatch(/no restore tool/)
    expect(last).toMatch(/interrupted \(SIGINT\)/)
    expect(last).toMatch(/templates 2, instances 3, properties 0/)
    expect(last).toMatch(/up to 3 documents for instances was in flight/)
    expect(last).toMatch(/partly overwritten/)
    expect(last).toMatch(/before-import/)
    release(); await run
    for (const s of ['SIGINT', 'SIGHUP', 'SIGTERM']) expect(h.signals.listenerCount(s)).toBe(0)
  })

  it('hang-up and kill are handled the same way, with their own exit codes', async () => {
    for (const [sig, code] of [['SIGHUP', 129], ['SIGTERM', 143]]) {
      let release
      const b = fakeBackend({}, { hold: async (n) => { if (n === 1) await new Promise((r) => { release = r }) } })
      const h = harness()
      const run = runImport({ backend: b, ...h.o })
      await new Promise((r) => setTimeout(r, 20))
      h.signals.emit(sig)
      expect(h.exits).toEqual([code])
      expect(h.err.join('')).toMatch(new RegExp(`interrupted \\(${sig}\\)`))
      release(); await run
    }
  })
})

describe('the copy is faithful or the import stops', () => {
  const run = async (docs, extra = {}) => {
    const b = fakeBackend(docs)
    const h = harness({ force: true, askPhrase: async () => 'overwrite 3 rows', ...extra })
    const code = await runImport({ backend: b, ...h.o })
    return { b, h, code }
  }
  const base = () => JSON.parse(JSON.stringify(liveDocs))
  class Timestamp { constructor() { this.seconds = 1; this.nanoseconds = 0 } }
  class GeoPoint { constructor() { this.latitude = 1; this.longitude = 2 } }

  it('a document with its own "id" field keeps both its id and the field', async () => {
    const docs = base(); docs.instances['elm-rent_2026-01'] = { id: 'field-value', paid: true }
    const { b, h, code } = await run(docs)
    expect(code).toBe(0)
    const dir = join(root, 'live', 'backups', readdirSync(join(root, 'live', 'backups'))[0])
    const saved = JSON.parse(readFileSync(join(dir, 'instances.json'), 'utf8'))
    expect(saved.find((d) => d.id === 'elm-rent_2026-01')).toEqual({ id: 'elm-rent_2026-01', data: { id: 'field-value', paid: true } })
    expect(b.log.commits.length).toBeGreaterThan(0)
  })

  it('a Timestamp, GeoPoint, NaN, Infinity or undefined stops the forced import before any write, naming collection and field kind', async () => {
    const cases = [
      ['missions', 'm1', { due: new Timestamp() }, 'Timestamp'],
      ['templates', 'elm-rent', { where: { pin: new GeoPoint() } }, 'GeoPoint'],
      ['instances', 'extra_2026-01', { amount: NaN }, 'NaN'],
      ['instances', 'extra_2026-01', { list: [1, Infinity] }, 'Infinity'],
      ['settings', 'plan', { x: undefined }, 'undefined'],
    ]
    for (const [coll, id, data, kind] of cases) {
      const docs = base(); docs[coll][id] = data
      const { b, h, code } = await run(docs)
      expect(code).toBe(1)
      expect(b.log.commits).toEqual([])
      const msg = h.err.join('')
      expect(msg).toMatch(/cannot be saved as plain JSON without changing them/)
      expect(msg).toContain(`${coll}/${id}`)
      expect(msg).toContain(kind)
      expect(msg).toMatch(/Nothing was written/)
      expect(existsSync(join(root, 'live', 'backups'))).toBe(false)   // not even a folder
    }
  })

  it('a ledger holding -0 gets its copy (saved as 0) and the import goes ahead', async () => {
    const docs = base(); docs.instances['elm-rent_2026-01'] = { paid: true, amount: -0 }
    const { code } = await run(docs)
    expect(code).toBe(0)
    const dir = join(root, 'live', 'backups', readdirSync(join(root, 'live', 'backups'))[0])
    const saved = JSON.parse(readFileSync(join(dir, 'instances.json'), 'utf8'))
    expect(saved.find((d) => d.id === 'elm-rent_2026-01').data.amount).toBe(0)
  })

  it('plain data (numbers, strings, booleans, null, plain objects, arrays) saves without complaint', async () => {
    const docs = base(); docs.missions.m1 = { a: 1.5, b: 'x', c: true, d: null, e: { f: [1, { g: 'h' }] } }
    expect((await run(docs)).code).toBe(0)
  })
})

describe('batchWrite is tied to the guard', () => {
  const counted = { templates: 0, instances: 0, properties: 0, missions: 0, settings: 0 }
  const opened = () => { const g = writeGate(); g.open(decideImport({ counts: counted })); return g }

  it('refuses any write before the gate is opened, and sends nothing', async () => {
    const b = fakeBackend()
    const w = createBatchWriter({ backend: b, gate: writeGate() })
    await expect(w('templates', [{ id: 'a', data: {} }])).rejects.toThrow(/before the import was approved/)
    expect(b.log.commits).toEqual([])
  })

  it('refuses a collection that was not counted, and sends nothing', async () => {
    const b = fakeBackend()
    const w = createBatchWriter({ backend: b, gate: opened() })
    for (const name of ['users', 'plans', 'Templates']) {
      await expect(w(name, [{ id: 'a', data: {} }])).rejects.toThrow(/not counted/)
    }
    expect(b.log.order).toEqual([])
  })

  it('writes a counted collection in batches once approved', async () => {
    const b = fakeBackend()
    const w = createBatchWriter({ backend: b, gate: opened(), chunk: 2 })
    expect(await w('templates', [1, 2, 3].map((n) => ({ id: String(n), data: {} })))).toBe(3)
    expect(b.log.commits).toEqual([['templates', 2], ['templates', 1]])
  })

  it('a project where a count failed gets no gate, so no write', async () => {
    const b = fakeBackend({}, { countFails: ['missions'] })
    const h = harness()
    expect(await runImport({ backend: b, ...h.o })).toBe(2)
    expect(b.log.commits).toEqual([])
  })
})

describe('saveBackup', () => {
  it('never reuses a folder from the same second', async () => {
    const b = fakeBackend(liveDocs)
    const counts = { templates: 1, instances: 2, properties: 0, missions: 1, settings: 1 }
    const args = { backend: b, counts, backupRoot: join(root, 'bk'), now: () => new Date('2026-12-04T10:05:33.000Z') }
    const a = await saveBackup(args), c = await saveBackup(args)
    expect(a).not.toBe(c)
    expect(c).toMatch(/-before-import-2$/)
  })
})
