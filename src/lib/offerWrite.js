import { limitHit, limitResetText } from './usageLimit'

// A change made from the Month screen that does not wait for the server: the
// sheet closes and its Undo is offered at once. If the change then fails, the
// screen must not go on saying it was made:
//   - its Undo is withdrawn, but only while it is still the newest one (a
//     change made since keeps its own Undo);
//   - the failure is put on screen in words: `refused` when the server turned
//     the change down, `failed` when it went wrong on the phone before it was
//     sent (bad data, a bug), which is never blamed on the server.
// Real Firestore takes a refused change back off the screen by itself, so
// after a refusal the rows show what is really stored.
//
// `made` is { write, action }: the write's promise and the Undo action that
// goes with it ({ label, at, undo }). `setUndo` is the Undo slot's setter (it
// takes a function of the current action). Returns the write's promise, which
// already has its failure handled.
export function offerWrite({ write, action }, { setUndo, notify, refused, failed = FAILED }) {
  setUndo(action)
  write.catch((e) => {
    const words = limitHit(e) ? LIMIT_FAILED() : refusedByServer(e) ? refused : failed
    console.error(words, e)
    setUndo((cur) => (cur === action ? null : cur))
    notify(words)
  })
  return write
}

// Said when a change failed before the server saw it and its caller has no
// words of its own for that.
export const FAILED = 'That change was not made: it went wrong on this phone before it was sent. Nothing was changed.'

// Said when the database's usage limit turned the change down (lib/usageLimit: the SDK is not
// expected to fail a queued write with that code, but should it, these are the true words).
export const LIMIT_FAILED = (now = Date.now()) => `That change was not made: the database's usage limit was reached, so it is back as it was. ${limitResetText(now)} Try again after that.`

// Firestore's codes for a write the server itself turned down. Anything else
// (invalid-argument for bad data, a plain JavaScript error) happened on the
// phone, before or instead of sending. The usage limit (resource-exhausted) is
// not among them: it is said in its own words (lib/usageLimit limitHit).
const SERVER_CODES = new Set([
  'permission-denied', 'unauthenticated', 'not-found', 'already-exists',
  'failed-precondition', 'aborted', 'out-of-range',
])
export const refusedByServer = (e) => SERVER_CODES.has(e?.code)

/**
 * The Month screen's Undo slot and failure notice, wired exactly as
 * DataContext uses them. `setUndo` and `setNotice` are its two state setters.
 *   notify(text)        puts a failure on screen (components/WriteNotice)
 *   dismissNotice()     takes it away
 *   retireUndo(action)  retires that action's Undo and only that one: a
 *                       change made since keeps its own
 *   offer(made, refused, failed)  offerWrite with this slot and notice
 */
export function writeSlots(setUndo, setNotice) {
  const notify = (text) => setNotice({ text, at: Date.now() })
  return {
    notify,
    dismissNotice: () => setNotice(null),
    retireUndo: (action) => setUndo((cur) => (cur === action ? null : cur)),
    offer: (made, refused, failed) => offerWrite(made, { setUndo, notify, refused, failed }),
  }
}

/**
 * What to write to put `keys` of the stored document `stored` back as they
 * were: a field it never had is removed again (`deleted()` is the store's
 * remove-this-field marker), never stored as null or false.
 */
export const restoreFields = (stored, keys, deleted) =>
  Object.fromEntries(keys.map((k) => [k, stored[k] === undefined ? deleted() : stored[k]]))
