import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { watchLedger, PENDING_WAIT_MS, LOAD_WAIT_MS, LEDGER_COLLECTIONS } from './heldLedger.js'
import { buildExport, describeExport } from './exportFile.js'

// A stand-in for the Firestore SDK that behaves like the real one where it matters
// here (Firebase 11, QueryListener.shouldRaiseEvent):
//  - a local write raises an event on every listener, with hasPendingWrites true;
//  - the server's acknowledgement changes only metadata, so it raises an event ONLY on a
//    listener that asked for includeMetadataChanges;
//  - going offline/online flips fromCache, again a metadata-only change;
//  - waitForPendingWrites answers at once when nothing is waiting, else when the server has it.
function fakeSdk() {
  const store = new Map()       // 'templates/a' -> data
  const pending = new Set()     // paths whose write the server has not confirmed
  let pendingDeletes = 0
  let fromCache = false
  const listeners = new Set()
  const waiters = []
  const calls = { data: 0, snapshotsRaised: 0 }
  const clone = (v) => structuredClone(v)

  const docSnap = (path) => {
    const id = path.split('/').pop()
    const has = store.has(path)
    return {
      id, exists: () => has,
      data: () => { calls.data++; return clone(store.get(path)) },
      metadata: { hasPendingWrites: pending.has(path), fromCache },
    }
  }
  const build = (ref) => {
    if (ref.type === 'doc') return docSnap(ref.path)
    const prefix = `${ref.path}/`
    const docs = [...store.keys()].filter((p) => p.startsWith(prefix)).sort().map(docSnap)
    return { docs, metadata: { fromCache, hasPendingWrites: docs.some((d) => d.metadata.hasPendingWrites) } }
  }
  const dataSig = (ref) => JSON.stringify(ref.type === 'doc' ? store.get(ref.path) ?? null : [...store.keys()].filter((p) => p.startsWith(`${ref.path}/`)).sort().map((p) => [p, store.get(p)]))
  const metaSig = (ref) => {
    const s = build(ref)
    return JSON.stringify([fromCache, ref.type === 'doc' ? s.metadata.hasPendingWrites : s.metadata.hasPendingWrites])
  }
  const notify = () => {
    for (const l of [...listeners]) {
      const d = dataSig(l.ref), m = metaSig(l.ref)
      const dataChanged = d !== l.d, metaChanged = m !== l.m
      l.d = d; l.m = m
      if (dataChanged || (metaChanged && l.opts.includeMetadataChanges)) { calls.snapshotsRaised++; l.next(build(l.ref)) }
    }
  }
  const checkWaiters = () => { if (!pending.size && !pendingDeletes) waiters.splice(0).forEach((r) => r()) }

  const api = {
    collection: (_db, name) => ({ type: 'col', path: name }),
    doc: (_db, col, id) => ({ type: 'doc', path: `${col}/${id}` }),
    onSnapshot: (ref, opts, next, error) => {
      const l = { ref, opts, next, error, d: dataSig(ref), m: metaSig(ref) }
      listeners.add(l)
      calls.snapshotsRaised++
      next(build(ref))
      return () => listeners.delete(l)
    },
    waitForPendingWrites: () => (!pending.size && !pendingDeletes ? Promise.resolve() : new Promise((r) => waiters.push(r))),
  }
  return {
    api, calls, listeners,
    seed(path, data) { store.set(path, data) },
    write(path, data) { store.set(path, data); pending.add(path); notify() },
    remove(path) { store.delete(path); pendingDeletes++; notify() },
    ack() { pending.clear(); pendingDeletes = 0; notify(); checkWaiters() },
    setOffline(off) { fromCache = off; notify() },
    fail(ref) { [...listeners].filter((l) => l.ref.path === ref).forEach((l) => l.error(new Error('permission-denied'))) },
  }
}

