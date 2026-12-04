// Read-only snapshot of the LIVE Firestore data into ./live/ (gitignored).
// Nothing is ever written to Firestore by this script.
//
//   IMPORT_EMAIL=you@example.com npm run export
//
// It asks for your password at a hidden prompt (never on the command line).
//
// Everything is read first; only then are files written, through
// tools/snapshot.mjs. The snapshot that was in live/ is kept in
// live/previous/<date>/ (so a bad run can never cost you the last good one),
// and live/expectations.json is never touched.
//
// Run this whenever the assistant needs to see the current state of your data.
import { fileURLToPath } from 'node:url'
import { initializeApp } from 'firebase/app'
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, collection, getDocs, doc, getDoc } from 'firebase/firestore'
import { firebaseConfig, isConfigured } from '../src/firebaseConfig.js'
import { getLogin } from './prompt.mjs'
import { publishSnapshot, SnapshotError } from './snapshot.mjs'
import { stampName } from '../src/lib/importGuard.js'
import { inspectDocs, flattenDocs, lossyPolicy, exportOutcome } from '../src/lib/docCopy.js'

if (!isConfigured) {
  console.error('src/firebaseConfig.js is not configured.')
  process.exit(1)
}
const { email, password } = await getLogin()

const app = initializeApp(firebaseConfig)
const db = getFirestore(app)
await signInWithEmailAndPassword(getAuth(app), email, password)
console.log(`Signed in as ${email} (read-only)`)

async function dumpCollection(name) {
  const snap = await getDocs(collection(db, name))
  return snap.docs.map((d) => ({ id: d.id, data: d.data() }))
}

// Read everything before touching the disk, so a failure here changes nothing.
const raw = {
  templates: await dumpCollection('templates'),
  instances: await dumpCollection('instances'),
  properties: await dumpCollection('properties'),
}

const settings = {}
for (const key of ['plan', 'prefs']) {
  const s = await getDoc(doc(db, 'settings', key))
  if (s.exists()) settings[key] = s.data()
}

// The snapshot is plain JSON that the tests read. The export must never be the
// reason there is no snapshot, so a value plain JSON cannot hold (a Timestamp,
// NaN, ...) is saved flattened and reported LAST, with exit code 3.
// A document with its own "id" field cannot be recorded faithfully in this file
// shape (the document id and the field share one key); it is reported the same way.
const changes = [], ownId = []
const settingsDocs = Object.entries(settings).map(([id, data]) => ({ id, data }))
const flatRaw = {}
for (const [name, docs] of Object.entries({ ...raw, settings: settingsDocs })) {
  const f = flattenDocs(name, docs)
  flatRaw[name] = f.docs
  changes.push(...f.changes)
  if (name !== 'settings') ownId.push(...inspectDocs(name, docs).ownId)   // settings.json keeps each document under its own key
}
const policy = lossyPolicy('export', changes)   // 'save-and-warn' for the export, never 'stop'
const flat = (docs) => docs.map((d) => ({ id: d.id, ...d.data }))
const templates = flat(flatRaw.templates)
const instances = flat(flatRaw.instances)
const properties = flat(flatRaw.properties)
const settingsOut = Object.fromEntries(flatRaw.settings.map((d) => [d.id, d.data]))

const liveDir = fileURLToPath(new URL('../live/', import.meta.url))
let published
try {
  published = publishSnapshot({
    dir: liveDir,
    stamp: stampName(new Date()),
    files: {
      'templates.json': JSON.stringify(templates, null, 1),
      'instances.json': JSON.stringify(instances, null, 1),
      'properties.json': JSON.stringify(properties, null, 1),
      'settings.json': JSON.stringify(settingsOut, null, 1),
    },
  })
} catch (e) {
  if (e instanceof SnapshotError) { console.error(e.message); process.exit(1) }
  throw e
}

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
  previous    ${published.archive ? published.archive : '(none: live/ had no snapshot)'}
`)
// Last thing on screen: anything that was not saved exactly as it is.
const outcome = exportOutcome({ changes, ownId })
if (policy.action === 'stop') throw new Error('Internal error: the export must save, not stop.')
if (outcome.exitCode) console.error(outcome.message)
process.exit(outcome.exitCode)
