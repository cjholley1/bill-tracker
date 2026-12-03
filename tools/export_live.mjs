// Read-only snapshot of the LIVE Firestore data into ./live/ (gitignored).
// Nothing is ever written to Firestore by this script.
//
//   IMPORT_EMAIL=you@example.com IMPORT_PASSWORD=yourpassword npm run export
//
// Run this whenever the assistant needs to see the current state of your data.
import { mkdirSync, writeFileSync } from 'node:fs'
import { initializeApp } from 'firebase/app'
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, collection, getDocs, doc, getDoc } from 'firebase/firestore'
import { firebaseConfig, isConfigured } from '../src/firebaseConfig.js'

if (!isConfigured) {
  console.error('src/firebaseConfig.js is not configured.')
  process.exit(1)
}
const email = process.env.IMPORT_EMAIL
const password = process.env.IMPORT_PASSWORD
if (!email || !password) {
  console.error('Set IMPORT_EMAIL and IMPORT_PASSWORD (your app login).')
  process.exit(1)
}

const app = initializeApp(firebaseConfig)
const db = getFirestore(app)
await signInWithEmailAndPassword(getAuth(app), email, password)
console.log(`Signed in as ${email} (read-only)`)

const outDir = new URL('../live/', import.meta.url)
mkdirSync(outDir, { recursive: true })

async function dumpCollection(name) {
  const snap = await getDocs(collection(db, name))
  const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
  writeFileSync(new URL(`${name}.json`, outDir), JSON.stringify(rows, null, 1))
  return rows
}

const templates = await dumpCollection('templates')
const instances = await dumpCollection('instances')
const properties = await dumpCollection('properties')

const settings = {}
for (const key of ['plan', 'prefs']) {
  const s = await getDoc(doc(db, 'settings', key))
  if (s.exists()) settings[key] = s.data()
}
writeFileSync(new URL('settings.json', outDir), JSON.stringify(settings, null, 1))

// quick orientation so the export is self-describing
const active = templates.filter((t) => t.active).length
const years = [...new Set(instances.map((i) => i.year))].sort()
const now = new Date()
const thisMonth = instances.filter((i) => i.year === now.getFullYear() && i.month === now.getMonth() + 1)
const zeroTemplates = templates.filter((t) => t.active && !t.amount).length
const badSign = instances.filter((i) => i.type === 'Expense' && i.amount > 0).length

console.log(`
  templates   ${templates.length} (${active} active, ${zeroTemplates} active with no amount)
  instances   ${instances.length}  years ${years[0]}-${years[years.length - 1]}
  properties  ${properties.length}
  this month  ${thisMonth.length} rows, ${thisMonth.filter((i) => i.paid).length} paid
  sign check  ${badSign} expense rows stored positive
  written to  live/  (gitignored)
`)
process.exit(0)
