// A time limit on the two one-shot requests of a Firestore transaction (runTransaction): its reads
// (batchGet) and its commit. Read from @firebase/firestore 4.8.0 and @firebase/webchannel-wrapper
// 1.0.3 (dist/index.esm2017.js and webchannel-blob; rpcTimeout.sdk.test.js fails when either
// changes, and says what to check again):
//   - A transaction sends exactly these two: Transaction.lookup calls Jo("BatchGetDocuments") and
//     Transaction.commit calls Wo("Commit"). It has no begin or rollback request in this version.
//     Writes outside a transaction and every listen go by the `/channel` streams instead.
//   - Both go by WebChannelConnection.jo, which always makes a `new XhrIo` (not fetch: the
//     useFetchStreams setting reaches only the streams), and XhrIo's factory makes
//     `new XMLHttpRequest` (Db.prototype.g).
//   - jo means them to give up after 15 s: it passes 15 as a fifth argument to XhrIo.send. But
//     XhrIo.send takes four (url, method, body, headers), so no timer is ever set, and a request
//     whose answer is lost on a connection that stays open waits for good.
//
// For the commit that is not only the transaction's own wait. The SDK sends the commit from inside
// its one queue (TransactionRunner: asyncQueue.enqueueAndForget(() => commit())), and every later
// step of the SDK waits behind it: other writes, even their local copies, listens, other
// transactions, and turning the network off and on (the reconnect restart). One lost answer would
// stop all saving until the app is closed.
//
// With the limit set, the browser ends such a request at RPC_LIMIT_MS: status 0, which XhrIo reads
// as an HTTP error with no status and the SDK as "unavailable". The commit fails, the queue goes
// on, and the SDK runs the transaction again from fresh reads, up to five tries. A try after a
// commit that did land cannot write the rows again or over another value: each write carries the
// version its read found (a set after a missing read must still find no row), and the app's
// functions write only rows still as asked.
//
// It changes nothing else. Any other request is opened exactly as before; a request that already
// has a timeout keeps it; a synchronous one is left alone (browsers refuse a timeout on it); and
// when XMLHttpRequest is missing or not shaped as expected, nothing is set up and the app runs
// without the limit, as it did before.

// 20 s: a little over the 15 s the SDK means, so a slow but working connection still gets a large
// commit (Past months: up to 79 writes) through, and under the app's own 30 s wait on a
// transaction (lib/txLimit), so a first try that ends here leaves room for the SDK's next one.
export const RPC_LIMIT_MS = 20_000

const ONE_SHOT = /\/v1\/projects\/[^/]+\/databases\/[^/]+\/documents:(commit|batchGet)$/
const MARK = Symbol.for('bills.firestoreRequestLimit')

/** True for the URL of a transaction's reads or commit, the two requests limited here. */
export const isOneShot = (url) => ONE_SHOT.test(String(url))

/**
 * Sets the time limit on a transaction's requests made through `Xhr` (the page's XMLHttpRequest by
 * default) from now on. Answers true when it set it up, false when it did not: no XMLHttpRequest,
 * one not shaped as expected, or set up before.
 */
export function limitFirestoreRequests(Xhr = globalThis.XMLHttpRequest, ms = RPC_LIMIT_MS) {
  const proto = typeof Xhr === 'function' ? Xhr.prototype : null
  if (!proto || typeof proto.open !== 'function' || proto[MARK]) return false
  const open = proto.open
  function openWithLimit(...args) {
    const out = open.apply(this, args)
    // open(method, url[, async, …]): async unless a third argument says otherwise.
    const async = args.length < 3 || !!args[2]
    if (async && isOneShot(args[1]) && 'timeout' in this && !(this.timeout > 0)) {
      try { this.timeout = ms } catch { /* the request goes on without the limit, as before */ }
    }
    return out
  }
  try {
    Object.defineProperty(proto, MARK, { value: true })
    proto.open = openWithLimit
  } catch {
    return false
  }
  return proto.open === openWithLimit
}
