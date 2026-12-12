import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { onAuthStateChanged, signOut as fbSignOut } from 'firebase/auth'
import { collection, doc, onSnapshot, writeBatch, deleteField, getDocs, query, where, disableNetwork, enableNetwork, runTransaction } from 'firebase/firestore'
import { auth, db } from '../firebase'
import { todayParts, addMonths, MONTHS_FULL } from './dates'
import { occurrencesIn, withReadDays, advanceNextDue, instanceId, adhocInstanceId, newAdhocStamp, isIntervalFreq } from './frequency'
import { accountKindOf, midx } from './projections'
import { addOneOffWith } from './oneOff'
import { contributionKeys as contributionKeysOf, savingsCarry } from './savings'
import { configureCategories } from './status'
import { withCards } from './paidWith'
import { withSchedule } from './offSchedule'
import { needsAmountList, gapMonths, serverMonthUnopened } from './calc'
import { writeSlots, refusedByServer } from './offerWrite'
import { limitHit, limitNotSaved, limitResetText } from './usageLimit'
import { runWithin, TX_LIMIT_MS, TOO_SLOW } from './txLimit'
import { addPass, withPass } from './writePass'
import { saveBalancesWith } from './balances'
import { signed, newTemplateDoc, billKeyOf, templateChanges, dormantRemovable, autopayDue, oneOffRow, planInstanceEdit, withoutId, missionSettlement, missionEditUndo } from './writeGuards'
import { payAheadPlan } from './payAhead'
import { newRow, planMonthWrites, fillPartialRows, overlayRows, plannedIds, fillKey, opsToSend, rowIdFields, isPartialRow, viewConfirmed, VIEW_FOR } from './materialize'
import { planBillRows, billChangeRemovesRows, rowsFromRecord, pendingBillRows } from './billRows'
import { planNewProperty, undoOfAddBlocked } from './properties'
import { stillFree, pastSaidMonths, asAsked, monthLabel, removeText, removeUndoText, undoSaveText, unsureCause, unsureTail, SLOW_WORDS, LIMIT_WORDS, TX_LIMIT_S } from './pastMonths'
import { notePastWrote, notePastLate } from './pastAsked'
import { fmtExact } from './money'
import { RECONNECT, probeGap, shouldKick, kickDueAt, serverOrigin, probeServer, restartSafely } from './reconnect'

const Ctx = createContext(null)
export const useData = () => useContext(Ctx)

export const DEFAULT_ENVELOPES = [
  { id: 'groceries', name: 'Groceries', pct: 30 },
  { id: 'gasoline', name: 'Gasoline', pct: 10 },
  { id: 'eating-out', name: 'Eating Out', pct: 10 },
  { id: 'entertainment', name: 'Entertainment', pct: 8 },
  { id: 'household', name: 'Household', pct: 7 },
  { id: 'personal', name: 'Personal Care', pct: 5 },
  { id: 'buffer', name: 'Buffer / Misc', pct: 10 },
]

// Firestore caps a batch at 500 writes. Each op is `(batch) => void`. The
// batches are built at once; nothing here waits for the server.
// Every batch also carries the write pass (lib/writePass): the database takes
// no save without it, so every write this app makes goes through here or
// through runTx below.
const BATCH_LIMIT = 400
export function buildBatches(ops) {
  const out = []
  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db)
    for (const op of ops.slice(i, i + BATCH_LIMIT)) op(batch)
    out.push(addPass(db, batch))
  }
  return out
}

export { signed }

// What to write to put fields back as they were. A field the document never
// had is removed again rather than stored as null.
const restoreOf = (obj, keys) =>
  Object.fromEntries(keys.map((k) => [k, obj[k] === undefined ? deleteField() : obj[k]]))

// Two stored values alike, whatever order their fields were written in.
const sorted = (v) => (Array.isArray(v) ? v.map(sorted)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v)
const sameValue = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))

// What was on screen but not yet stored when a change was made (`before`,
// read against `on`, the plan the change was made on) laid over what an Undo
// will write back: in a list of records, each field that differs, by id; any
// other value whole. Returns the new target and whether anything was laid.
const carry = (goal, on, before) => {
  const out = { ...goal }
  let laid = false
  for (const k of Object.keys(before || {})) {
    const b = before[k], w = on[k]
    if (sameValue(w, b)) continue
    if (Array.isArray(b) && Array.isArray(w) && Array.isArray(out[k])) {
      out[k] = out[k].map((g) => {
        const nb = b.find((x) => x?.id === g?.id), nw = w.find((x) => x?.id === g?.id)
        const diff = nb && nw ? Object.keys(nb).filter((p) => !sameValue(nw[p], nb[p])) : []
        if (!diff.length) return g
        laid = true
        return { ...g, ...Object.fromEntries(diff.map((p) => [p, nb[p]])) }
      })
    } else { out[k] = b; laid = true }
  }
  return [out, laid]
}

const sameMonth = (a, b) => !!a && !!b && a.year === b.year && a.month === b.month

// The one way a change that did not land is said: what it was, and whether the
// server refused it (the SDK then takes it back off the screen) or it went wrong
// on this phone before it was sent (nothing was changed).
// A bill's record of an edit made from an unconfirmed view (rowsFrom), as one key.
const recordKey = (t) => `${t.id}:${JSON.stringify(t.rowsFrom)}`

const notSaved = (what, byServer) => (byServer
  ? `Not saved: ${what}. The server refused it, so it is back as it was.`
  : `Not saved: ${what}. It went wrong on this phone before it was sent, so nothing was changed.`)

const undoLabel = (label) => `Undo of "${label}"`

// Past months asked for from a view the server has not confirmed (see
// addPastMonths in the provider; the sheet does not offer Save then).
// What a Past months save that did not write everything says, when the sheet
// may be gone by the time it answers (the sheet says the same in its own words).
const pastOffline = (name) => `Not saved: past months of ${name}. There is no connection to the server, and a past month is written only while the server can check that no other phone filled it in first, so it is not kept to send later. Nothing was changed; try again with signal.`
const pastLeft = (name, n, left, same = []) => `Past months of ${name}: ${n ? `${n} added` : same.length ? 'saved as asked' : 'nothing added'}.`
  + (same.length ? ` ${pastSaidMonths(same)} ${same.length === 1 ? 'holds' : 'hold'} exactly what you asked for, with no Undo, as this phone cannot tell it wrote ${same.length === 1 ? 'it' : 'them'}: until the app is closed, Past months of the bill has Remove beside ${same.length === 1 ? 'it' : 'each'}.` : '')
  + (left.length ? ` Left as ${left.length === 1 ? 'it was' : 'they were'}: ${pastSaidMonths(left)}, filled in on another phone first.` : '')
// A Save sent to the server whose answer never came back: it may or may not have been applied.
// `why`: what ended the wait (lib/pastMonths unsureCause); `at`: when, for the usage limit's reset.
const pastUnsure = (name, why = 'lost', at = Date.now()) => {
  const cause = unsureCause(why, 'Save')
  return `Past months of ${name}: not sure they were saved. ${cause[0].toUpperCase()}${cause.slice(1)}, so this phone cannot tell whether the server took it. Open Past months of the bill once you have signal: its months show what is there, with Remove beside an entry just as you asked for it until the app is closed.${unsureTail({ why, at })}`
}
// A Save the app stopped waiting for before it had sent the months (lib/txLimit).
const pastSlow = (name) => `Not saved: past months of ${name}. ${SLOW_WORDS} The months had not been sent yet, so nothing was changed. Try again from Past months of the bill.`
// A Save the database's usage limit turned down before it had sent the months.
const pastLimit = (name, at) => `Not saved: past months of ${name}. ${LIMIT_WORDS[0].toUpperCase()}${LIMIT_WORDS.slice(1)}, so nothing was changed. ${limitResetText(at)} Try again from Past months of the bill after that.`
// What a Save ended in that wrote nothing (or may have), in a notice.
const pastEndText = (name, end) => (end.status === 'unsure' ? pastUnsure(name, end.why, end.at)
  : end.status === 'slow' ? pastSlow(name)
  : end.status === 'limit' ? pastLimit(name, end.at)
  : end.status === 'offline' ? pastOffline(name)
  : notSaved(`past months of ${name}`, end.status === 'refused'))
// A Save the app stopped waiting for that the server applied after all (lib/txLimit late).
const pastLate = (name, written) => {
  const one = written.length === 1
  return `Past months of ${name}: the Save that had no answer within ${TX_LIMIT_S} seconds went through after all: ${pastSaidMonths(written)} added. `
    + `There is no Undo for ${one ? 'it' : 'them'}; until the app is closed, Past months of the bill has Remove beside ${one ? 'it' : 'each'}.`
}
// Said to an account other than the one a Past months change was made in, when it ends after the
// sign-in on this phone changed: no bill, month or figure of the other account is named.
export const OTHER_ACCOUNT = 'A change made in Past months before the sign-in on this phone changed ended after the change. To see what is stored, sign in to the account it was made in and open Past months of the bill.'

// Firestore's codes for a server it could not reach in time.
const NO_SERVER = new Set(['unavailable', 'deadline-exceeded'])

// How one of the four Past months transactions ended when it did not answer with its result
// (lib/pastMonths says each in words). `sent`: a try of it staged its writes, so they may have been
// applied, and only an answer could say whether: with none (the connection lost, the time limit,
// or the usage limit on a later try) it is not sure. Otherwise nothing was written:
//   slow     the app stopped waiting (lib/txLimit) before anything was sent
//   limit    the database's usage limit was reached (lib/usageLimit), also when the time limit
//            ended a wait in which a try was turned down for it (`limit` on the TOO_SLOW error)
//   offline  the server could not be reached
//   refused / failed   the server turned it down / it went wrong on this phone
const txEnd = (e, sent) => {
  const slow = e?.code === TOO_SLOW, limit = limitHit(e) || (slow && e.limit === true)
  if (sent && (slow || limit || NO_SERVER.has(e?.code))) return { status: 'unsure', why: limit ? 'limit' : slow ? 'slow' : 'lost', at: Date.now() }
  if (limit) return { status: 'limit', at: Date.now() }
  if (slow) return { status: 'slow' }
  if (NO_SERVER.has(e?.code)) return { status: 'offline' }
  return { status: refusedByServer(e) ? 'refused' : 'failed' }
}

const pastHeld = (name) => `Not saved: past months of ${name}. They wait for the saved copy of your entries online, so a month another phone filled in is never written over, and this phone does not have it yet. Nothing was changed; try again with signal.`

// Paying ahead a bill whose ticks move its next due date, asked from a view the
// server has not confirmed (see payAhead in the provider).
const dateHeld = (name) => `Not saved: paying ${name} ahead. It moves the bill's next due date, which waits for the saved copy of your bills online, and this phone does not have it yet. Nothing was changed; try again with signal.`

