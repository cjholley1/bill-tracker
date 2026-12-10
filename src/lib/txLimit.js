// How long the app waits for a Past months transaction (Save, its Undo, Remove, its Undo), and
// what happens to one it stopped waiting for.
//
// The Firestore web SDK (4.8.0) puts no time limit on a transaction: its reads and its commit are
// single requests with no deadline, so an answer lost on a connection that stays open is waited for
// for good. The app therefore stops waiting after TX_LIMIT_MS and says what this phone knows.
//
// Why 30 s. A transaction that gets answers ends by itself well inside it: the SDK makes at most
// five tries (maxAttempts 5), waiting 1 s, 1.5 s, 2.25 s and 3.375 s between them, each ±50%, so at
// most 12.2 s of waiting in all, and each try is one read and one commit request. A refusal that
// is retried, the usage limit included, is answered within about 13 s plus five short requests,
// so its own words are said. A working phone connection that is slow (1 to 1.5 s a request)
// still fits five full tries. Past 30 s the person has waited twice as long as the 15 s at
// which the app already calls a wait long (useLongWait), and with no answer by then the request
// is lost, not slow.
//
// A transaction cannot be cancelled. Once the app stops waiting:
//   - the call answers at once with an error whose code is TOO_SLOW;
//   - the transaction may go on in the SDK. Any try of it that comes to writing after that throws
//     STOPPED from the write itself, before anything is staged, and the SDK does not retry an
//     error the app's own function throws, so it ends there having written nothing;
//   - a try that staged its writes before the app stopped waiting may still be applied. The
//     server applies it only if every row it read still reads as it did (Firestore puts the read
//     version on each write as a precondition), so it never writes over or doubles a row written
//     since, by a later Save of this phone or by another phone.
//   - how it ends, if it ever does, is handed to `late`.

import { limitHit } from './usageLimit'

export const TX_LIMIT_MS = 30_000
export const TOO_SLOW = 'app/too-slow'  // the call stopped waiting
export const STOPPED = 'app/stopped'    // a try of a call the app stopped waiting for came to writing

const failure = (code, message) => Object.assign(new Error(message), { code })

/**
 * Runs `run({ guard })` and answers with its result, or fails with TOO_SLOW after `ms`. A TOO_SLOW
 * whose call had a read turned down for the database's usage limit (resource-exhausted) on any try
 * carries `limit: true`: the SDK retries that code (five tries, as above), so the limit may be why
 * there was no answer in time, and the words say the limit (DataContext txEnd).
 *   guard(tx)  the transaction as the update function should use it: reads as they are (a read
 *              turned down for the usage limit is noted); set, update and delete throw STOPPED
 *              once the call has stopped waiting.
 *   stop()     throws STOPPED once the call has stopped waiting (before starting the transaction).
 *   late(value, error)  called once, if the call stopped waiting and the run ends after all.
 * Returns the answer's promise.
 */
export function runWithin(ms, run, late) {
  let over = false
  let limit = false
  const stop = () => { if (over) throw failure(STOPPED, 'stopped: the app no longer waits for this transaction') }
  const guard = (tx) => ({
    get: (ref) => tx.get(ref).catch((e) => { if (limitHit(e)) limit = true; throw e }),
    set: (...a) => { stop(); tx.set(...a); return guard(tx) },
    update: (...a) => { stop(); tx.update(...a); return guard(tx) },
    delete: (...a) => { stop(); tx.delete(...a); return guard(tx) },
  })
  let work
  try { work = Promise.resolve(run({ guard, stop })) } catch (e) { work = Promise.reject(e) }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      over = true
      reject(Object.assign(failure(TOO_SLOW, `no answer within ${ms} ms`), limit ? { limit: true } : {}))
      if (late) work.then((v) => late(v, null), (e) => late(null, e))
    }, ms)
    work.then(
      (v) => { if (!over) { clearTimeout(timer); resolve(v) } },
      (e) => { if (!over) { clearTimeout(timer); reject(e) } },
    )
  })
}
