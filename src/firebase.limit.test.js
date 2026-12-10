// src/firebase.js sets the time limit on Firestore's one-shot requests (lib/rpcTimeout) before
// Firestore is started, so the first transaction already has it. Made-up config only.
import { it, expect, vi } from 'vitest'

const order = vi.hoisted(() => [])
vi.mock('./firebaseConfig', () => ({ firebaseConfig: { apiKey: 'demo', projectId: 'demo-bills' }, isConfigured: true }))
vi.mock('firebase/app', () => ({ initializeApp: () => { order.push('app'); return {} } }))
vi.mock('firebase/auth', () => ({ getAuth: () => ({}) }))
vi.mock('firebase/firestore', () => ({
  initializeFirestore: () => { order.push(`firestore (limit set: ${!!XMLHttpRequest.prototype[Symbol.for('bills.firestoreRequestLimit')]})`); return {} },
  persistentLocalCache: () => ({}),
  persistentMultipleTabManager: () => ({}),
}))

it('sets the limit before Firestore starts, on a commit request and not on a stream', async () => {
  class Xhr { constructor() { this.timeout = 0 } open() {} }
  globalThis.XMLHttpRequest = Xhr
  await import('./firebase')
  expect(order).toEqual(['app', 'firestore (limit set: true)'])
  const commit = new Xhr(); commit.open('POST', 'https://firestore.googleapis.com/v1/projects/demo-bills/databases/(default)/documents:commit')
  const stream = new Xhr(); stream.open('POST', 'https://firestore.googleapis.com/google.firestore.v1.Firestore/Write/channel?VER=8')
  expect(commit.timeout).toBe(20_000)
  expect(stream.timeout).toBe(0)
  delete globalThis.XMLHttpRequest
})
