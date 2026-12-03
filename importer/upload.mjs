// One-time seed importer: uploads seed/*.json into Firestore.
// Run AFTER pasting your config into src/firebaseConfig.js and creating your
// login user in the Firebase console:
//
//   IMPORT_EMAIL=you@example.com IMPORT_PASSWORD=yourpassword npm run import
//
// Idempotent: doc IDs are deterministic, re-running overwrites the same docs.
import { readFileSync } from 'node:fs'
import { initializeApp } from 'firebase/app'
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, doc, writeBatch } from 'firebase/firestore'
import { firebaseConfig, isConfigured } from '../src/firebaseConfig.js'

if (!isConfigured) {
  console.error('src/firebaseConfig.js still has placeholder values. Paste your Firebase config first.')
  process.exit(1)
}
const email = process.env.IMPORT_EMAIL
const password = process.env.IMPORT_PASSWORD
if (!email || !password) {
  console.error('Set IMPORT_EMAIL and IMPORT_PASSWORD env vars (your app login).')
  process.exit(1)
}

const read = (f) => JSON.parse(readFileSync(new URL(`../seed/${f}`, import.meta.url)))
const templates = read('templates.json')
const instances = read('instances.json')
const properties = read('properties.json')

const app = initializeApp(firebaseConfig)
const db = getFirestore(app)
await signInWithEmailAndPassword(getAuth(app), email, password)
console.log(`Signed in as ${email}`)

const pad2 = (n) => String(n).padStart(2, '0')
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')

async function batchWrite(items, build) {
  let batch = writeBatch(db), n = 0, total = 0
  for (const item of items) {
    const [ref, data] = build(item)
    batch.set(ref, data)
    if (++n === 450) { await batch.commit(); total += n; process.stdout.write(`  ${total}\r`); batch = writeBatch(db); n = 0 }
  }
  if (n) { await batch.commit(); total += n }
  return total
}

console.log('Uploading templates…')
let count = await batchWrite(templates, (t) => [doc(db, 'templates', t.key), t])
console.log(`  ${count} templates`)

console.log('Uploading instances (this takes a minute)…')
count = await batchWrite(instances, (i) => [
  doc(db, 'instances', `${i.templateKey}_${i.year}-${pad2(i.month)}`), i,
])
console.log(`  ${count} instances`)

console.log('Uploading properties…')
count = await batchWrite(properties, (p) => [doc(db, 'properties', slug(p.name)), p])
console.log(`  ${count} properties`)

console.log('✅ Import complete.')
process.exit(0)
