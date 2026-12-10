// lib/rpcTimeout: the time limit on Firestore's one-shot requests, and why it is needed. The tests
// run the real Firestore web SDK (the browser build, memory cache, network switched off so only a
// transaction's own requests go out) over a stand-in XMLHttpRequest that keeps what a browser
// keeps: a request with `timeout` set ends at that time with status 0 when no answer has come.
// The server is played by the stand-in: reads find no row, and a commit's answer never comes.
// Made-up data only.
import { describe, it, expect, afterEach } from 'vitest'
import { initializeApp, deleteApp } from '@firebase/app'
import * as fs from '../../node_modules/@firebase/firestore/dist/index.esm2017.js'
import { limitFirestoreRequests, isOneShot, RPC_LIMIT_MS } from './rpcTimeout'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const READ_AT = '2026-12-10T06:00:00.000000Z'

// A fresh stand-in XMLHttpRequest class, so each test sets its own limit (or none).
function standIn() {
  const sent = []
  class Xhr {
    constructor() { this.readyState = 0; this.status = 0; this.timeout = 0; this.responseText = ''; this.response = '' }
    open(method, url) { this.url = url; this.readyState = 1 }
    setRequestHeader() {}
    getAllResponseHeaders() { return '' }
    getResponseHeader() { return null }
    abort() {}
    finish(status, body) {
      if (this.readyState === 4) return
      clearTimeout(this.timer)
      this.readyState = 4; this.status = status
      this.responseText = this.response = body === undefined ? '' : JSON.stringify(body)
      this.onreadystatechange?.()
      if (status === 0) this.ontimeout?.()
    }
    send(body) {
      const msg = body ? JSON.parse(body) : null
      sent.push({ url: this.url, body: msg, timeout: this.timeout })
      if (this.timeout > 0) this.timer = setTimeout(() => this.finish(0), this.timeout)
      if (this.url.endsWith(':batchGet')) setTimeout(() => this.finish(200, msg.documents.map((name) => ({ missing: name, readTime: READ_AT }))), 5)
      // a commit: the answer never comes
    }
  }
  return { Xhr, sent }
}

let app = null
let n = 0
async function start(Xhr) {
  globalThis.XMLHttpRequest = Xhr
  app = initializeApp({ projectId: 'demo-bills', apiKey: 'demo' }, `rpc-${++n}`)
  const db = fs.initializeFirestore(app, { localCache: fs.memoryLocalCache() })
  fs.connectFirestoreEmulator(db, 'localhost', 8080)
  await fs.disableNetwork(db)
  return db
}
afterEach(async () => {
  // terminate waits behind the queue too, so a frozen instance is left as it is
  if (app) await Promise.race([deleteApp(app), sleep(200)])
  app = null
  delete globalThis.XMLHttpRequest
})

// Starts a Save-like transaction (read a row, write it if missing), then, once its commit is out,
// writes another document and watches for that write's local copy.
async function commitOutThenOtherWrite(db, sent) {
  const seen = []
  fs.onSnapshot(fs.doc(db, 'instances', 'other'), (s) => seen.push(s.exists()))
  await sleep(50)
  let ended = null
  fs.runTransaction(db, async (tx) => {
    const ref = fs.doc(db, 'instances', 'phone_2026-10')
    if (!(await tx.get(ref)).exists()) tx.set(ref, { templateKey: 'phone', amount: -61 })
  }).then(() => { ended = 'ok' }, (e) => { ended = e.code })
  for (let i = 0; i < 100 && !sent.some((r) => r.url.endsWith(':commit')); i++) await sleep(10)
  expect(sent.filter((r) => r.url.endsWith(':commit'))).toHaveLength(1)
  fs.setDoc(fs.doc(db, 'instances', 'other'), { templateKey: 'water', amount: -20 })
  // and another bill's Past months Save, a transaction of its own
  fs.runTransaction(db, async (tx) => { await tx.get(fs.doc(db, 'instances', 'water_2026-10')) }).catch(() => {})
  const otherRead = () => sent.some((r) => r.url.endsWith(':batchGet') && r.body.documents.some((d) => d.endsWith('/water_2026-10')))
  return { seen, ended: () => ended, otherRead }
}

