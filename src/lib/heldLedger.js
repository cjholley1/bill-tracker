// What "Export everything" is made from: the app's own live view of the ledger,
// kept apart from the lists the screens use.
//
// It runs its own listeners (same queries, so the SDK shares the one server watch;
// no extra reads) with includeMetadataChanges, because that is the only way to hear
// the two facts the export must state truthfully:
//   - a document stops being "waiting to reach the server" when the server confirms
//     it. A listener without metadata changes is NOT called again for that (the SDK
//     skips events whose data did not change), so the screens' listeners keep the
//     flag stale until something else changes;
//   - a collection stops being "from the phone's cache" when the server confirms it.
// The callbacks only remember the latest snapshot object: no state, no render, no
// copying. The documents are read (data()) once, when an export is made. Nothing
// here changes when or how often the listeners the screens use fire.
//
// The watcher exists only while the export card is on screen (More open): the card
// starts it when it appears and stops it when it goes, which drops everything it held.
// Nothing listens anywhere else, and nothing of one account can be in another account's
// export.
import { EXPORT_SETTINGS } from './exportFile.js'

export const LEDGER_COLLECTIONS = ['templates', 'instances', 'properties', 'missions']
// How long to wait for the SDK to say "every write has reached the server" before
// taking it as "some write is still waiting". With nothing waiting it answers at
// once, even offline; with something waiting it answers only when the server has it.
export const PENDING_WAIT_MS = 2500
// How long to wait for the first delivery of every collection before refusing, rather
// than make a file from part of the ledger.
export const LOAD_WAIT_MS = 15000
const RETRY = ' Leave More and open it again to try once more.'
const CLOSED = 'The export card was closed before the file was made (More was left, or the signed-in account changed).'

// api: { collection, doc, onSnapshot, waitForPendingWrites } from firebase/firestore.
export function watchLedger({ db, uid, api, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const { collection, doc, onSnapshot, waitForPendingWrites } = api
  const latest = new Map()   // 'templates' or 'settings/plan' -> latest snapshot, or FAILED
  const FAILED = Symbol('listener failed')
  const waiters = new Set()
  const poke = () => { for (const w of [...waiters]) w() }
  let stopped = false

  const opts = { includeMetadataChanges: true }
  const unsubs = [
    ...LEDGER_COLLECTIONS.map((name) => listen(collection(db, name), name)),
    ...EXPORT_SETTINGS.map((id) => listen(doc(db, 'settings', id), `settings/${id}`)),
  ]
  function listen(ref, key) {
    return onSnapshot(ref, opts,
      (snap) => { if (!stopped) { latest.set(key, snap); poke() } },
      () => { if (!stopped) { latest.set(key, FAILED); poke() } })
  }

  // true = some write has not reached the server; false = none; null = could not ask
  async function anyWriteWaiting() {
    let timer
    try {
      return await Promise.race([
        Promise.resolve(waitForPendingWrites(db)).then(() => false),
        new Promise((resolve) => { timer = setTimer(() => resolve(true), PENDING_WAIT_MS) }),
      ])
    } catch { return null } finally { clearTimer(timer) }
  }

  const KEYS = [...LEDGER_COLLECTIONS, ...EXPORT_SETTINGS.map((id) => `settings/${id}`)]
  const missing = () => KEYS.filter((k) => !latest.has(k))
  const failed = () => KEYS.some((k) => latest.get(k) === FAILED)
  // Resolves when every collection and settings document has delivered at least once.
  // Rejects at once if a listener failed, and after LOAD_WAIT_MS if one never arrives.
  async function loaded() {
    if (failed()) throw new Error('The app could not read the ledger from this phone.' + RETRY)
    if (!missing().length) return
    let timer, check
    try {
      await new Promise((resolve, reject) => {
        check = () => {
          if (stopped) reject(new Error(CLOSED))
          else if (failed()) reject(new Error('The app could not read the ledger from this phone.' + RETRY))
          else if (!missing().length) resolve()
        }
        waiters.add(check)
        timer = setTimer(() => reject(new Error(
          'The ledger did not finish loading in time, so no file was made rather than one from part of it. Check the signal, then leave More and open it again to try once more.')), LOAD_WAIT_MS)
      })
    } finally { clearTimer(timer); waiters.delete(check) }
  }

  const need = (key, label) => {
    const s = latest.get(key)
    if (s === FAILED) throw new Error(`The app could not read ${label}.` + RETRY)
    if (!s) throw new Error(`The app has not finished loading ${label}.`)
    return s
  }

  /**
   * The documents as they are right now, as { pendingWrites, held, source }.
   * expectUid: the account that is signed in now; a watcher made for another one refuses.
   */
  async function snapshot(expectUid) {
    if (stopped) throw new Error(CLOSED)
    if (expectUid !== undefined && expectUid !== uid) throw new Error('The signed-in account changed.')
    await loaded()
    const pendingWrites = await anyWriteWaiting()
    // Read after the wait, so it is as current as it can be.
    if (stopped) throw new Error(CLOSED)
    const held = {}, source = {}
    for (const name of LEDGER_COLLECTIONS) {
      const s = need(name, name)
      held[name] = s.docs.map((d) => ({ id: d.id, data: d.data(), pending: !!d.metadata?.hasPendingWrites }))
      source[name] = s.metadata?.fromCache ? 'cache' : 'server'
    }
    held.settings = []
    source.settings = 'server'
    for (const id of EXPORT_SETTINGS) {
      const s = need(`settings/${id}`, `the ${id} setting`)
      // a settings document that does not exist is not in the list: it is not invented
      if (s.exists()) held.settings.push({ id, data: s.data(), pending: !!s.metadata?.hasPendingWrites })
      if (s.metadata?.fromCache) source.settings = 'cache'
    }
    return { pendingWrites, held, source }
  }

  function stop() {
    stopped = true
    poke()
    unsubs.forEach((u) => { try { u() } catch { /* already gone */ } })
    latest.clear()
  }

  return { snapshot, stop }
}
