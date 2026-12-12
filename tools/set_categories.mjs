// Writes the household's own category groups into the PRIVATE database, at
// settings/categories. DRY RUN unless you pass --apply.
//
//   IMPORT_EMAIL=you@example.com node tools/set_categories.mjs      (asks for the password at a hidden prompt)
//   ... same, plus --apply                                   <- the only thing that writes
//
// The groups are read from private/categories.json (gitignored), shaped like:
//
//   { "groups": [ { "name": "Elm Street", "emoji": "🏡", "rental": true },
//                 { "name": "Home",       "emoji": "🏠", "rental": false } ] }
//
// Order in the file is the order on screen. `rental` decides whether the group
// counts as rental income in Trends and Projections. Names of real places
// belong in that file and in the database, never in this repo.
import { readFileSync, existsSync } from 'node:fs'
import { initializeApp } from 'firebase/app'
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, doc, getDoc, writeBatch } from 'firebase/firestore'
import { firebaseConfig, isConfigured } from '../src/firebaseConfig.js'
import { resolveGroups } from '../src/lib/status.js'
import { addPass } from '../src/lib/writePass.js'
import { getLogin } from './prompt.mjs'

const KNOWN = ['--apply', '--help', '-h']
const argv = process.argv.slice(2)
const unknown = argv.filter((a) => !KNOWN.includes(a))
if (unknown.length) { console.error(`Unknown option(s): ${unknown.join(' ')}`); process.exit(1) }
if (argv.includes('--help') || argv.includes('-h')) {
  console.log('node tools/set_categories.mjs            dry run\nnode tools/set_categories.mjs --apply    write settings/categories')
  process.exit(0)
}
const APPLY = argv.includes('--apply')

if (!isConfigured) { console.error('src/firebaseConfig.js is not configured.'); process.exit(1) }
const file = new URL('../private/categories.json', import.meta.url)
if (!existsSync(file)) { console.error('private/categories.json not found (it is gitignored; create it first).'); process.exit(1) }
const wanted = JSON.parse(readFileSync(file, 'utf8'))

// Validate with the app's own resolver, so what is written is exactly what the
// app will show. Anything it would drop (blank or reserved names, duplicates)
// stops the run instead of being written and silently ignored.
const groups = resolveGroups({ config: wanted })
if (!Array.isArray(wanted.groups) || groups.length !== wanted.groups.length) {
  console.error(`private/categories.json has ${wanted.groups?.length ?? 0} groups but only ${groups.length} are usable. ` +
    'Check for blank names, duplicates, or names that clash with a built-in category.')
  process.exit(1)
}

const { email, password } = await getLogin()

const app = initializeApp(firebaseConfig)
const db = getFirestore(app)
await signInWithEmailAndPassword(getAuth(app), email, password)

const ref = doc(db, 'settings', 'categories')
const before = await getDoc(ref)
const show = (list) => list.map((g) => `    ${g.emoji} ${g.name}${g.rental ? '  (rental)' : ''}`).join('\n') || '    (none)'

console.log(`\n  settings/categories now:\n${before.exists() ? show(resolveGroups({ config: before.data() })) : '    (document does not exist)'}`)
console.log(`\n  will become:\n${show(groups)}\n`)

if (!APPLY) { console.log('  DRY RUN -- nothing written. Re-run with --apply.\n'); process.exit(0) }

// With the write pass (src/lib/writePass.js): the database takes no save without it.
await addPass(db, writeBatch(db).set(ref, { groups })).commit()
const after = await getDoc(ref)
const ok = JSON.stringify(after.data()?.groups) === JSON.stringify(groups)
console.log(ok ? `  ✅ written and read back: ${groups.length} groups\n` : '  ❌ read-back does not match what was written\n')
process.exit(ok ? 0 : 1)