describe('a commit whose answer never comes', () => {
  it('without the limit, it holds up the whole SDK: another document\'s write is not even applied on this phone, another bill\'s transaction sends nothing, and switching the network on waits too', async () => {
    const { Xhr, sent } = standIn()
    const db = await start(Xhr)
    const { seen, ended, otherRead } = await commitOutThenOtherWrite(db, sent)
    let on = false
    fs.enableNetwork(db).then(() => { on = true })
    await sleep(1500)
    expect(seen).toEqual([false])
    expect(on).toBe(false)
    expect(otherRead()).toBe(false)   // the other bill's Save never even sends its read
    expect(ended()).toBe(null)
  })

  it('with the limit, the commit ends at the limit, the other write is applied, the other transaction reads, the network switches on, and the SDK tries again from fresh reads', async () => {
    const { Xhr, sent } = standIn()
    expect(limitFirestoreRequests(Xhr, 300)).toBe(true)
    const db = await start(Xhr)
    const { seen, ended, otherRead } = await commitOutThenOtherWrite(db, sent)
    await sleep(100)
    expect(seen).toEqual([false])       // still waiting on the commit, as the SDK does
    let on = false
    fs.enableNetwork(db).then(() => { on = true })
    await sleep(400)
    expect(seen).toEqual([false, true]) // the commit ended at 300 ms and the queue went on
    expect(otherRead()).toBe(true)
    expect(on).toBe(true)
    // The next try reads again before it commits again.
    // The Save's own requests: its reads of the row, and its commits.
    const phoneSent = () => sent.filter((r) => JSON.stringify(r.body).includes('/phone_2026-10'))
    for (let i = 0; i < 400 && phoneSent().filter((r) => r.url.endsWith(':commit')).length < 2; i++) await sleep(10)
    const order = phoneSent().map((r) => r.url.split(':').pop())
    expect(order.slice(0, 4)).toEqual(['batchGet', 'commit', 'batchGet', 'commit'])
    // Every commit carries what its read found: a set after a missing read must still find none,
    // so a try after a commit that did land cannot write the row again.
    for (const c of phoneSent().filter((r) => r.url.endsWith(':commit'))) {
      expect(c.body.writes).toHaveLength(1)
      expect(c.body.writes[0].currentDocument).toEqual({ exists: false })
    }
    expect(ended()).toBe(null)          // the SDK is still trying; the app's own 30 s ends its wait
  }, 10_000)
})