// Listeners whose metadata is watched: whether each answer is confirmed by the
// server (fromCache false) and whether this device still holds unsent changes.
const WATCHED = [
  ['templates', () => collection(db, 'templates')],
  ['instances', () => collection(db, 'instances')],
  ['properties', () => collection(db, 'properties')],
  ['missions', () => collection(db, 'missions')],
  ['plan', () => doc(db, 'settings', 'plan')],
  ['prefs', () => doc(db, 'settings', 'prefs')],
  ['categories', () => doc(db, 'settings', 'categories')],
]

export function DataProvider({ children }) {
  const [user, setUser] = useState(undefined) // undefined = still resolving
  const [templates, setTemplates] = useState(null)
  const [stored, setInstances] = useState(null) // the documents exactly as stored: every write starts from these
  const [properties, setProperties] = useState(null)
  const [missions, setMissions] = useState(null)
  const [plan, setPlan] = useState(null)
  // The plan as this phone last read it or made it: the listener's copy, moved
  // on at once by every plan change sent from here, so a second tap made before
  // the listener has caught up is judged against what the first one made.
  // `absent`: the server has said there is no plan document (the screens then
  // show the default envelopes); an Undo of the first plan change removes it again.
  const planNow = useRef({ data: { envelopes: DEFAULT_ENVELOPES }, absent: false })
  const [prefs, setPrefs] = useState(null)
  const [categoryConfig, setCategoryConfig] = useState(undefined) // undefined = not loaded yet
  const [error, setError] = useState(null)
  const [undoAction, setUndoAction] = useState(null)
  // The Undo on offer, as last drawn.
  const undoNow = useRef(null)
  undoNow.current = undoAction
  // Per watched listener: { fromCache, pending } from its latest snapshot.
  const [meta, setMeta] = useState({})
  // Commits handed to the SDK this session that the server has not answered.
  const [inFlight, setInFlight] = useState(0)
  // A change that was not saved, said on screen (components/WriteNotice) until
  // dismissed: one notice, the latest. retireAction retires one action's Undo
  // only; offerMade offers the Undo of a change handed over as a promise (all
  // in lib/offerWrite.js, tested there).
  const [notice, setNotice] = useState(null)
  const { retireUndo: retireAction, dismissNotice, offer: offerMade, notify } = useMemo(() => writeSlots(setUndoAction, setNotice), [])
  const tokenSeq = useRef(0)
  // The month on screen; opening it is planned from it (see planMonthWrites).
  const [viewed, setViewed] = useState(null)
  // Getting a waiting view confirmed again (lib/reconnect): whether this session's
  // view has been the server's once, when the network was last restarted, the
  // restart under way (a promise, null when none), and how many transactions are
  // under way (never cut off by a restart).
  const confirmedOnce = useRef(false)
  const lastKick = useRef(0)
  const restarting = useRef(null)
  const txLive = useRef(0)

  // Whose data the lists hold. A new sign-in (or a sign-out) starts from
  // nothing in the same update that changes the user, so no render ever pairs
  // the new session with the last one's rows or with its confirmation: nothing
  // is planned or written until this session's own listeners answer.
  const sessionUid = useRef(undefined)
  // Counts sessions, so a sign-out and the same account signing back in are two.
  const session = useRef(0)
  // Past months changes that ended while no one was signed in: [{ uid, text }], said at the next
  // sign-in (sayAs).
  const carried = useRef([])
  // A sign-in made on this page (after a sign-out) shows nothing the SDK's cache
  // answers before the server does: that cache belongs to the device, not to the
  // account, and still holds whatever the last account could read. Signing in
  // needs the network, so waiting for the server's first answer costs nothing. An
  // account already signed in when the app opens reads its cache as always, so
  // the app still opens with no signal.
  const serverFirst = useRef(false)
  useEffect(() => {
    if (!auth) { setUser(null); return }
    return onAuthStateChanged(auth, (u) => {
      const uid = u?.uid ?? null
      if (uid !== sessionUid.current) {
        serverFirst.current = sessionUid.current === null
        sessionUid.current = uid
        session.current++
        setTemplates(null); setInstances(null); setProperties(null); setMissions(null)
        setPlan(null); setPrefs(null); setCategoryConfig(undefined)
        setMeta({}); setUndoAction(null); setInFlight(0); setNotice(null)
        // What a Past months change of an earlier session came to, held while no one was signed in.
        if (uid && carried.current.length) {
          const texts = [...new Set(carried.current.map((c) => (c.uid === uid ? c.text : OTHER_ACCOUNT)))]
          carried.current = []
          setNotice({ text: texts.join(' '), at: Date.now() })
        }
        confirmedOnce.current = false
        sentOps.current.clear(); refusedOps.current.clear(); refusedMarks.current.clear()
        refusedSettles.current.clear(); tickLog.current.clear()
        backfilledFor.current = null
        billJobs.current.clear(); judgedSent.current.clear(); judgedRefused.current.clear()
      }
      setUser(u || null)
    }, (e) => setError(e))
  }, [])

  useEffect(() => {
    if (!user || !db) return
    setError(null)
    // An answer for a session that has ended is dropped, and so is a cached
    // answer before the server's first one when this session must wait for it.
    const mine = session.current
    const uid = sessionUid.current
    const current = (fn) => (snap) => { if (session.current === mine) fn(snap) }
    // A data listener is not told when the server's answer only confirms what the
    // cache said, so a held cached answer is let through by the metadata listener
    // on the same query (see below) once that one hears from the server.
    const waitForServer = serverFirst.current
    const answered = new Set()
    const held = new Map()
    const release = (label) => {
      if (answered.has(label)) return
      answered.add(label)
      const h = held.get(label)
      held.delete(label)
      if (h) h()
    }
    const live = (label, fn) => current((snap) => {
      if (waitForServer && !answered.has(label)) {
        if (snap.metadata?.fromCache) { held.set(label, () => fn(snap)); return }
        answered.add(label)
        held.delete(label)
      }
      fn(snap)
    })
    // Every listener gets an error handler. Without one a permission error (e.g.
    // an account missing from the Firestore rules allowlist) left the app stuck
    // on the splash screen forever with no explanation.
    const onErr = (label) => (e) => {
      console.error(`${label} listener failed`, e)
      setError({ label, code: e?.code, message: e?.message })
    }
    const subs = [
      onSnapshot(collection(db, 'templates'), live('templates', (snap) => {
        setTemplates(snap.docs.map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)))
      }), onErr('templates')),
      onSnapshot(collection(db, 'instances'), live('instances', (snap) => {
        setInstances(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      }), onErr('instances')),
      onSnapshot(collection(db, 'properties'), live('properties', (snap) => {
        setProperties(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      }), onErr('properties')),
      onSnapshot(collection(db, 'missions'), live('missions', (snap) => {
        setMissions(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      }), onErr('missions')),
      onSnapshot(doc(db, 'settings', 'plan'), live('plan', (snap) => {
        planNow.current = { data: snap.exists() ? snap.data() : { envelopes: DEFAULT_ENVELOPES }, absent: !snap.exists() && !snap.metadata?.fromCache }
        setPlan(planNow.current.data)
      }), onErr('plan')),
      onSnapshot(doc(db, 'settings', 'prefs'), live('prefs', (snap) => {
        setPrefs(snap.exists() ? snap.data() : { autoMarkAutopay: true })
      }), onErr('prefs')),
      // The household's own groups (names, icons, which are rentals). Private
      // data, so it is stored here and never written into the code.
      onSnapshot(doc(db, 'settings', 'categories'), live('categories', (snap) => {
        setCategoryConfig(snap.exists() ? snap.data() : null)
      }), onErr('categories')),
    ]
    // A second listener on each, for its metadata only. The SDK serves both
    // from one subscription, so nothing more goes over the network. The data
    // listeners above stay as they were (they are not told about metadata), so
    // the screens re-render no more often than before.
    setMeta({})
    for (const [label, ref] of WATCHED) {
      subs.push(onSnapshot(ref(), { includeMetadataChanges: true }, current((snap) => {
        const next = { fromCache: !!snap.metadata?.fromCache, pending: !!snap.metadata?.hasPendingWrites }
        if (!next.fromCache) release(label)
        setMeta((cur) => (cur[label]?.fromCache === next.fromCache && cur[label]?.pending === next.pending
          ? cur : { ...cur, [label]: next }))
      }), () => { /* the data listener on the same query reports the failure */ }))
    }
    return () => subs.forEach((u) => u())
  }, [user])

  // Whether rows and bills on screen are confirmed by the server. Until they
  // are, nothing that judges "is this row there / untouched" is written.
  // (isConfirmed: not from the cache, and no change of ours still unacknowledged;
  // seen on the emulator: after reconnecting a row read as our bare change for
  // ~200 ms while the query already said it was current.)
  const synced = viewConfirmed(meta, VIEW_FOR.rows)
  const missionsSynced = viewConfirmed(meta, VIEW_FOR.missions)
  const propertiesSynced = viewConfirmed(meta, VIEW_FOR.newProperty)
  const autoMarkSynced = viewConfirmed(meta, VIEW_FOR.autoMark)
  // Changes this device holds that the server has not acknowledged: commits of
  // this session, and anything the SDK replays from an earlier one.
  const unsent = inFlight > 0 || Object.values(meta).some((x) => x.pending)

  // Every transaction goes through here: it starts only once a restart under way
  // has ended, and while the app waits for it no restart is made (restartNetwork).
  // The app waits at most TX_LIMIT_MS, the wait for a restart included (lib/txLimit):
  // then the call fails with TOO_SLOW, and the transaction, if it goes on in the SDK,
  // can no longer stage a write; `late(value, error)` hears how it ends, if it does.
  // Once the app has stopped waiting, it no longer holds restarts back: a restart
  // only switches the SDK's listen and write streams off and on, and a transaction's
  // reads and commit are single requests that do not go through them (Firestore web
  // SDK 4.8.0, Datastore invokeRPC), so a restart neither cuts one off nor sends it twice.
  const runTx = useCallback(async (fn, late) => {
    txLive.current++
    try {
      return await runWithin(TX_LIMIT_MS, async ({ guard, stop }) => {
        while (restarting.current) await restarting.current
        stop()
        // The pass (lib/writePass) goes in after the update function's own writes, through the
        // same guard: a try that comes to it after the app stopped waiting stages nothing.
        return runTransaction(db, async (tx) => {
          const sealed = withPass(db, guard(tx))
          const out = await fn(sealed)
          sealed.seal()
          return out
        })
      }, late)
    } finally {
      txLive.current--
    }
  }, [])

  // Saying what a Past months change came to once the session that made it has ended (a
  // sign-out, or another account): to the same account signed in again, in full; to another
  // account, only that something ended (OTHER_ACCOUNT); with no one signed in, held for the next
  // sign-in (carried). `uid`: the account that made it.
  const sayAs = useCallback((uid, text) => {
    if (!text) return
    const now = sessionUid.current
    if (now === uid) notify(text)
    else if (now) notify(OTHER_ACCOUNT)
    else carried.current.push({ uid, text })
  }, [notify])

  // Bills with a Past months Save, and entries with a Remove, on their way to the server
  // ('save:<bill key>', 'remove:<entry id>'): the sheet keeps that Save or Remove off until the
  // answer is in, whichever opening of it asked (pastSaving, pastRemoving).
  const [pastGoing, setPastGoing] = useState(() => new Set())
  const markGoing = useCallback((k, on) => setPastGoing((s) => {
    if (s.has(k) === on) return s
    const n = new Set(s)
    if (on) n.add(k); else n.delete(k)
    return n
  }), [])
  const pastSaving = useCallback((key) => pastGoing.has(`save:${key}`), [pastGoing])
  const pastRemoving = useCallback((id) => pastGoing.has(`remove:${id}`), [pastGoing])

  // Restarts the SDK's network: its streams are closed and opened again, so a
  // connection that went bad is dropped. Nothing is written; every change the SDK
  // still holds unacknowledged stays queued on this device and is sent again on the
  // new connection, as after any reconnect. Never while another restart is under
  // way (the one caller, the loop below, never asks while a transaction is); the
  // network always ends switched on (restartSafely). Resolves true when it restarted.
  const restartNetwork = useCallback(() => {
    if (!db || restarting.current) return Promise.resolve(false)
    lastKick.current = Date.now()
    const run = restartSafely({
      disable: () => disableNetwork(db),
      enable: () => enableNetwork(db),
      wait: (ms) => new Promise((done) => setTimeout(done, ms)),
      report: (what, e) => console.error(`restarting the connection: ${what} failed`, e),
    }).finally(() => { if (restarting.current === run) restarting.current = null })
    restarting.current = run
    return run
  }, [])

  useEffect(() => { if (synced) confirmedOnce.current = true }, [synced])

  // While the rows and bills wait for the server, once this session's view has been
  // the server's, in a browser only (the tests of this file run without a window):
  // the way to the server is tried at the gaps probeGap gives, never while the app
  // is out of sight, and the network is restarted when shouldKick says.
  useEffect(() => {
    if (!user || !db || synced || !confirmedOnce.current) return
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    const mine = session.current
    const since = Date.now()
    const origin = serverOrigin(db)
    // wasReachable: the last try's answer (false also when the app was just shown
    // again); owedAt: when the way was seen back after it was not, null when no
    // restart is owed; nextTry: when the next try is due.
    let wasReachable, owedAt = null, nextTry = since + RECONNECT.FIRST_MS, timer = null, running = false, gone = false
    const visible = () => document.visibilityState !== 'hidden'
    const check = async () => {
      if (gone || running) return
      running = true
      try {
        if (!visible()) return
        if (Date.now() >= nextTry) {
          const reachable = await probeServer(origin)
          if (gone || session.current !== mine) return
          if (reachable === false) owedAt = null
          else if (reachable === true && wasReachable === false && owedAt == null) owedAt = Date.now()
          if (reachable !== null) wasReachable = reachable
          nextTry = Date.now() + probeGap(Date.now() - since)
        }
        if (shouldKick({ now: Date.now(), since, owedAt, lastKick: lastKick.current, visible: visible(), busy: txLive.current > 0 })) {
          if (await restartNetwork()) owedAt = null
        }
      } finally {
        running = false
        // Out of sight: nothing until it is shown again (onShown). A restart owed
        // is looked at again when due (at least a second apart, with no try).
        if (!gone && visible()) {
          const now = Date.now()
          let at = nextTry
          if (owedAt != null) at = Math.min(at, Math.max(kickDueAt({ since, owedAt, lastKick: lastKick.current }), now + 1000))
          clearTimeout(timer)
          timer = setTimeout(check, Math.max(at - now, 0))
        }
      }
    }
    // The browser saying it is online again restarts the SDK's network by itself:
    // counted as a restart, then tried at once.
    const onOnline = () => { lastKick.current = Date.now(); nextTry = 0; clearTimeout(timer); check() }
    // Shown again after being out of sight: the network may have changed meanwhile.
    // (Put out of sight, the check below returns at once and nothing is scheduled.)
    const onShown = () => { wasReachable = false; nextTry = 0; clearTimeout(timer); check() }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onShown)
    if (visible()) timer = setTimeout(check, RECONNECT.FIRST_MS)
    return () => {
      gone = true
      clearTimeout(timer)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onShown)
    }
  }, [user, synced, restartNetwork])

  // Applied during render, before any view reads the lists. The signature
  // changes only when the stored groups do; App re-mounts its views on it.
  const categoriesLoaded = !!properties && categoryConfig !== undefined
  const categorySignature = useMemo(
    () => (categoriesLoaded ? configureCategories({ properties, config: categoryConfig }) : ''),
    [categoriesLoaded, properties, categoryConfig])

  // The stored rows as they read. A row that only has day 1 because the engine
  // used to file day-less bills there reads as undated; the document is untouched.
  // A row of a bill paid with a card carries onCard (lib/paidWith.js), which is
  // never stored: every write starts from `stored`. Everything that works out
  // figures from history reads these.
  // A row off its bill's schedule that nobody recorded anything on (lib/offSchedule)
  // is set aside: nothing is owed on it, so no list that counts reads it.
  const readStored = useMemo(
    () => (stored && templates ? withCards(withReadDays(stored, templates), templates) : stored), [stored, templates])
  const baseInstances = useMemo(
    () => (readStored && templates ? withSchedule(readStored, templates).rows : readStored), [readStored, templates])

  const ready = !!(user && templates && stored && properties && missions && plan && prefs && categoriesLoaded)

  const byId = useMemo(() => {
    const m = new Map()
    if (stored) for (const i of stored) m.set(i.id, i)
    return m
  }, [stored])
  // The newest view, for writes decided later (an Undo tapped after other changes).
  const latest = useRef({ byId, stored, templates, properties })
  latest.current = { byId, stored, templates, properties }

  const templateFor = useCallback(
    (key) => (templates || []).find((t) => t.key === key) || null, [templates])

  // Most recent real amount per bill, plus how many of the last 4 months it
  // actually appeared in -- the signal for "is this genuinely recurring?".
  // Read from every stored row, set-aside ones included: the figure a new row
  // starts with is the same as before rows were set aside.
  const history = useMemo(() => {
    const m = new Map()
    if (!readStored) return m
    const t = todayParts()
    const nowYm = t.y * 12 + t.m
    for (const i of readStored) {
      if (!i.amount || i.isCredit) continue
      const ym = i.year * 12 + i.month
      if (ym > nowYm) continue // future rows are forecasts, not evidence
      const prev = m.get(i.templateKey) || { ym: 0, amount: 0, recent: new Set() }
      if (ym > prev.ym) { prev.ym = ym; prev.amount = i.amount }   // as recorded: a transfer's direction is part of it
      if (nowYm - ym <= 3) prev.recent.add(ym)
      m.set(i.templateKey, prev)
    }
    return m
  }, [readStored])

  // What a new month's row should cost. Falls back to history ONLY when the bill
  // looks genuinely recurring -- many templates were imported at $0 from blank
  // future cells in the old spreadsheet (which is why Aug-Dec looked empty), but
  // reviving a one-off purchase or a stale paycheck every month would be worse
  // than leaving it blank. Anything left at 0 surfaces in "needs review".
  const effectiveAmount = useCallback((t) => {
    if (t.amount) return t.amount   // signed as stored; storedAmount() gives each row its sign
    if (t.frequency === 'oneoff' || t.frequency === 'manual') return 0
    const h = history.get(t.key)
    if (!h) return 0
    return h.recent.size >= 2 ? h.amount : 0
  }, [history])

  // Active bills the app can't fill in on its own -- shown to the user rather
  // than silently guessed at.
  // Display only: nothing writes from this list. See needsAmountList for what it skips.
  const needsReview = useMemo(() => {
    if (!templates) return []
    const t = todayParts()
    return needsAmountList(templates, {
      effectiveAmount, nowYm: t.y * 12 + t.m, lastYm: (key) => history.get(key)?.ym,
    })
  }, [templates, effectiveAmount, history])

  // What actually moved into savings in a given month: the transfer rows the
  // user ticked off, each in its direction (see lib/savings). Unticked ones are
  // not assumed to have gone through.
  const paidContribution = useMemo(() => savingsCarry(baseInstances, templates), [baseInstances, templates])

  // The bills you marked as your savings contribution: their payments into
  // savings are due, ticked and counted like bills.
  const contributionKeys = useMemo(() => contributionKeysOf(templates || []), [templates])

  // ------------------------------------------------------------- writing
  // Every write goes through send(). It hands the write to the SDK and returns at
  // once: the SDK applies it to what the screens show straight away and keeps it
  // until the server takes it, also across a restart. The server's answer comes
  // later -- minutes later with no signal -- so nothing on screen waits for it.
  // A refusal is said on screen (what was not saved) and the SDK takes the
  // change back off the screen; `onRefused` lets the caller withdraw what
  // belonged to it (its Undo, for one).
  const report = useCallback((label, e, made = session.current) => {
    console.error(`not saved: ${label}`, e)
    if (made !== session.current) return // the session that made it has ended
    notify(limitHit(e) ? limitNotSaved(label) : notSaved(label, refusedByServer(e)))
  }, [notify])

  // `quiet`: the caller says what went wrong itself (lib/offerWrite.js), so
  // send() returns the write's promise, which fails as the write does.
  const send = useCallback((label, ops, onRefused, { quiet = false } = {}) => {
    if (!ops.length) return quiet ? Promise.resolve() : undefined
    let batches
    try {
      batches = buildBatches(ops)
    } catch (e) {
      if (!quiet) report(label, e)
      onRefused?.(e)
      return quiet ? Promise.reject(e) : undefined
    }
    // Counted for the session that made it: a sign-out sets the count to 0, and
    // an answer that comes after does not move the next account's count, nor
    // reach a caller of the next account (it is dropped).
    const made = session.current
    const mine = () => session.current === made
    const commits = batches.map((batch) => {
      setInFlight((n) => n + 1)
      return batch.commit()
        .catch((e) => {
          if (!quiet) report(label, e, made)
          if (!mine()) return
          onRefused?.(e)
          if (quiet) throw e
        })
        .finally(() => { if (mine()) setInFlight((n) => n - 1) })
    })
    return quiet ? Promise.all(commits) : undefined
  }, [report])

  // An action's Undo is offered as soon as the action is handed over, and taken
  // back if the server refuses the action. A refusal can come before the offer
  // (a write the SDK will not even take), so a retired token is remembered and
  // its offer never made.
  const retired = useRef(new Set())
  const retireUndo = useCallback((token) => {
    retired.current.add(token)
    setUndoAction((u) => (u && u.token === token ? null : u))
  }, [])
  const offer = useCallback((label, undo, token) => {
    if (retired.current.has(token)) return null
    const action = { label, at: Date.now(), token, undo }
    setUndoAction(action)
    return action
  }, [])
  const takeToken = () => ++tokenSeq.current

  // A change to one row. A row this device holds is updated field by field, as
  // always. A row that is only shown -- its month not yet confirmed by the
  // server -- may already exist there, filled in by another device, so it gets
  // a merge of the fields that say which row it is and the changed fields only:
  // whatever else the server holds stays as it is.
  const rowOp = useCallback((inst, patch) => {
    const ref = doc(db, 'instances', inst.id)
    if (latest.current.byId.has(inst.id)) return (b) => b.update(ref, patch)
    return (b) => b.set(ref, { ...rowIdFields(inst), ...patch }, { merge: true })
  }, [])

  // ---- opening a month (idempotent, self-healing) ---------------------------
  // App says which month is on screen. What opening it writes is planned from
  // this device's view (planMonthWrites) and written only once that view is
  // confirmed by the server. Until then the month's new rows are shown, not
  // written: a set at a row's id would replace the row another device filled in.
  const materializeMonth = useCallback((y, m) => {
    setViewed((v) => (v && v.y === y && v.m === m ? v : { y, m }))
  }, [])

  const monthPlan = useMemo(() => {
    if (!ready || !viewed) return null
    return planMonthWrites(viewed.y, viewed.m, {
      templates, stored, byId, today: todayParts(), effectiveAmount, paidContribution,
    })
  }, [ready, viewed, templates, stored, byId, effectiveAmount, paidContribution])

  // Rows made by a change to a row that was only shown hold only that change;
  // what they lack is read from the bill, and written once confirmed.
  const fills = useMemo(() => (ready
    ? fillPartialRows({ templates, stored, byId, effectiveAmount, paidContribution })
    : new Map()), [ready, templates, stored, byId, effectiveAmount, paidContribution])

  // What the screens read: the stored rows (partial ones filled in) and the
  // viewed month's new rows that are not written yet.
  const shown = useMemo(() => {
    if (!stored) return { rows: stored, aside: [] }
    const rows = overlayRows(stored, fills, monthPlan?.creates || [])
    // Read through the card marks like the stored rows (never stored either),
    // then through the schedule: set-aside rows are kept apart (offSchedule).
    return templates ? withSchedule(withCards(withReadDays(rows, templates), templates), templates) : { rows, aside: [] }
  }, [stored, fills, monthPlan, templates])
  const instances = shown.rows
  const offSchedule = shown.aside

  // Rows on screen that hold planned figures, not the server's (the month view
  // says so while there are any).
  // Rows whose writing was sent are left out (sentOps, kept by the effect below).
  // The refs are read here without being dependencies: rows are only sent from a
  // confirmed view, where nothing is counted, and the view stops being confirmed
  // (synced changes, so this runs again) only after the send was recorded.
  const sentOps = useRef(new Set())
  const refusedOps = useRef(new Set())
  const planned = useMemo(() => {
    if (!stored) return new Set()
    const sent = new Set([...sentOps.current].filter((k) => !refusedOps.current.has(k)))
    return plannedIds(stored, monthPlan?.creates || [], fills, synced, sent)
  }, [stored, monthPlan, fills, synced]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready || !synced) return
    const planned = [
      ...(monthPlan?.ops || []),
      ...[...fills].map(([id, data]) => ({ kind: 'update', id, data, key: fillKey(id, data) })),
    ]
    const ops = opsToSend(planned, { sent: sentOps.current, refused: refusedOps.current })
    if (!ops.length) return
    for (const o of ops) sentOps.current.add(o.key)
    const label = viewed ? `Setting up ${MONTHS_FULL[viewed.m - 1]} ${viewed.y}` : 'Filling in rows'
    send(label, ops.map((o) => {
      const ref = doc(db, 'instances', o.id)
      if (o.kind === 'set') return (b) => b.set(ref, o.data)
      if (o.kind === 'update') return (b) => b.update(ref, o.data)
      return (b) => b.delete(ref)
    }), () => { for (const o of ops) refusedOps.current.add(o.key) })
  }, [ready, synced, byId, monthPlan, fills, viewed, send])

  // ---- back-fill months the app was never opened in ------------------------
  // A whole month with no rows at all, after the latest earlier month that has
  // some, gets its rows (unpaid; balances carried forward and marked estimated)
  // so history, the missed-bills banner and the forecasts see it. Only when one
  // to three months are missing, once per calendar month the app is open. Before writing, each month
  // is asked of the server: if that answer is not fresh, or any row is there, the
  // month is left alone.
  const backfillMonths = useCallback(async (months) => {
    const made = new Map() // rows written in this pass, so each month carries the one before
    const ops = []
    for (const { y, m } of months) {
      const snap = await getDocs(query(collection(db, 'instances'), where('year', '==', y), where('month', '==', m)))
      if (!serverMonthUnopened(snap)) continue
      const prev = addMonths(y, m, -1)
      for (const t of templates) {
        if (!t.active) continue
        for (const occ of occurrencesIn(t, y, m)) {
          const id = instanceId(t.key, y, m, occ.seq)
          let amount = effectiveAmount(t)
          let estimated = false
          if (t.type === 'Balance') {
            estimated = true // never recorded, so never presented as recorded
            const prevId = instanceId(t.key, prev.y, prev.m)
            const before = made.get(prevId) || byId.get(prevId)
            if (before) {
              amount = before.amount   // an overdrawn account stays overdrawn
              if (accountKindOf(t) === 'savings') amount += paidContribution(prev.y, prev.m)
            }
          }
          const data = newRow(t, y, m, occ, occ.seq, amount, estimated)
          made.set(id, data)
          ops.push((b) => b.set(doc(db, 'instances', id), data))
        }
      }
    }
    send('Rows for the months the app was not opened in', ops)
  }, [templates, byId, effectiveAmount, paidContribution, send])

  const MAX_BACKFILL = 3
  const backfilledFor = useRef(null)
  useEffect(() => {
    // Waits for the server's answer: a device opened with no signal tries once
    // that answer is in, rather than giving up for the month.
    if (!ready || !synced) return
    const t = todayParts()
    const k = `${t.y}-${t.m}`
    if (backfilledFor.current === k) return
    backfilledFor.current = k
    // A gap longer than a season is more likely a wrong clock than a break, and
    // rows written for it cannot be undone: leave it as it is.
    const months = gapMonths(stored, t)
    if (months.length && months.length <= MAX_BACKFILL) backfillMonths(months).catch((e) => console.error('back-fill failed', e))
  }, [ready, synced, stored, backfillMonths])

  // ---- auto-mark autopay bills once their date passes ---------------------
  // This month's, and the month just ended's. Older months are left on purpose:
  // mass-marking history would erase the signal that something never actually
  // went through. They surface in the missed-bills banner instead. Judged only
  // on a view the server has confirmed: a stale one may not show that another
  // device already decided the row by hand.
  const refusedMarks = useRef(new Set())
  useEffect(() => {
    if (!ready || !autoMarkSynced || !prefs.autoMarkAutopay) return
    const t = todayParts()
    const due = autopayDue(baseInstances, templates, contributionKeys, t)
      .filter((i) => !isPartialRow(i) && !refusedMarks.current.has(i.id))
    if (!due.length) return
    send('Autopay bills marked paid', due.map((i) => (b) => b.update(doc(db, 'instances', i.id), { paid: true })),
      () => { for (const i of due) refusedMarks.current.add(i.id) })
  }, [ready, autoMarkSynced, baseInstances, prefs, templates, contributionKeys, send])

  // ---- resolve missions whose target month has gone by --------------------
  // A mission un-checks itself once its date passes, and settles to achieved or
  // lapsed by comparing the savings balance recorded at that date against the
  // target. Where no savings balance exists there is nothing to judge it on, so
  // it is left alone rather than guessed at.
  const savingsKeys = useMemo(
    () => new Set((templates || []).filter((t) => t.type === 'Balance' && accountKindOf(t) === 'savings')
      .map((t) => t.key)), [templates])

  const savingsAt = useCallback((y, m) => {
    if (!baseInstances || !savingsKeys.size) return null
    const target = midx(y, m)
    let bestIdx = -Infinity, sums = new Map()
    for (const i of baseInstances) {
      if (!savingsKeys.has(i.templateKey) || !i.amount) continue
      const ix = midx(i.year, i.month)
      if (ix > target) continue
      sums.set(ix, (sums.get(ix) || 0) + i.amount)
      if (ix > bestIdx) bestIdx = ix
    }
    return bestIdx === -Infinity ? null : sums.get(bestIdx)
  }, [baseInstances, savingsKeys])

  const refusedSettles = useRef(new Set())
  useEffect(() => {
    if (!ready || !missionsSynced) return
    const t = todayParts()
    const ops = []
    const ids = []
    for (const g of missions) {
      if (refusedSettles.current.has(g.id)) continue
      const settle = missionSettlement(g, t, savingsAt, Date.now())
      if (settle) { ops.push((b) => b.update(doc(db, 'missions', g.id), settle)); ids.push(g.id) }
    }
    send('Missions settled', ops, () => { for (const id of ids) refusedSettles.current.add(id) })
  }, [ready, missionsSynced, missions, savingsAt, send])

  // ---------------------------------------------------------------- actions
  // None of these waits for the server. Each hands its writes over, offers its
  // Undo at once, and returns; a sheet closes on the return.
  const clearUndo = useCallback(() => setUndoAction(null), [])
  // userOverride records that a human decided an amount, due day or paid mark,
  // so the autopay sweeper and template edits never fight the user. Undo puts
  // back both the paid mark and the flag as they were.
  // What a paid tick did to an interval bill's nextDue, by row, for this session:
  // { after: the nextDue it wrote, back: the exact way to put the old one back }.
  // Un-ticking the same row restores from here. Nothing about it is stored.
  const tickLog = useRef(new Map())

  // The nextDue change that marking a row paid or unpaid carries, with its exact
  // inverse, or null. Ticking only moves nextDue forward. Un-ticking puts back
  // what this session's tick wrote, and only while nextDue is still that.
  const moveNextDue = useCallback((inst, paid) => {
    const t = templateFor(inst.templateKey)
    if (!t || !isIntervalFreq(t.frequency)) return null
    let patch = null
    if (paid) {
      const to = advanceNextDue(t, inst.year, inst.month)
      if (to) patch = { nextDue: to }
    } else {
      const e = tickLog.current.get(inst.id)
      if (e && sameMonth(t.nextDue, e.after)) patch = e.back
    }
    return patch ? { t, patch, back: restoreOf(t, ['nextDue']) } : null
  }, [templateFor])

  // Writes a row's change together with its bill's nextDue change in one batch,
  // so they show together and reach the server together, and returns the undo
  // that reverses both, also in one batch. The session's tick record moves at
  // once, so an un-tick made before the server answers still finds it; if the
  // server refuses, the SDK takes the change back and so does the record, so a
  // retry finds what it needs to put nextDue back.
  const logTick = (id, entry) => {
    const before = tickLog.current.get(id)
    if (entry) tickLog.current.set(id, entry)
    else tickLog.current.delete(id)
    return () => {
      // A later tap has moved it on. (An un-tick records no entry: null here, and
      // an absent one reads undefined, so the two are compared as the same.)
      if ((tickLog.current.get(id) ?? null) !== entry) return
      if (before) tickLog.current.set(id, before)
      else tickLog.current.delete(id)
    }
  }
  const writeWithMove = useCallback((label, inst, rowPatch, rowBack, paid, move, onRefused) => {
    const ops = [rowOp(inst, rowPatch), (b) => b.update(doc(db, 'templates', move.t.id), move.patch)]
    const takeBack = logTick(inst.id, paid ? { after: move.patch.nextDue, back: move.back } : null)
    send(label, ops, () => { takeBack(); onRefused?.() })
    return () => {
      const undoOps = [rowOp(inst, rowBack), (b) => b.update(doc(db, 'templates', move.t.id), move.back)]
      const undoBack = logTick(inst.id, paid ? null : { after: move.t.nextDue, back: move.patch })
      send(undoLabel(label), undoOps, undoBack)
    }
  }, [send, rowOp])

  const setPaid = useCallback((inst, paid) => {
    const label = `${paid ? 'Marked paid' : 'Marked unpaid'}: ${inst.name}`
    const rowBack = restoreOf(inst, ['paid', 'userOverride'])
    const token = takeToken()
    const refused = () => retireUndo(token)
    // Interval bills advance their own schedule: record this payment and the
    // next occurrence moves forward by the interval.
    const move = moveNextDue(inst, paid)
    if (!move) {
      send(label, [rowOp(inst, { paid, userOverride: true })], refused)
      tickLog.current.delete(inst.id)
      offer(label, () => send(undoLabel(label), [rowOp(inst, rowBack)]), token)
      return
    }
    offer(label, writeWithMove(label, inst, { paid, userOverride: true }, rowBack, paid, move, refused), token)
  }, [moveNextDue, writeWithMove, send, rowOp, offer, retireUndo])

  // Pays bill t ahead for months nobody has opened (each {y, m}): the rows
  // opening those months would write, ticked, in one batch with the next due
  // date the ticks move (lib/payAhead). Like every action it is handed over and
  // not waited for; its Undo is offered at once and taken back if the server
  // refuses, which is said on screen. Returns how many rows it pays.
  //  - From a view the server has confirmed, each row is written whole, as
  //    opening its month writes it, and Undo removes the rows and puts the date
  //    back.
  //  - From one it has not confirmed, the row may already be there, made on
  //    another device with a figure or a note typed in. So each row is ticked as
  //    a tap ticks a row that is only shown (rowOp): the fields that say which
  //    row it is, the tick and the override flag, merged; the rest is filled in
  //    once the view is confirmed. Undo un-ticks them the same way. A bill whose
  //    ticks would move its next due date is not paid ahead from such a view: the
  //    date would be moved from a copy that may be older than another device's,
  //    and could step back. The Matrix does not offer it; if asked, nothing is
  //    written and the screen says so.
  const payAhead = useCallback(async (t, months) => {
    const plan = payAheadPlan(t, months, stored, effectiveAmount(t), todayParts())
    if (!plan.rows.length) return 0
    const n = plan.rows.length
    const label = `Paid ahead: ${t.name}${n > 1 ? ` (${n})` : ''}`
    if (!synced && plan.nextDue) { notify(dateHeld(t.name)); return 0 }
    const token = takeToken()
    if (!synced) {
      const rows = plan.rows.map(({ id, data }) => ({ id, ...data }))
      send(label, rows.map((r) => rowOp(r, { paid: true, userOverride: true })), () => retireUndo(token))
      offer(label, () => send(undoLabel(label), rows.map((r) => rowOp(r, { paid: false, userOverride: false }))), token)
      return n
    }
    const back = restoreOf(t, ['nextDue'])
    const ops = plan.rows.map(({ id, data }) => (b) => b.set(doc(db, 'instances', id), data))
    if (plan.nextDue) ops.push((b) => b.update(doc(db, 'templates', t.id), { nextDue: plan.nextDue }))
    // As a tick does, each tick that moved the date can put it back when
    // un-ticked: recorded at once, and taken back if the server refuses.
    const moved = []
    let before = t.nextDue
    for (const r of plan.rows) {
      if (!r.nextDue) continue
      moved.push(logTick(r.id, { after: r.nextDue, back: { nextDue: before ?? deleteField() } }))
      before = r.nextDue
    }
    send(label, ops, () => { for (const takeBack of moved.reverse()) takeBack(); retireUndo(token) })
    offer(label, () => {
      const undoOps = plan.rows.map(({ id }) => (b) => b.delete(doc(db, 'instances', id)))
      if (plan.nextDue) undoOps.push((b) => b.update(doc(db, 'templates', t.id), back))
      const kept = plan.rows.map((r) => logTick(r.id, null))
      send(undoLabel(label), undoOps, () => { for (const takeBack of kept.reverse()) takeBack() })
    }, token)
    return n
  }, [synced, stored, effectiveAmount, notify, send, rowOp, offer, retireUndo])

  const updateInstance = useCallback((inst, fields) => {
    // Only what differs is written; a save with nothing different writes nothing.
    // The override flag is set only when an amount, due day or paid mark changed.
    const next = planInstanceEdit(inst, fields)
    if (!Object.keys(next).length) return
    // What a field held is what the document stores, not how the row reads.
    const before = restoreOf(byId.get(inst.id) || inst, Object.keys(next))
    const label = `Edited ${inst.name}`
    const token = takeToken()
    const refused = () => retireUndo(token)
    // The sheet's Paid toggle moves an interval bill's nextDue like a tap does.
    const move = 'paid' in next ? moveNextDue(inst, next.paid) : null
    if (!move) {
      if ('paid' in next) tickLog.current.delete(inst.id)
      send(label, [rowOp(inst, next)], refused)
      offer(label, () => send(undoLabel(label), [rowOp(inst, before)]), token)
      return
    }
    offer(label, writeWithMove(label, inst, next, before, next.paid, move, refused), token)
  }, [byId, moveNextDue, writeWithMove, send, rowOp, offer, retireUndo])

  // A one-off entry against a bill in a specific month: an extra charge, or a
  // credit (negative expense) like an insurance refund. `stamp` is the form's
  // own (newAdhocStamp), so a repeated submit writes the same one document.
  const addAdhoc = useCallback((t, y, m, entry, stamp = newAdhocStamp(y, m)) => {
    const id = adhocInstanceId(t.key, y, m, stamp)
    const label = `Added one-off: ${t.name}`
    const token = takeToken()
    send(label, [(b) => b.set(doc(db, 'instances', id), oneOffRow(t, y, m, entry))], () => retireUndo(token))
    offer(label, () => send(undoLabel(label), [(b) => b.delete(doc(db, 'instances', id))]), token)
    return id
  }, [send, offer, retireUndo])

  // The Undo of a Past months Save that wrote `written` ([{ id, data }]) of bill `t`. One
  // transaction, like the Save: each row is read on the server and deleted only if it still reads
  // exactly as the Save wrote it (asAsked) when the server applies it; a row changed since is left,
  // one already gone is no error. Not queued: with no connection nothing is sent and nothing kept.
  // A part undone, a row left, no connection or a lost answer is said in the app's notice
  // (lib/pastMonths undoSaveText), which never sends the person to this Undo: when it did not go
  // through, the rows are noted (lib/pastAsked notePastWrote) so Past months of the bill offers
  // Remove beside each that still reads as written.
  // It waits at most TX_LIMIT_MS (runTx). If the app stops waiting, the rows are noted as above
  // and the notice says whether the deletes had been sent; should they be applied after all, a
  // notice says so then. Once the session that asked has ended, its words go to sayAs.
  const undoPastSave = useCallback(async (t, written) => {
    const made = session.current, madeUid = sessionUid.current
    const ours = () => made === session.current
    const say = (text) => { if (!text) return; if (ours()) notify(text); else sayAs(madeUid, text) }
    let sent = false, out
    setInFlight((n) => n + 1)
    const late = (v) => { if (v?.removed?.length) say(`Undo of the past entries of ${t.name} went through after all: ${pastSaidMonths(v.removed)} taken out.`) }
    try {
      out = await runTx(async (tx) => {
        const there = await Promise.all(written.map(({ id }) => tx.get(doc(db, 'instances', id))))
        const res = { status: 'done', removed: [], left: [], gone: [], sent }
        written.forEach((w, i) => {
          if (!there[i].exists()) res.gone.push(w)
          else if (asAsked(there[i].data(), w.data)) { tx.delete(doc(db, 'instances', w.id)); res.removed.push(w) }
          else res.left.push({ ...w, now: there[i].data() })
        })
        if (res.removed.length) sent = true
        return res
      }, late)
    } catch (e) {
      console.error(`undo of past months of ${t.name}`, e)
      out = txEnd(e, sent)
      // Rows that may still read as written: Past months offers Remove beside each.
      if (['offline', 'unsure', 'slow', 'limit'].includes(out.status)) notePastWrote(t.key, written)
    } finally {
      if (ours()) setInFlight((n) => n - 1)
    }
    const words = undoSaveText(out, t.name, written, t.type === 'Income')
    if (ours()) { if (words) notify(words); return }
    say(words ?? `Undo of the past entries of ${t.name}: ${pastSaidMonths(out.removed)} taken out.`)
  }, [notify, sayAs])

  // A bill's past months (lib/pastMonths), saved from its Past months sheet:
  // the rows pastRowsToWrite made, each written whole at its own id, and an
  // Undo that takes out the ids written while they still read as written (undoPastSave). No bill field is written: the
  // rows are on the schedule's own months, so its next due month stays right.
  // A row on the server is never replaced, whatever the timing:
  //  - Only from the server's confirmed copy (synced). A row this phone can see
  //    by then, by id or by month, is left out (stillFree).
  //  - The rest go through one transaction: each id is read on the server and
  //    written only if it is still missing there, all in one change the server
  //    applies whole. Another phone's row that arrived meanwhile is left as it
  //    is. A transaction is not queued: with no connection it fails and
  //    nothing is written, so the sheet keeps what was typed.
  // It is counted in flight while it runs, as every change is (the unsent
  // note), and its Undo is offered once the server has taken it. A second save
  // of the same bill while one runs writes nothing (the sheet keeps Save off
  // meanwhile: pastSaving), and a new try takes down
  // the last try's Not saved notice for the bill. What went wrong, or which
  // months were left, is told in a notice unless shown() says the sheet that
  // saved is still open to say it itself. The app waits at most TX_LIMIT_MS
  // (runTx): a Save it stopped waiting for frees the bill, the unsent note and
  // the reconnect loop at once, and if the server applies it after all a notice
  // says which months it added (and Past months offers Remove beside them).
  // Once the session that saved has ended (a sign-out), nothing is offered to
  // Undo and its words go to sayAs. Answers
  //   { status: 'saved', written, same, left }   ids written; ids already holding exactly the
  //       row asked for (asAsked: this Save's own when the server's answer to it was lost and the
  //       SDK ran it again, or another phone's just the same), with no Undo as this phone cannot
  //       know who wrote them; ids left as they were (another row there)
  //   { status: 'unsure', why, at }   the write was sent and no answer came (why: the connection
  //       lost, the time limit, or the usage limit on a later try): it may have been applied,
  //       and nothing says it was not
  //   { status: 'held' | 'busy' | 'slow' | 'limit' | 'offline' | 'refused' | 'failed' }   nothing written
  // (PastMonthsSheet outcomeText says each in words).
  const pastBusy = useRef(new Set())
  const addPastMonths = useCallback(async (t, planned, shown = () => false) => {
    if (!synced) { notify(pastHeld(t.name)); return { status: 'held', written: [], same: [], left: [] } }
    if (pastBusy.current.has(t.key)) return { status: 'busy', written: [], same: [], left: [] }
    const failedBefore = `Not saved: past months of ${t.name}.`
    setNotice((cur) => (cur?.text?.startsWith(failedBefore) ? null : cur))
    const rows = stillFree(planned, latest.current.stored)
    const seen = planned.filter((p) => !rows.includes(p))
    const seenSame = seen.filter((p) => asAsked(latest.current.byId.get(p.id), p.data))
    const seenLeft = seen.filter((p) => !seenSame.includes(p))
    // Nothing to send: the rows are on this phone already, and the sheet that asked lists them.
    if (!rows.length) {
      return { status: 'saved', written: [], same: seenSame.map((p) => p.id), left: seenLeft.map((p) => p.id) }
    }
    const made = session.current, madeUid = sessionUid.current
    const ours = () => made === session.current
    const say = (text) => { if (!text) return; if (ours()) notify(text); else sayAs(madeUid, text) }
    pastBusy.current.add(t.key)
    markGoing(`save:${t.key}`, true)
    setInFlight((n) => n + 1)
    let written, same
    // Whether a try got as far as sending its writes. The SDK runs the function again when a
    // commit's answer is lost, so a later try can find the first one's rows there (asAsked), or
    // the whole call can end in "unavailable" after a commit the server applied.
    let sent = false
    // The Save the app stopped waiting for, applied after all: only a try that staged its writes
    // before then can be (lib/txLimit), so the rows it wrote are this phone's.
    // A later try that found the months already as asked (a commit applied whose answer was lost or
    // cut at lib/rpcTimeout's limit, or another phone's same entry) wrote nothing: what is there is
    // said, not who wrote it, which this phone cannot know.
    const late = (v) => {
      if (v?.written?.length) {
        notePastLate(t.key, v.written)
        say(pastLate(t.name, v.written))
      } else if (v?.same?.length) {
        const one = v.same.length === 1
        say(`Past months of ${t.name}: ${pastSaidMonths(v.same)} ${one ? 'has' : 'have'} exactly the ${one ? 'entry' : 'entries'} you asked for, found there once the server answered the Save that had no answer within ${TX_LIMIT_S} seconds.`)
      }
    }
    try {
      ({ written, same } = await runTx(async (tx) => {
        const there = await Promise.all(rows.map(({ id }) => tx.get(doc(db, 'instances', id))))
        const free = rows.filter((_, i) => !there[i].exists())
        for (const { id, data } of free) tx.set(doc(db, 'instances', id), data)
        if (free.length) sent = true
        return { written: free, same: rows.filter((r, i) => there[i].exists() && asAsked(there[i].data(), r.data)) }
      }, late))
    } catch (e) {
      console.error(`not saved: past months of ${t.name}`, e)
      // No connection (the SDK gives up on reaching the server), no answer in time, the usage
      // limit, the server turning it down, or something on this phone before it was sent. With no
      // answer after a try was sent, nobody knows whether the server applied it.
      const end = txEnd(e, sent)
      if (!shown()) say(pastEndText(t.name, end))
      return { ...end, written: [], same: [], left: [] }
    } finally {
      pastBusy.current.delete(t.key)
      markGoing(`save:${t.key}`, false)
      if (ours()) setInFlight((n) => n - 1)
    }
    same = [...seenSame, ...same]
    const left = [...seenLeft, ...rows.filter((r) => !written.includes(r) && !same.includes(r))]
    const n = written.length
    if (!ours()) {
      // The session that saved has ended: the sheet that asked is gone, and no Undo is offered.
      if (n) notePastLate(t.key, written)
      say(pastLeft(t.name, n, left, same) + (n ? ` ${n === 1 ? 'It was' : 'They were'} added by a Save that ended after the sign-in changed, so there is no Undo: until the app is closed, Past months of the bill has Remove beside ${n === 1 ? 'it' : 'each'}.` : ''))
    } else {
      if (n) offer(`Added ${n} past ${n === 1 ? 'entry' : 'entries'}: ${t.name}`, () => undoPastSave(t, written), takeToken())
      if ((left.length || same.length) && !shown()) notify(pastLeft(t.name, n, left, same))
    }
    return { status: 'saved', written: written.map((r) => r.id), same: same.map((r) => r.id), left: left.map((r) => r.id), ...(ours() ? {} : { noUndo: true }) }
  }, [synced, notify, offer, undoPastSave, sayAs, markGoing])

  // Remove on a Past months line: the entry `id` of bill `t`, which a Save asked to read `data`.
  // One transaction, like the Save: the row is read on the server and deleted only if it still
  // reads exactly as asked (asAsked), at the moment the server applies it. A row changed since, or
  // gone, is left as it is and the answer says what is there. A transaction is not queued: with no
  // connection it fails, nothing is kept to send, and Remove works again with signal. Its Undo puts
  // back exactly the row the server held, by the same rule the other way: only while the server has
  // no row at that id and this phone sees no other entry of the bill in that month. Answers
  //   { status: 'removed' }                       taken off; Undo offered
  //   { status: 'gone' | 'changed', sent, now }   not there, or not as asked (`now`: the server's row)
  //   { status: 'unsure', why, at }               the delete was sent and no answer came
  //   { status: 'busy' | 'slow' | 'limit' | 'offline' | 'refused' | 'failed' }   nothing deleted
  // `sent`: an earlier try of this call staged its delete and the SDK ran the function again (the
  // commit turned down as the row changed meanwhile, or its answer lost), so the row's state may be
  // that try's doing; the words then claim neither (lib/pastMonths removeText). When the sheet that asked
  // is gone (shown() false), a notice says what happened instead (lib/pastMonths removeText).
  // Each transaction waits at most TX_LIMIT_MS (runTx); one the app stopped waiting for frees the
  // entry and the unsent note at once, and if the server applies it after all a notice says so.
  // Once the session that asked has ended, nothing is offered to Undo and the words go to sayAs.
  const removeBusy = useRef(new Set())
  const removePastEntry = useCallback(async (t, id, data, shown = () => false) => {
    if (removeBusy.current.has(id)) return { status: 'busy' }
    const label = monthLabel(data.year, data.month)
    const made = session.current, madeUid = sessionUid.current
    const ours = () => made === session.current
    const say = (text) => { if (!text) return; if (ours()) notify(text); else sayAs(madeUid, text) }
    const ref = doc(db, 'instances', id)
    // To put an entry back once there is no Undo for it.
    const again = (row) => `To put it back, open Past months of the bill, keep ${label}${row && 'amount' in row ? ` at ${fmtExact(row.amount)}` : ''} and Save.`
    removeBusy.current.add(id)
    markGoing(`remove:${id}`, true)
    setInFlight((n) => n + 1)
    let sent = false, out
    const late = (v) => { if (v?.status === 'removed') say(`Past months of ${t.name}: the entry for ${label} was removed after all, by the Remove that had no answer within ${TX_LIMIT_S} seconds. There is no Undo for it. ${again(v.row)}`) }
    try {
      out = await runTx(async (tx) => {
        const snap = await tx.get(ref)
        if (!snap.exists()) return { status: 'gone', sent }
        const row = snap.data()
        if (!asAsked(row, data)) return { status: 'changed', sent, now: row }
        tx.delete(ref)
        sent = true
        return { status: 'removed', row }
      }, late)
    } catch (e) {
      console.error(`not removed: past month ${label} of ${t.name}`, e)
      out = txEnd(e, sent)
    } finally {
      removeBusy.current.delete(id)
      markGoing(`remove:${id}`, false)
      if (ours()) setInFlight((n) => n - 1)
    }
    if (out.status === 'removed' && !ours()) {
      say(`Past months of ${t.name}: the entry for ${label} was removed, by a Remove that ended after the sign-in changed. There is no Undo for it. ${again(out.row)}`)
      return { status: 'removed' }
    }
    if (out.status === 'removed') {
      const { row } = out
      const undoLabelText = `Removed: ${t.name}, ${label}`
      offer(undoLabelText, async () => {
        // Another entry of the bill in that month on this phone: not put back beside it.
        const other = latest.current.stored.some((r) => r.id !== id && r.templateKey === row.templateKey && r.year === row.year && r.month === row.month)
        const undoMade = session.current, undoUid = sessionUid.current
        const undoOurs = () => undoMade === session.current
        const sayUndo = (text) => { if (!text) return; if (undoOurs()) notify(text); else sayAs(undoUid, text) }
        const said = (o) => sayUndo(removeUndoText(o, t.name, label, row))
        if (other) return said({ status: 'occupied' })
        let undoSent = false, back
        setInFlight((n) => n + 1)
        const lateBack = (v) => { if (v === 'back') sayUndo(`Past months of ${t.name}: the entry for ${label} is back in place, after the Undo that had no answer within ${TX_LIMIT_S} seconds.`) }
        try {
          back = await runTx(async (tx) => {
            const snap = await tx.get(ref)
            if (snap.exists()) return asAsked(snap.data(), row) ? 'back' : 'occupied'
            tx.set(ref, row)
            undoSent = true
            return 'back'
          }, lateBack)
        } catch (e) {
          console.error(`undo of remove: past month ${label} of ${t.name}`, e)
          said(txEnd(e, undoSent))
          return
        } finally {
          if (undoOurs()) setInFlight((n) => n - 1)
        }
        if (back === 'occupied') said({ status: 'occupied' })
        else if (!undoOurs()) sayUndo(`Past months of ${t.name}: the entry for ${label} is back in place, by an Undo that ended after the sign-in changed.`)
      }, takeToken())
      return { status: 'removed' }
    }
    const answer = { ...out, sent: !!out.sent, now: out.now || null }
    if (!shown()) { const w = removeText({ ...answer, now: null }, label); if (w) say(`Past months of ${t.name}: ${w}`) }
    return answer
  }, [notify, offer, sayAs, markGoing])

  // Whether entry `id` is stored on this phone exactly as `data` asked (lib/pastMonths asAsked).
  const pastAsAsked = useCallback((id, data) => asAsked(latest.current.byId.get(id), data), [])

  // The rows as lib/balances and lib/oneOff hand them over, through send(): the
  // write is not waited for, and a row only shown is written where it shows
  // (rowOp). They are given the rows as shown.
  const shownById = useMemo(() => new Map((instances || []).map((i) => [i.id, i])), [instances])
  const rowStoreFor = useCallback((label) => ({
    update: (list) => send(label, list.map(({ id, patch }) => rowOp(shownById.get(id), patch)), undefined, { quiet: true }),
    set: (id, data) => send(label, [(b) => b.set(doc(db, 'instances', id), data)], undefined, { quiet: true }),
    remove: (id) => send(label, [(b) => b.delete(doc(db, 'instances', id))], undefined, { quiet: true }),
    deleted: () => deleteField(),
  }), [send, rowOp, shownById])

  // The month's balances, saved from one sheet: every row's change in one
  // batch, with one Undo that puts each field back exactly as it reads. It is
  // handed over through send() and not waited for, so the sheet closes and Undo
  // is offered at once; if the server refuses it, the Undo goes and the screen
  // says so (lib/offerWrite.js). A row only shown is written where it is shown
  // (rowOp). `writes` are [{ id, patch }] from planBalancesSave.
  const saveBalances = useCallback((writes) => offerMade(saveBalancesWith(rowStoreFor('Balances'), shownById, writes),
    notSaved('the balances', true), notSaved('the balances', false)), [rowStoreFor, shownById, offerMade])
  // What a bill edit does to its rows is judged from a view the server has
  // confirmed (planBillRows). With one, the bill and its rows go in one batch.
  // Without one, the bill saves at once with a record of what it was before
  // (rowsFrom, lib/billRows), and its rows are judged from the first confirmed
  // view that shows the record, on this device or another, after a restart too.
  // This session's edits waiting for that, by bill id, so their Undo can put
  // back what the judging did.
  const billJobs = useRef(new Map())
  const judgedSent = useRef(new Set())
  const judgedRefused = useRef(new Set())

  // The Undo of a bill edit's rows: put back what was removed and patched, and
  // remove the rows the new schedule made since and nobody touched.
  const undoRowsOps = useCallback((t, changed, plan, had) => {
    const added = plan.dormant ? [] : latest.current.stored
      .filter((i) => i.templateKey === t.key && !had.has(i.id) && !isPartialRow(i) &&
        dormantRemovable(i, [...plan.appFigures(i), ...('amount' in changed ? [changed.amount] : [])]))
    return [
      ...added.map((i) => (b) => b.delete(doc(db, 'instances', i.id))),
      ...plan.removed.map((i) => (b) => b.set(doc(db, 'instances', i.id), withoutId(i))),
      ...plan.patched.map(([i, patch]) => (b) => b.update(doc(db, 'instances', i.id), restoreOf(i, Object.keys(patch)))),
    ]
  }, [])

  const rowOpsOf = (plan) => [
    ...plan.removed.map((i) => (b) => b.delete(doc(db, 'instances', i.id))),
    ...plan.patched.map(([i, patch]) => (b) => b.update(doc(db, 'instances', i.id), patch)),
  ]

  const saveTemplate = useCallback((t, fields) => {
    // Only submit fields that actually changed. The old code always wrote the
    // whole form, so flipping one toggle silently reset every per-month amount
    // the user had typed for the rest of the year. The amount is compared as it
    // would be stored (expenses are negative; the form shows it without a sign).
    const changed = templateChanges(t, fields)
    if (!Object.keys(changed).length) return
    // Whatever toast is up belongs to an earlier action; this one sets its own
    // (going dormant) or has no undo.
    clearUndo()
    // Back to the bank removes the mark, so the bill's document is exactly as it
    // was before it was marked. No month row is written for a mark: rows are read
    // through it (lib/paidWith.js), and billRowPatch passes none of it on.
    // The debt mark likewise: off removes it (lib/debt.js), and Undo puts back what was there.
    const unmarked = 'debtPayment' in changed && !changed.debtPayment ? { ...changed, debtPayment: deleteField() } : changed
    const toStore = 'paidWith' in changed && !changed.paidWith ? { ...unmarked, paidWith: deleteField() } : unmarked
    const billOp = (b) => b.update(doc(db, 'templates', t.id), toStore)
    const billBack = (b) => b.update(doc(db, 'templates', t.id), restoreOf(t, Object.keys(changed)))

    // Also when an earlier edit's rows are still to be judged: this one joins it.
    if (!synced || t.rowsFrom) {
      // A judging of this bill's rows the server refused is tried again with it.
      for (const k of judgedRefused.current) if (k.startsWith(`${t.id}:`)) judgedRefused.current.delete(k)
      const job = { done: null, had: null, before: null, changed: null }
      billJobs.current.set(t.id, job)
      const label = changed.active === false ? `Made dormant: ${t.name}` : `Saved ${t.name}`
      // A record whose judging is already on its way is being removed with the
      // rows it judged: this edit starts a new one from the bill as it is now.
      const { rowsFrom: _sent, ...unrecorded } = t
      const from = judgedSent.current.has(recordKey(t)) ? unrecorded : t
      const pendingOp = (b) => b.update(doc(db, 'templates', t.id), { ...toStore, rowsFrom: rowsFromRecord(from, changed) })
      if (!billChangeRemovesRows(t, changed)) {
        send(label, [pendingOp])
        return
      }
      const token = takeToken()
      send(label, [pendingOp], () => retireUndo(token))
      // Rows not judged yet: the bill goes back and its record, judged later,
      // finds nothing changed. Rows judged meanwhile are put back too.
      offer(label, () => send(undoLabel(label),
        [...(job.done ? undoRowsOps(job.before, job.changed, job.done, job.had) : []), billBack]), token)
      return
    }

    const today = todayParts()
    const plan = planBillRows(t, changed, stored, today, effectiveAmount)
    const had = new Set(stored.filter((i) => i.templateKey === t.key).map((i) => i.id))
    // The bill and the rows it changes go in one batch: they show together and
    // reach the server together.
    const ops = [billOp, ...rowOpsOf(plan)]
    if (plan.dormant) {
      const label = `Made dormant: ${t.name}${plan.kept ? ` (kept ${plan.kept} edited)` : ''}`
      const token = takeToken()
      send(label, ops, () => retireUndo(token))
      offer(label, () => send(undoLabel(label), [...undoRowsOps(t, changed, plan, had), billBack]), token)
      return
    }
    const label = `Saved ${t.name}`
    if (!plan.removed.length) {
      send(label, ops)
      return
    }
    const n = plan.removed.length
    const undoText = `Saved ${t.name}: removed ${n} future ${n === 1 ? 'row' : 'rows'} it no longer applies to${plan.kept ? ` (kept ${plan.kept} edited)` : ''}`
    const token = takeToken()
    send(label, ops, () => retireUndo(token))
    offer(undoText, () => send(undoLabel(undoText), [...undoRowsOps(t, changed, plan, had), billBack]), token)
  }, [synced, stored, effectiveAmount, clearUndo, send, offer, retireUndo, undoRowsOps])

  // Bills carrying a record of an edit made from an unconfirmed view: their rows,
  // judged from this confirmed view, and the record removed, in one batch. A
  // ledger with no record is never written to here.
  useEffect(() => {
    if (!ready || !synced) return
    const today = todayParts()
    for (const j of pendingBillRows(templates, stored, today, effectiveAmount)) {
      const key = recordKey(j.t)
      if (judgedSent.current.has(key) || judgedRefused.current.has(key)) continue
      judgedSent.current.add(key)
      const job = billJobs.current.get(j.t.id)
      if (job && j.plan) Object.assign(job, {
        done: j.plan, before: j.before, changed: j.changed,
        had: new Set(stored.filter((i) => i.templateKey === j.t.key).map((i) => i.id)),
      })
      // Remembered only while the judging is on its way, so it is never sent twice;
      // once the server has taken it, the record it removed is gone, and the same
      // record made again by a later edit is judged again. Refused, it waits for
      // the next edit of its bill.
      const label = `Rows of ${j.t.name}`
      const made = session.current
      send(label, [
        ...(j.plan ? rowOpsOf(j.plan) : []),
        (b) => b.update(doc(db, 'templates', j.t.id), { rowsFrom: deleteField() }),
      ], () => { judgedSent.current.delete(key); judgedRefused.current.add(key); if (job) job.done = null }, { quiet: true })
        .then(() => { if (session.current === made) judgedSent.current.delete(key) }, (e) => report(label, e, made))
    }
  }, [ready, synced, templates, stored, effectiveAmount, send, report])

  const addTemplate = useCallback((fields) => {
    clearUndo()
    let key = billKeyOf(fields.name)
    if (templates.some((t) => t.key === key)) key = `${key}-${Math.floor(Math.random() * 1e4)}`
    const data = newTemplateDoc(key, fields, templates)
    send(`Added ${fields.name}`, [(b) => b.set(doc(db, 'templates', key), data)])
    return key
  }, [templates, clearUndo, send])

  const setDormant = useCallback((t, dormant) => saveTemplate(t, { active: !dormant }), [saveTemplate])

  // --------------------------------------------------------------- missions
  const addMission = useCallback((fields) => {
    const id = `m${Date.now()}${Math.floor(Math.random() * 1e4)}`
    const label = `Added: ${fields.description || 'mission'}`
    const token = takeToken()
    send(label, [(b) => b.set(doc(db, 'missions', id), {
      description: '', targetAmount: 0, targetDate: null, checked: true,
      status: 'active', createdAt: Date.now(), resolvedAt: null, ...fields,
    })], () => retireUndo(token))
    offer(label, () => send(undoLabel(label), [(b) => b.delete(doc(db, 'missions', id))]), token)
    return id
  }, [send, offer, retireUndo])

  const saveMission = useCallback((g, fields) => {
    // Putting back what was there: a field the mission never had is removed
    // again, not stored as null. When the edit leaves a ticked mission dated in
    // the past, the effect above settles it a moment later; the Undo covers what
    // it writes too (checked, status, resolvedAt), and a tick that will be
    // settled at once offers Undo because there is no tick box left to tap.
    const { offer: offers, keys } = missionEditUndo(g, fields, todayParts(), savingsAt)
    const before = restoreOf(g, keys)
    const label = `Edited ${g.description}`
    const token = takeToken()
    send(label, [(b) => b.update(doc(db, 'missions', g.id), fields)], () => retireUndo(token))
    if (offers) {
      offer(label, () => send(undoLabel(label), [(b) => b.update(doc(db, 'missions', g.id), before)]), token)
    } else {
      clearUndo() // a tick undoes itself; a bar left up would belong to something else
    }
  }, [clearUndo, savingsAt, send, offer, retireUndo])

  // Delete is for mistakes. An achieved mission archives instead -- the record
  // of what actually got done is the payoff for the whole screen.
  const deleteMission = useCallback((g) => {
    const label = `Deleted ${g.description}`
    const token = takeToken()
    send(label, [(b) => b.delete(doc(db, 'missions', g.id))], () => retireUndo(token))
    offer(label, () => send(undoLabel(label), [(b) => b.set(doc(db, 'missions', g.id), withoutId(g))]), token)
  }, [send, offer, retireUndo])

  // These writes have no undo of their own. They retire any toast still up so
  // its Undo cannot be mistaken for this change.
  const saveProperty = useCallback((id, fields) => {
    clearUndo()
    send(`Saved property ${fields.name || id}`, [(b) => b.set(doc(db, 'properties', id), fields, { merge: true })])
  }, [clearUndo, send])
  // A new property (lib/properties planNewProperty): its record and, for a
  // rental with a rent, its rent bill and that bill's row for this month, in one
  // batch. Its ids are picked from this phone's copy of the properties, bills
  // and rows, and a set at an id another device used would replace that
  // document, so it is only added from a copy the server has confirmed
  // (VIEW_FOR.newProperty); otherwise nothing is written and the sheet says it
  // needs a connection. Undo removes what the add made, in one batch, only
  // while each document is still as made (undoOfAddBlocked); otherwise it
  // changes nothing and says why. Returns the problems, or null once handed over.
  const addProperty = useCallback((form) => {
    const plan = planNewProperty(form, { properties, templates, stored, today: todayParts() })
    if (plan.problems) return plan.problems
    if (!propertiesSynced) return { connection: 'unconfirmed' }
    const { property, bill, row } = plan
    const label = `Added ${property.data.name}`   // short enough for the Undo bar at 360 px
    const ops = [(b) => b.set(doc(db, 'properties', property.id), property.data)]
    if (bill) ops.push((b) => b.set(doc(db, 'templates', bill.key), bill.data))
    if (row) ops.push((b) => b.set(doc(db, 'instances', row.id), row.data))
    const token = takeToken()
    send(label, ops, () => retireUndo(token))
    offer(label, () => {
      const why = undoOfAddBlocked(plan, latest.current)
      if (why) { notify(`Not undone: ${label}. ${why} Nothing was removed.`); return }
      send(undoLabel(label), [
        (b) => b.delete(doc(db, 'properties', property.id)),
        ...(bill ? [(b) => b.delete(doc(db, 'templates', bill.key))] : []),
        ...(row ? [(b) => b.delete(doc(db, 'instances', row.id))] : []),
      ])
    }, token)
    return null
  }, [properties, templates, stored, propertiesSynced, send, offer, retireUndo, notify])

  // Marks property p sold from month `soldAt` ({ year, month }), or not sold
  // (null), with Undo. `fields` are the sheet's other changes, saved with it
  // (propertyChanges), so a figure typed before the tap is not lost; Undo puts
  // every field it wrote back as it was (one the record never had is removed).
  const markPropertySold = useCallback((p, soldAt, fields = {}) => {
    const patch = { ...fields, soldAt: soldAt ? { year: soldAt.year, month: soldAt.month } : deleteField() }
    // Short enough for the Undo bar at 360 px; the month is on the Sold card.
    const label = soldAt ? `Marked sold: ${p.name}` : `Not sold: ${p.name}`
    const back = restoreOf(p, Object.keys(patch))
    const ref = doc(db, 'properties', p.id)
    const token = takeToken()
    send(label, [(b) => b.update(ref, patch)], () => retireUndo(token))
    offer(label, () => send(undoLabel(label), [(b) => b.update(ref, back)]), token)
  }, [send, offer, retireUndo])

  // `label` says what a refusal was not saving (the Spending Plan names the
  // envelope and figure); `onRefused` lets the screen drop what it was showing
  // ahead of the stored plan.
  const savePlan = useCallback((fields, { label = 'Saved the plan', onRefused } = {}) => {
    clearUndo()
    planNow.current = { data: { ...planNow.current.data, ...fields }, absent: false }
    send(label, [(b) => b.set(doc(db, 'settings', 'plan'), fields, { merge: true })], onRefused)
  }, [clearUndo, send])
  // A plan change with an Undo (the envelopes reset to the defaults, or one
  // deleted): handed over, Undo offered at once and withdrawn if the change is
  // refused.
  // - A change that would leave the plan as it already is (a second tap on
  //   Reset, a delete of an envelope already gone) sends nothing, and the Undo
  //   on offer stays as it was.
  // - A change made while the Undo of an earlier one is still on offer joins
  //   it: the one Undo then puts back the plan from before the first of them
  //   (a quick second tap on a cross lands on the row that moved under the
  //   finger, so it must not cost the first delete its Undo). Its label leads
  //   with how many changes it takes back, so a cut-off bar still says that.
  // - Undo puts back the fields the changes touched as they were, or no
  //   document at all when the server said there was none. Only that removal
  //   waits for the server's word; a plan read from this phone's copy alone
  //   gets its shown fields written back instead.
  // - `before` is the plan as the screen showed it when the change was made
  //   (a name typed and not yet left, say). What it holds that the stored
  //   plan did not is kept by Undo, whichever change of a joined run carried
  //   it: Undo takes back only the changes its bar names.
  const planUndo = useRef(null)   // { action, token, start, goal, laid, keys, labels } of the plan Undo last offered
  const savePlanUndoable = useCallback((fields, label, before, onRefused) => {
    const was = planNow.current
    if (Object.keys(fields).every((k) => sameValue(was.data[k], fields[k]))) return
    const up = planUndo.current && planUndo.current.action === undoNow.current ? planUndo.current : null
    const start = up ? up.start : was
    const touched = [...new Set([...(up ? up.keys : []), ...Object.keys(fields)])]
    const labels = [...(up ? up.labels : []), label]
    const shown = labels.length === 1 ? label
      : labels.every((l) => l.startsWith('Deleted: ')) ? `${labels.length} deleted: ${labels.map((l) => l.slice(9)).join(', ')}`
        : `${labels.length} changes: ${labels.join('; ')}`
    const [goal, laid] = carry(Object.fromEntries(touched.map((k) => [k, up && k in up.goal ? up.goal[k] : start.data[k]])), was.data, before)
    const keys = Object.keys(goal)   // the fields changed, and any field only the screen had changed
    const kept = laid || (up ? up.laid : false)
    const ref = doc(db, 'settings', 'plan')
    const put = (v) => (b) => b.set(ref, v, { merge: true })
    const back = start.absent && !kept ? (b) => b.delete(ref) : put(restoreOf(goal, keys))
    const made = { data: { ...was.data, ...fields }, absent: false }
    planNow.current = made
    const token = takeToken()
    const mine = { token, start, goal, laid: kept, keys, labels }
    planUndo.current = mine
    send(label, [put(fields)], (e) => {
      if (planNow.current === made) planNow.current = was   // nothing else changed it since: it is as it was
      // Its Undo goes; the one it joined comes back on offer, still for what
      // was made before it (unless that was refused too).
      const revived = planUndo.current === mine && up && !retired.current.has(up.token) ? up : null
      if (planUndo.current === mine) planUndo.current = revived
      retired.current.add(token)
      setUndoAction((u) => (u && u.token === token ? (revived ? revived.action : null) : u))
      onRefused?.(e)
    })
    mine.action = offer(shown, () => {
      planNow.current = { data: { ...start.data, ...goal }, absent: start.absent && !kept }
      if (planUndo.current === mine) planUndo.current = null
      send(undoLabel(shown), [back])
    }, token)
  }, [send, offer])
  const savePrefs = useCallback((fields) => {
    clearUndo()
    send('Saved settings', [(b) => b.set(doc(db, 'settings', 'prefs'), fields, { merge: true })])
  }, [clearUndo, send])
  const deleteInstance = useCallback((inst) => {
    // A row this month will have once it is set up is only shown: nothing to remove.
    if (!byId.has(inst.id) && (monthPlan?.creates || []).some((c) => c.id === inst.id)) return
    // The stored document, so Undo puts back exactly that; one already gone (from
    // another device) is put back as read, without what is never stored.
    const doc0 = byId.get(inst.id) || inst
    const label = `Deleted: ${inst.name}`
    const token = takeToken()
    send(label, [(b) => b.delete(doc(db, 'instances', inst.id))], () => retireUndo(token))
    offer(label, () => send(undoLabel(label), [(b) => b.set(doc(db, 'instances', inst.id), withoutId(doc0))]), token)
  }, [byId, monthPlan, send, offer, retireUndo])

  // A one-off row that belongs to no bill, from the Month + button. `data` is
  // planOneOff's; `id` is made once per sheet opening, so a second tap can only
  // write the same document again, never a second one. It does not wait for
  // the server: the sheet closes and Undo (which deletes the row) is offered at
  // once; if the server refuses it, the Undo goes and the screen says so
  // (lib/offerWrite.js). Returns the write's promise.
  const addOneOff = useCallback((id, data) => offerMade(addOneOffWith(rowStoreFor(`Added: ${data.name}`), byId, id, data),
    notSaved(`one-off ${data.name}`, true), notSaved(`one-off ${data.name}`, false)), [rowStoreFor, byId, offerMade])

  const signOut = () => fbSignOut(auth)

  const value = useMemo(() => ({
    addOneOff,
    user, ready, error,
    templates: templates || [], instances: instances || [], offSchedule, properties: properties || [],
    missions: missions || [], plan, prefs, templateFor, needsReview, categorySignature,
    notice, dismissNotice, retireUndo: retireAction,
    materializeMonth, setPaid, updateInstance, addAdhoc, saveTemplate, addTemplate,
    setDormant, saveProperty, addProperty, markPropertySold, savePlan, savePlanUndoable, savePrefs, deleteInstance, signOut,
    addMission, saveMission, deleteMission, effectiveAmount, contributionKeys,
    undoAction, clearUndo, unsent, planned, viewConfirmed: synced,
    saveBalances, payAhead, addPastMonths, pastAsAsked, removePastEntry, pastSaving, pastRemoving,
  }), [effectiveAmount, contributionKeys, user, ready, error, templates, instances, offSchedule, properties, missions, plan, prefs, categorySignature,
    notice, dismissNotice, retireAction,
    materializeMonth, setPaid, updateInstance, addAdhoc, saveTemplate, addTemplate,
    addOneOff,
    setDormant, saveProperty, addProperty, markPropertySold, savePlan, savePlanUndoable, savePrefs, deleteInstance, templateFor, needsReview, addMission, saveMission, deleteMission,
    undoAction, clearUndo, unsent, planned, synced,
    saveBalances, payAhead, addPastMonths, pastAsAsked, removePastEntry, pastSaving, pastRemoving])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
