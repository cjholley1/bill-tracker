// The write pass: how the database tells a current copy of the app from an old one.
//
// Every save this app sends also writes one document, meta/writer, with the
// app's write generation and the server's time. The database's rules
// (firestore.rules) take a save only when that document, as it will be once
// the request is applied, was written by the same request and by a generation
// at or above the rules' floor.
//
// Why. A phone or computer that has not opened the app for months still holds
// an old build and an old offline copy of the data. On its next open it runs
// that old code once, before it updates itself, and what the old code writes
// is judged from the old copy. A build that knows nothing of the pass cannot
// send one, so the database refuses everything it tries: a set, an update, a
// delete. No fix inside the app can do that, because the old build is the one
// that runs.
//
// The pass rides in the same batch or transaction as the save, so the two are
// applied together or not at all, and a save queued with no signal carries its
// own pass when it is sent.
//
// To retire a later build the same way: raise WRITE_GEN here and the floor in
// firestore.rules together, release the app first, publish the rules after.
import { doc, serverTimestamp } from 'firebase/firestore'

export const WRITE_GEN = 1
export const PASS_COLLECTION = 'meta'
export const PASS_ID = 'writer'

export const passRef = (db) => doc(db, PASS_COLLECTION, PASS_ID)
export const passData = () => ({ gen: WRITE_GEN, at: serverTimestamp() })

// Adds the pass to a batch or a transaction (anything with set). Returns it.
export const addPass = (db, writer) => { writer.set(passRef(db), passData()); return writer }

// A transaction as the update function should use it, plus `seal()`: reads as
// they are; set, update and delete noted; seal() adds the pass when anything
// was written, and nothing when the transaction only read. Call seal() after
// the update function has returned and before the transaction commits.
export function withPass(db, tx) {
  let wrote = false
  const counted = {
    get: (...a) => tx.get(...a),
    set: (...a) => { wrote = true; tx.set(...a); return counted },
    update: (...a) => { wrote = true; tx.update(...a); return counted },
    delete: (...a) => { wrote = true; tx.delete(...a); return counted },
    seal: () => { if (wrote) tx.set(passRef(db), passData()) },
  }
  return counted
}