describe('which requests are limited, and nothing else changes', () => {
  const base = 'https://firestore.googleapis.com/v1/projects/demo-bills/databases/(default)/documents'
  const COMMIT = `${base}:commit`
  const STREAM = 'https://firestore.googleapis.com/google.firestore.v1.Firestore/Write/channel?VER=8&RID=1'
  // A plain stand-in that records how open was called.
  const plain = () => {
    const calls = []
    class Xhr {
      constructor() { this.timeout = 0 }
      open(...args) { calls.push(args); return 'opened' }
    }
    return { Xhr, calls }
  }

  it('a transaction\'s reads and commit, and nothing else', () => {
    expect(isOneShot(COMMIT)).toBe(true)
    expect(isOneShot(`${base}:batchGet`)).toBe(true)
    for (const url of [STREAM, 'https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel?VER=8',
      `${base}:runQuery`, `${base}:runAggregationQuery`, `${base}:beginTransaction`, `${base}:rollback`, `${base}:commit/x`,
      'https://example.com/v1/other', undefined, null]) expect(isOneShot(url)).toBe(false)
  })
  it('sets 20 s at open on those, once however often it is set up', () => {
    const { Xhr } = plain()
    expect(limitFirestoreRequests(Xhr)).toBe(true)
    expect(limitFirestoreRequests(Xhr)).toBe(false)
    const a = new Xhr(); a.open('POST', COMMIT)
    expect(RPC_LIMIT_MS).toBe(20_000)
    expect(a.timeout).toBe(20_000)
  })
  it('any other request is opened exactly as before: the same arguments, however many, the same answer, no timeout', () => {
    const { Xhr, calls } = plain()
    limitFirestoreRequests(Xhr)
    const b = new Xhr()
    expect(b.open('POST', STREAM)).toBe('opened')
    const c = new Xhr()
    expect(c.open('GET', 'https://example.com/x', true, 'user', 'pass')).toBe('opened')
    expect(calls).toEqual([['POST', STREAM], ['GET', 'https://example.com/x', true, 'user', 'pass']])
    expect(b.timeout).toBe(0)
    expect(c.timeout).toBe(0)
  })
  it('a commit request also opens with the same arguments and answer', () => {
    const { Xhr, calls } = plain()
    limitFirestoreRequests(Xhr)
    expect(new Xhr().open('POST', COMMIT, true)).toBe('opened')
    expect(calls).toEqual([['POST', COMMIT, true]])
  })
  it('a request that already has a timeout keeps its own', () => {
    const { Xhr } = plain()
    limitFirestoreRequests(Xhr)
    const a = new Xhr(); a.timeout = 5000; a.open('POST', COMMIT)
    expect(a.timeout).toBe(5000)
  })
  it('a synchronous request is left alone (a browser throws on a timeout for one)', () => {
    class Xhr {
      constructor() { this._t = 0; this.sync = false }
      get timeout() { return this._t }
      set timeout(v) { if (this.sync) throw new Error('InvalidAccessError'); this._t = v }
      open(m, u, async) { this.sync = async === false }
    }
    limitFirestoreRequests(Xhr)
    const a = new Xhr()
    expect(() => a.open('POST', COMMIT, false)).not.toThrow()
    expect(a.timeout).toBe(0)
  })
  it('a timeout the request refuses: the request is opened all the same, without it', () => {
    class Xhr {
      get timeout() { return 0 }
      set timeout(v) { throw new Error('no timeout here') }
      open() { return 'opened' }
    }
    limitFirestoreRequests(Xhr)
    expect(new Xhr().open('POST', COMMIT)).toBe('opened')
  })
  it('a request with no timeout at all (an older or different XMLHttpRequest) is opened as before', () => {
    class Xhr { open() { return 'opened' } }
    limitFirestoreRequests(Xhr)
    const a = new Xhr()
    expect(a.open('POST', COMMIT)).toBe('opened')
    expect('timeout' in a).toBe(false)
  })
  it('open throwing throws the same, as before', () => {
    const boom = new Error('bad url')
    class Xhr { constructor() { this.timeout = 0 } open() { throw boom } }
    limitFirestoreRequests(Xhr)
    expect(() => new Xhr().open('POST', COMMIT)).toThrow(boom)
  })
  it('no XMLHttpRequest, or one not shaped as expected: nothing set up, nothing thrown', () => {
    const was = globalThis.XMLHttpRequest
    delete globalThis.XMLHttpRequest
    expect(limitFirestoreRequests()).toBe(false)
    if (was) globalThis.XMLHttpRequest = was
    expect(limitFirestoreRequests(undefined)).toBe(false)
    expect(limitFirestoreRequests({})).toBe(false)
    expect(limitFirestoreRequests(function NoOpen() {})).toBe(false)
    class Frozen { open() { return 'opened' } }
    Object.freeze(Frozen.prototype)
    expect(limitFirestoreRequests(Frozen)).toBe(false)
    expect(new Frozen().open()).toBe('opened')
    class Fixed {}
    Object.defineProperty(Fixed.prototype, 'open', { value: () => 'opened', writable: false })
    expect(limitFirestoreRequests(Fixed)).toBe(false)
    expect(new Fixed().open()).toBe('opened')
  })
})
