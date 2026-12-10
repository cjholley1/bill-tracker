import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
} from 'firebase/firestore'
import { firebaseConfig, isConfigured } from './firebaseConfig'
import { limitFirestoreRequests } from './lib/rpcTimeout'

let app = null
let auth = null
let db = null

if (isConfigured) {
  // Before Firestore sends anything: a transaction's requests end at 20 s, so a lost answer to a
  // commit cannot hold up every later save (lib/rpcTimeout).
  limitFirestoreRequests()
  app = initializeApp(firebaseConfig)
  auth = getAuth(app)
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  })
}

export { app, auth, db, isConfigured }
