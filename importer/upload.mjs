// First-time setup importer: uploads seed/*.json into an EMPTY Firestore project.
// Run AFTER pasting your config into src/firebaseConfig.js and creating your
// login user in the Firebase console:
//
//   IMPORT_EMAIL=you@example.com npm run import
//
// It asks for your password at a hidden prompt (never on the command line).
//
// It REFUSES a project that already holds a document in templates, instances,
// properties, missions or settings: the upload sets each seed document over the
// live one with the same id, which would revert every row to the spreadsheet's
// state (paid ticks, notes and typed amounts lost, deleted rows back). To start
// over on purpose, run
//
//   npm run import -- --force
//
// at a terminal and type the confirmation phrase it shows (it includes the
// number of rows that would be overwritten). A copy of every collection is saved
// to live/backups/<date>-before-import/ first, and nothing is written if that
// copy cannot be made (or would not be faithful). The copy is a safety net to put
// things back from by hand or with help; there is no restore tool. There is no way
// to force it from a script.
//
// The logic is in importer/run.mjs and src/lib/importGuard.js (both tested);
// this file only connects them to Firebase and the terminal.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { initializeApp } from 'firebase/app'
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import {
  getFirestore, doc, writeBatch, collection, getCountFromServer, getDocs,
} from 'firebase/firestore'
import { firebaseConfig, isConfigured } from '../src/firebaseConfig.js'
import { getLogin, hasTerminal, askLine, Cancelled } from '../tools/prompt.mjs'
import { runImport } from './run.mjs'
import { addPass } from '../src/lib/writePass.js'

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: IMPORT_EMAIL=you@example.com npm run import [-- --force]\n' +
    'Imports seed/*.json into an empty project. Refuses a project that already holds data;\n' +
    '--force (at a terminal, with a typed confirmation) overrides that, after saving a copy\n' +
    'to live/backups/.\n\n' +
    'The password is typed at a hidden prompt. If your terminal is left not showing what you\n' +
    'type (for example after the process was killed), type "stty sane" and press Enter.')
  process.exit(0)
}
const unknown = args.filter((a) => a !== '--force')
if (unknown.length) {
  console.error(`Unknown option: ${unknown.join(' ')}. Only --force is accepted.`)
  process.exit(1)
}
const force = args.includes('--force')

if (!isConfigured) {
  console.error('src/firebaseConfig.js still has placeholder values. Paste your Firebase config first.')
  process.exit(1)
}

const read = (f) => JSON.parse(readFileSync(new URL(`../seed/${f}`, import.meta.url)))
const seed = { templates: read('templates.json'), instances: read('instances.json'), properties: read('properties.json') }

try {
  const { email, password } = await getLogin()
  const app = initializeApp(firebaseConfig)
  const db = getFirestore(app)
  await signInWithEmailAndPassword(getAuth(app), email, password)
  console.log(`Signed in as ${email}`)

  const backend = {
    countCollection: async (name) => (await getCountFromServer(collection(db, name))).data().count,
    readCollection: async (name) => (await getDocs(collection(db, name))).docs.map((d) => ({ id: d.id, data: d.data() })),
    commit: async (name, entries) => {
      const batch = writeBatch(db)
      for (const { id, data } of entries) batch.set(doc(db, name, id), data)
      await addPass(db, batch).commit() // the write pass: the database takes no save without it
    },
  }

  const code = await runImport({
    backend, seed, force,
    interactive: hasTerminal(),
    askPhrase: askLine,
    backupRoot: fileURLToPath(new URL('../live/backups/', import.meta.url)),
    io: { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) },
    showProgress: Boolean(process.stdout.isTTY),
  })
  process.exit(code)
} catch (err) {
  if (err instanceof Cancelled) { console.error('Cancelled. Nothing was written.'); process.exit(130) }
  console.error(`Import failed: ${err.code || err.message}`)
  process.exit(1)
}