// Timers that run only when the test says so, found by how long they were set for.
const manualTimers = () => {
  const list = []
  return {
    setTimer: (fn, ms) => { const t = { fn, ms, live: true }; list.push(t); return t },
    clearTimer: (t) => { if (t) t.live = false },
    fire: (ms = PENDING_WAIT_MS) => list.filter((t) => t.live && t.ms === ms).forEach((t) => { t.live = false; t.fn() }),
    armed: (ms = PENDING_WAIT_MS) => list.some((t) => t.live && t.ms === ms),
  }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

function seededSdk() {
  const sdk = fakeSdk()
  sdk.seed('templates/rent', { key: 'rent', name: 'Rent', amount: 900 })
  sdk.seed('instances/rent_2026-12', { id: 'own-field-called-id', year: 2026, month: 12, paid: false })
  sdk.seed('instances/water_2026-12', { year: 2026, month: 12, paid: false })
  sdk.seed('properties/p1', { name: 'Elm Street' })
  sdk.seed('settings/categories', { groups: [] })           // plan and prefs do not exist
  return sdk
}
const start = (sdk, extra = {}) => watchLedger({ db: {}, uid: 'u1', api: sdk.api, ...extra })

describe('what the export holds', () => {
  it('the documents as stored: a field called id stays a field, a missing settings document is left out', async () => {
    const sdk = seededSdk()
    const l = start(sdk)
    const { held, source } = await l.snapshot('u1')
    expect(held.instances.find((d) => d.id === 'rent_2026-12').data).toEqual({ id: 'own-field-called-id', year: 2026, month: 12, paid: false })
    expect(held.templates.map((d) => d.id)).toEqual(['rent'])
    expect(held.missions).toEqual([])
    expect(held.settings.map((d) => d.id)).toEqual(['categories'])   // plan and prefs are absent, not invented
    expect(source).toEqual({ templates: 'server', instances: 'server', properties: 'server', missions: 'server', settings: 'server' })
    l.stop()
  })

  it('listens with includeMetadataChanges on the four collections and the three settings documents, nothing else', () => {
    const sdk = seededSdk()
    const l = start(sdk)
    expect(sdk.listeners.size).toBe(LEDGER_COLLECTIONS.length + 3)
    expect([...sdk.listeners].every((x) => x.opts.includeMetadataChanges === true)).toBe(true)
    expect([...sdk.listeners].map((x) => x.ref.path).sort()).toEqual(
      ['instances', 'missions', 'properties', 'settings/categories', 'settings/plan', 'settings/prefs', 'templates'])
    l.stop()
  })

  it('copies nothing while listening: a document is read only when an export is made', async () => {
    const sdk = seededSdk()
    const l = start(sdk)
    sdk.write('instances/water_2026-12', { year: 2026, month: 12, paid: true })
    sdk.ack()
    sdk.setOffline(true)
    sdk.setOffline(false)
    expect(sdk.calls.data).toBe(0)
    const { held } = await l.snapshot('u1')
    const total = Object.values(held).reduce((s, list) => s + list.length, 0)
    expect(sdk.calls.data).toBe(total)
    l.stop()
  })

})

// A source whose listeners deliver only when told to.
function slowSdk() {
  const sdk = seededSdk()
  const held = []
  const api = { ...sdk.api, onSnapshot: (ref, o, next, error) => {
    const inner = { ref, o, next, error }
    held.push(inner)
    return () => {}
  } }
  return { sdk, api, held }
}

describe('preparing waits for the whole ledger, and refuses rather than use part of it', () => {
  // deliver one collection's real snapshot to the listener the watcher registered
  const deliver = (sdk, held, path) => {
    const h = held.find((x) => x.ref.path === path)
    let snap
    const off = sdk.api.onSnapshot(h.ref, h.o, (s2) => { snap = s2 }, () => {})
    off()
    h.next(snap)
  }
  it('waits for the missing collection, then answers; no timer is needed once all are in', async () => {
    const { sdk, api, held } = slowSdk()
    const timers = manualTimers()
    const l = watchLedger({ db: {}, uid: 'u1', api, ...timers })
    const p = l.snapshot('u1')
    let settled = false
    p.then(() => { settled = true }, () => { settled = true })
    for (const path of ['templates', 'instances', 'properties', 'settings/plan', 'settings/prefs', 'settings/categories']) deliver(sdk, held, path)
    await tick()
    expect(settled).toBe(false)               // missions has not arrived: still waiting, not a file from part of the ledger
    expect(timers.armed(LOAD_WAIT_MS)).toBe(true)
    deliver(sdk, held, 'missions')
    await tick()
    expect(timers.armed(LOAD_WAIT_MS)).toBe(false)   // the wait timer was cleared
    timers.fire(PENDING_WAIT_MS)
    const snap = await p
    expect(snap.held.missions).toEqual([])
    expect(snap.held.templates.map((d) => d.id)).toEqual(['rent'])
    l.stop()
  })
  it('gives up after the wait with a plain refusal', async () => {
    expect(LOAD_WAIT_MS).toBe(15000)
    const { api } = slowSdk()
    const timers = manualTimers()
    const l = watchLedger({ db: {}, uid: 'u1', api, ...timers })
    const p = l.snapshot('u1')
    await tick()
    timers.fire(LOAD_WAIT_MS)
    await expect(p).rejects.toThrow(/did not finish loading in time, so no file was made rather than one from part of it/)
    l.stop()
  })
  it('a listener that fails is a refusal, at once', async () => {
    const { api, held } = slowSdk()
    const l = watchLedger({ db: {}, uid: 'u1', api, ...manualTimers() })
    const p = l.snapshot('u1')
    await tick()
    held.find((h) => h.ref.path === 'templates').error(new Error('permission-denied'))
    await expect(p).rejects.toThrow(/could not read the ledger from this phone\. Leave More and open it again to try once more\./)
    l.stop()
  })
  it('stopping while waiting ends the wait', async () => {
    const { api } = slowSdk()
    const l = watchLedger({ db: {}, uid: 'u1', api, ...manualTimers() })
    const p = l.snapshot('u1')
    await tick()
    l.stop()
    await expect(p).rejects.toThrow(/export card was closed before the file was made/)
  })
})

describe('nothing listens unless the export card is on screen', () => {
  it('no listener exists before the watcher is started, seven while it runs, none after it is stopped', () => {
    const sdk = seededSdk()
    expect(sdk.listeners.size).toBe(0)
    const l = start(sdk)
    expect(sdk.listeners.size).toBe(7)
    l.stop()
    expect(sdk.listeners.size).toBe(0)
  })
  const src = dirname(fileURLToPath(import.meta.url))
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
  it('the app\'s data layer does not start it: only the card does, and it stops it when it goes', () => {
    const all = walk(join(src, '..')).filter((f) => /\.(jsx?|tsx?)$/.test(f) && !/\.test\./.test(f))
    const users = all.filter((f) => readFileSync(f, 'utf8').includes('watchLedger')).map((f) => f.slice(join(src, '..').length + 1)).sort()
    expect(users).toEqual(['components/ExportCard.jsx', 'lib/heldLedger.js'])
    // DataContext has metadata listeners of its own (whether its view is the server's), but never this watcher.
    expect(readFileSync(join(src, 'DataContext.jsx'), 'utf8')).not.toMatch(/heldLedger|watchLedger|exportSnapshot/)
    const card = readFileSync(join(src, '..', 'components', 'ExportCard.jsx'), 'utf8')
    expect(card).toMatch(/useEffect\(\(\) => \{[\s\S]*watchLedger\([\s\S]*return \(\) => \{ l\.stop\(\)/)
  })
})

describe('waiting to reach the server: the stale flag the screens\' listeners cannot see', () => {
  it('after the server confirms a write whose data did not change, a listener without metadata changes is NOT told (the SDK behaves so)', () => {
    const sdk = seededSdk()
    const seen = []
    sdk.api.onSnapshot(sdk.api.collection({}, 'instances'), {}, (s) => seen.push(s.docs.map((d) => d.metadata.hasPendingWrites)), () => {})
    sdk.write('instances/water_2026-12', { year: 2026, month: 12, paid: true })
    sdk.ack()
    expect(seen.at(-1)).toContain(true)   // the screens' kind of listener still says "pending"
  })

  it('the export\'s listeners hear the confirmation, so the flag clears and no warning is made', async () => {
    const sdk = seededSdk()
    const l = start(sdk)
    sdk.write('instances/water_2026-12', { year: 2026, month: 12, paid: true })
    sdk.ack()
    const snap = await l.snapshot('u1')
    expect(snap.pendingWrites).toBe(false)
    expect(snap.held.instances.every((d) => d.pending === false)).toBe(true)
    const b = buildExport({ ...snap, now: new Date(2026, 11, 4), build: 'x' })
    expect(describeExport(b).warnings).toEqual([])
    expect(b.unsynced).toBe(false)
    l.stop()
  })

  it('a write the server has not confirmed is flagged, counted and warned about, and clears once it is confirmed', async () => {
    const sdk = seededSdk()
    const timers = manualTimers()
    const l = start(sdk, timers)
    sdk.write('instances/water_2026-12', { year: 2026, month: 12, paid: true })
    const p = l.snapshot('u1')
    await tick()
    expect(timers.armed()).toBe(true)
    timers.fire()                       // the SDK did not answer within PENDING_WAIT_MS
    const snap = await p
    expect(snap.pendingWrites).toBe(true)
    expect(snap.held.instances.find((d) => d.id === 'water_2026-12').pending).toBe(true)
    const b = buildExport({ ...snap, now: new Date(2026, 11, 4), build: 'x' })
    expect(b.unsyncedDocuments).toBe(1)
    expect(describeExport(b).warnings[0]).toMatch(/^1 change has not reached the server yet/)
    sdk.ack()
    expect((await l.snapshot('u1')).pendingWrites).toBe(false)
    l.stop()
  })

  it('a deletion nobody can see is caught by the SDK\'s own answer', async () => {
    const sdk = seededSdk()
    const timers = manualTimers()
    const l = start(sdk, timers)
    sdk.remove('instances/water_2026-12')
    const p = l.snapshot('u1')
    await tick()
    timers.fire()
    const snap = await p
    expect(snap.pendingWrites).toBe(true)
    expect(snap.held.instances.some((d) => d.pending)).toBe(false)
    expect(buildExport({ ...snap, now: new Date(2026, 11, 4), build: 'x' }).unsynced).toBe(true)
    l.stop()
  })

  it('SDK answers at once when nothing waits (no timer needed, works offline)', async () => {
    const sdk = seededSdk()
    const l = start(sdk, manualTimers())
    sdk.setOffline(true)
    expect((await l.snapshot('u1')).pendingWrites).toBe(false)
    l.stop()
  })

  it('the wait is 2.5 seconds, the timer is cleared afterwards, and a SDK that throws means "could not ask"', async () => {
    expect(PENDING_WAIT_MS).toBe(2500)
    const sdk = seededSdk()
    const used = []
    const timers = { setTimer: (f, ms) => { used.push(ms); return 7 }, clearTimer: (id) => used.push(`cleared ${id}`) }
    const l = start(sdk, timers)
    await l.snapshot('u1')
    expect(used).toEqual([2500, 'cleared 7'])
    l.stop()
    const sdk2 = seededSdk()
    const broken = { ...sdk2.api, waitForPendingWrites: () => Promise.reject(new Error('user changed')) }
    const l2 = watchLedger({ db: {}, uid: 'u1', api: broken })
    expect((await l2.snapshot('u1')).pendingWrites).toBeNull()
    l2.stop()
  })
})

describe('server-confirmed or the phone\'s own copy', () => {
  it('offline, the collections say cache; back online, server', async () => {
    const sdk = seededSdk()
    const l = start(sdk)
    sdk.setOffline(true)
    const off = await l.snapshot('u1')
    expect(Object.values(off.source)).toEqual(['cache', 'cache', 'cache', 'cache', 'cache'])
    const b = buildExport({ ...off, now: new Date(2026, 11, 4), build: 'x' })
    expect(b.inStepWithServer).toBe(false)
    expect(describeExport(b).warnings[0]).toMatch(/phone's own copy/)
    sdk.setOffline(false)
    expect(Object.values((await l.snapshot('u1')).source)).toEqual(['server', 'server', 'server', 'server', 'server'])
    l.stop()
  })

  it('an empty cache with no signal is refused', async () => {
    const sdk = fakeSdk()
    sdk.setOffline(true)
    const l = start(sdk)
    const snap = await l.snapshot('u1')
    expect(() => buildExport({ ...snap, now: new Date(2026, 11, 4), build: 'x' })).toThrow(/no stored copy of your data/)
    l.stop()
  })
})

describe('one account\'s data never reaches another\'s export', () => {
  it('stop() drops everything and unsubscribes; a snapshot asked of a stopped watcher fails', async () => {
    const sdk = seededSdk()
    const l = start(sdk)
    await l.snapshot('u1')
    l.stop()
    expect(sdk.listeners.size).toBe(0)
    await expect(l.snapshot('u1')).rejects.toThrow(/export card was closed/)
  })

  it('a watcher made for one account refuses to answer for another', async () => {
    const l = start(seededSdk())
    await expect(l.snapshot('someone-else')).rejects.toThrow(/account changed/)
    l.stop()
  })

  it('a snapshot in flight when the account changes is not returned', async () => {
    const sdk = seededSdk()
    const timers = manualTimers()
    const l = start(sdk, timers)
    sdk.write('instances/water_2026-12', { year: 2026, month: 12, paid: true })
    const p = l.snapshot('u1')
    await tick()
    l.stop()
    timers.fire()
    await expect(p).rejects.toThrow(/export card was closed/)
  })

  it('snapshots arriving after stop() are not kept', async () => {
    const sdk = seededSdk()
    const l = start(sdk)
    const live = [...sdk.listeners]
    l.stop()
    live.forEach((x) => x.next({ docs: [], metadata: { fromCache: false }, exists: () => false }))
    await expect(l.snapshot('u1')).rejects.toThrow()
  })
})
