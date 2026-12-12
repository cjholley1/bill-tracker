// Repair planner for the LIVE data. DRY RUN unless you pass --apply.
//
//   IMPORT_EMAIL=you@example.com node tools/repair_plan.mjs      (asks for the password at a hidden prompt)
//   ... same, plus --apply                                   <- the only thing that writes
//
// This runs against real money, so the default is always "look, don't touch":
// it reads templates + instances, prints a before/after plan, and exits without
// writing a single byte. Read the plan, then re-run with --apply.
//
// What it plans:
//   1. Active templates sitting at $0 get a default copied from their own most
//      recent non-zero month (one-off templates are meant to be $0, so skipped).
//   2. $0 rows in the CURRENT month and later get that repaired amount.
//   3. Expense rows stored positive / Income rows stored negative are reported
//      individually. These are almost always paid rows in closed months, which
//      rule 4 protects, so they are REPORT ONLY unless you also pass --fix-signs.
//
// Never touched, in any mode: anything paid, anything with notes, anything the
// user has edited (userOverride), anything in a past month, any dormant
// template's rows, and hand-added one-offs.
import { initializeApp } from 'firebase/app'
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, collection, getDocs, doc, writeBatch } from 'firebase/firestore'
import { firebaseConfig, isConfigured } from '../src/firebaseConfig.js'
import { fmtCents } from '../src/lib/money.js'
import { MONTHS, cmpMonth } from '../src/lib/dates.js'
import { addPass } from '../src/lib/writePass.js'
import { getLogin } from './prompt.mjs'

// ---------------------------------------------------------------- arguments
const KNOWN = ['--apply', '--fix-signs', '--help', '-h']
const argv = process.argv.slice(2)
const unknown = argv.filter((a) => !KNOWN.includes(a))
if (unknown.length) {
  console.error(`Unknown option(s): ${unknown.join(' ')}\nRun with --help.`)
  process.exit(1)
}
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`
  repair_plan.mjs -- plan (and optionally commit) repairs to the live data.

    node tools/repair_plan.mjs                 dry run, writes nothing (default)
    node tools/repair_plan.mjs --apply         commit the plan
    node tools/repair_plan.mjs --apply --fix-signs
                                               also flip wrong-signed rows that
                                               are otherwise protected (paid /
                                               past month). Opt-in on purpose.

  Env: IMPORT_EMAIL (your app login email). The password is asked for at a hidden prompt.
`)
  process.exit(0)
}
const APPLY = argv.includes('--apply')
const FIX_SIGNS = argv.includes('--fix-signs')

if (!isConfigured) {
  console.error('src/firebaseConfig.js is not configured.')
  process.exit(1)
}
const { email, password } = await getLogin()

// ------------------------------------------------------------------ helpers
// Duplicated rather than imported: src/lib/frequency.js and DataContext.jsx use
// Vite-style extensionless imports / JSX, so plain Node cannot load them. Keep
// these two in step with their originals.
const isAdhoc = (id) => /_x\d+$/.test(id || '')
function signed(type, amount) {
  const n = Number(amount) || 0
  if (type === 'Expense') return -Math.abs(n)
  if (type === 'Income' || type === 'Balance') return Math.abs(n)
  return n // Transfer may legitimately be either direction
}

const usd = (n) => (n < 0 ? '-' : '') + fmtCents(n)
const cell = (s, w) => {
  const v = String(s ?? '')
  return (v.length > w ? v.slice(0, w - 1) + '…' : v).padEnd(w)
}
const right = (s, w) => String(s ?? '').padStart(w)
const mLabel = (y, m) => `${MONTHS[m - 1]} ${y}`
const monthIdx = (y, m) => y * 12 + (m - 1)
const hasNotes = (i) => !!(i.notes && String(i.notes).trim())
const rule = (ch = '─') => ch.repeat(96)
const sum = (rows, pick) => rows.reduce((a, r) => a + pick(r), 0)

// ----------------------------------------------------------------- read live
const app = initializeApp(firebaseConfig)
const db = getFirestore(app)
try {
  await signInWithEmailAndPassword(getAuth(app), email, password)
} catch (e) {
  console.error(`Sign-in failed: ${e?.code || e?.message || e}`)
  process.exit(1)
}

const load = async (name) => {
  const snap = await getDocs(collection(db, name))
  return snap.docs.map((d) => ({ ...d.data(), id: d.id }))
}
const templates = await load('templates')
const instances = await load('instances')

const now = new Date()
const TY = now.getFullYear()
const TM = now.getMonth() + 1
const isPast = (i) => cmpMonth(i.year, i.month, TY, TM) < 0

const tByKey = new Map(templates.map((t) => [t.key, t]))
const activeCount = templates.filter((t) => t.active).length
const years = [...new Set(instances.map((i) => i.year))].sort((a, b) => a - b)
const span = years.length ? `${years[0]}–${years[years.length - 1]}` : 'no data'

console.log(`
${rule('═')}
  BILL TRACKER  ·  REPAIR PLAN                                    ${APPLY ? '*** APPLY -- THIS WILL WRITE ***' : 'DRY RUN'}
  project ${firebaseConfig.projectId}   signed in as ${email}
${rule('═')}

  templates   ${templates.length}  (${activeCount} active, ${templates.length - activeCount} dormant)
  instances   ${instances.length}  spanning ${span}
  today       ${mLabel(TY, TM)}  — this month and later may be changed, everything earlier is history
`)

// ---------------------------------------------- 1. template default amounts
// "History" is the template's own non-zero months at or before now. Hand-added
// one-offs are excluded: an extra charge is not a representative default.
const histByKey = new Map()
for (const i of instances) {
  if (!i.amount || isAdhoc(i.id)) continue
  if (cmpMonth(i.year, i.month, TY, TM) > 0) continue
  if (!histByKey.has(i.templateKey)) histByKey.set(i.templateKey, [])
  histByKey.get(i.templateKey).push(i)
}
for (const arr of histByKey.values()) {
  arr.sort((a, b) => monthIdx(b.year, b.month) - monthIdx(a.year, a.month) || (b.seq ?? 1) - (a.seq ?? 1))
}

const templateFixes = []
const noHistory = []
const skippedOneoff = []
for (const t of templates) {
  if (!t.active || t.amount) continue
  if ((t.frequency || 'monthly') === 'oneoff') { skippedOneoff.push(t); continue }
  const src = (histByKey.get(t.key) || [])[0]
  if (!src) { noHistory.push(t); continue }
  templateFixes.push({
    t,
    before: Number(t.amount) || 0,
    after: signed(t.type, src.amount),
    src,
    ageMonths: monthIdx(TY, TM) - monthIdx(src.year, src.month),
  })
}
templateFixes.sort((a, b) => a.t.name.localeCompare(b.t.name))

console.log(rule() + `\n  1. ACTIVE TEMPLATES WITH NO DEFAULT AMOUNT\n` + rule())
if (!templateFixes.length) {
  console.log('  none — every active template already carries an amount.\n')
} else {
  console.log(`  ${cell('BILL', 40)}${cell('TYPE', 10)}${right('NOW', 10)}    ${right('PROPOSED', 12)}  ${cell('COPIED FROM', 11)}`)
  for (const f of templateFixes) {
    const stale = f.ageMonths > 12 ? `  ⚠ ${f.ageMonths} months old` : ''
    console.log(`  ${cell(f.t.name, 40)}${cell(f.t.type, 10)}${right(usd(f.before), 10)} →  ${right(usd(f.after), 12)}  ${cell(mLabel(f.src.year, f.src.month), 11)}${stale}`)
  }
  const exp = sum(templateFixes.filter((f) => f.after < 0), (f) => f.after)
  const inc = sum(templateFixes.filter((f) => f.after > 0), (f) => f.after)
  console.log(`  ${'-'.repeat(94)}`)
  console.log(`  ${cell(`${templateFixes.length} templates`, 40)}${cell('', 10)}${right(usd(0), 10)} →  ${right(usd(exp + inc), 12)}   (out ${usd(exp)} / in ${usd(inc)})`)
  const staleN = templateFixes.filter((f) => f.ageMonths > 12).length
  if (staleN) console.log(`  ⚠ ${staleN} proposal(s) copied from more than a year ago — eyeball those before applying.`)
  console.log('')
}
if (noHistory.length) {
  console.log(`  no history to copy from, left at $0 (${noHistory.length}) — these need a number typed by hand:`)
  for (const t of noHistory) console.log(`    · ${cell(t.name, 40)} ${t.type}`)
  console.log('')
}
if (skippedOneoff.length) {
  console.log(`  skipped, one-off by design (${skippedOneoff.length}): ${skippedOneoff.map((t) => t.name).join(', ')}\n`)
}

// The amount each active template SHOULD have once section 1 is applied.
const repaired = new Map()
for (const t of templates) {
  if (t.active && t.amount) repaired.set(t.key, signed(t.type, t.amount))
}
for (const f of templateFixes) repaired.set(f.t.key, f.after)

// ------------------------------------- 2. $0 rows this month and every later
const instanceFixes = []
const blocked = { past: 0, paid: 0, notes: 0, override: 0, dormant: 0, adhoc: 0, orphan: 0, noDefault: 0 }
for (const i of instances) {
  if (i.amount) continue
  if (isPast(i)) { blocked.past++; continue }
  if (isAdhoc(i.id)) { blocked.adhoc++; continue }
  const t = tByKey.get(i.templateKey)
  if (!t) { blocked.orphan++; continue }
  if (!t.active) { blocked.dormant++; continue }
  if (i.paid) { blocked.paid++; continue }
  if (hasNotes(i)) { blocked.notes++; continue }
  if (i.userOverride) { blocked.override++; continue }
  const dflt = repaired.get(t.key)
  if (!dflt) { blocked.noDefault++; continue }
  // Sign by the ROW's own type, not the template's: the two can disagree if a
  // template changed type after the row was written, and the row is what the
  // month totals read.
  instanceFixes.push({ i, before: Number(i.amount) || 0, after: signed(i.type || t.type, dflt) })
}
instanceFixes.sort((a, b) =>
  monthIdx(a.i.year, a.i.month) - monthIdx(b.i.year, b.i.month) || String(a.i.name).localeCompare(String(b.i.name)))

console.log(rule() + `\n  2. $0 ROWS IN ${mLabel(TY, TM)} AND LATER\n` + rule())
if (!instanceFixes.length) {
  console.log('  none — no eligible $0 rows to fill.\n')
} else {
  let month = null
  let monthRows = []
  const flushMonth = () => {
    if (!monthRows.length) return
    const net = sum(monthRows, (f) => f.after)
    console.log(`  ${cell(`${monthRows.length} rows`, 46)}${right(usd(0), 10)} →  ${right(usd(net), 12)}  month net effect`)
  }
  for (const f of instanceFixes) {
    const k = monthIdx(f.i.year, f.i.month)
    if (k !== month) {
      flushMonth()
      monthRows = []
      month = k
      console.log(`\n  ${mLabel(f.i.year, f.i.month)}`)
    }
    monthRows.push(f)
    console.log(`    ${cell(f.i.name, 44)}${right(usd(f.before), 10)} →  ${right(usd(f.after), 12)}  ${f.i.autopay ? 'autopay' : ''}`)
  }
  flushMonth()
  const exp = sum(instanceFixes.filter((f) => f.after < 0), (f) => f.after)
  const inc = sum(instanceFixes.filter((f) => f.after > 0), (f) => f.after)
  const months = new Set(instanceFixes.map((f) => monthIdx(f.i.year, f.i.month))).size
  console.log(`\n  ${'-'.repeat(94)}`)
  console.log(`  TOTAL ${instanceFixes.length} rows across ${months} month(s):  ${usd(0)} → ${usd(exp + inc)}   (out ${usd(exp)} / in ${usd(inc)})\n`)
}
console.log(`  $0 rows left alone: ${blocked.past} in past months, ${blocked.paid} paid, ${blocked.notes} with notes, ` +
  `${blocked.override} hand-edited, ${blocked.dormant} on dormant templates, ${blocked.adhoc} one-offs, ` +
  `${blocked.orphan} orphaned, ${blocked.noDefault} whose template has no amount to copy.\n`)

// ------------------------------------------------------- 3. wrong-signed rows
const signFixes = []
for (const i of instances) {
  // A credit (refund) is stored as a POSITIVE expense on purpose -- see addAdhoc.
  // Flipping one would turn money back into money out.
  if (i.isCredit) continue
  const amt = Number(i.amount) || 0
  const bad = (i.type === 'Expense' && amt > 0) || (i.type === 'Income' && amt < 0)
  if (!bad) continue
  const t = tByKey.get(i.templateKey)
  const locks = []
  if (i.paid) locks.push('paid')
  if (hasNotes(i)) locks.push('notes')
  if (i.userOverride) locks.push('edited')
  if (isPast(i)) locks.push('past month')
  if (t && !t.active) locks.push('dormant')
  signFixes.push({ i, before: amt, after: signed(i.type, amt), locks })
}
signFixes.sort((a, b) => monthIdx(a.i.year, a.i.month) - monthIdx(b.i.year, b.i.month))
const signFree = signFixes.filter((f) => !f.locks.length)
const signLocked = signFixes.filter((f) => f.locks.length)

console.log(rule() + `\n  3. ROWS STORED WITH THE WRONG SIGN\n` + rule())
if (!signFixes.length) {
  console.log('  none — every expense is negative and every income positive.\n')
} else {
  console.log(`  ${cell('BILL', 40)}${cell('MONTH', 10)}${cell('TYPE', 9)}${right('STORED', 10)}    ${right('SHOULD BE', 11)}`)
  for (const f of signFixes) {
    const tag = f.locks.length ? `  protected: ${f.locks.join(', ')}` : '  ← will fix'
    console.log(`  ${cell(f.i.name, 40)}${cell(mLabel(f.i.year, f.i.month), 10)}${cell(f.i.type, 9)}${right(usd(f.before), 10)} →  ${right(usd(f.after), 11)}${tag}`)
  }
  const swing = sum(signFixes, (f) => f.after - f.before)
  console.log(`  ${'-'.repeat(94)}`)
  console.log(`  ${signFixes.length} row(s), ${swing >= 0 ? '+' : '-'}${fmtCents(swing)} total correction to the affected months.`)
  console.log(`  ${signFree.length} unprotected (included in the plan), ${signLocked.length} protected by rule 4.`)
  if (signLocked.length && !FIX_SIGNS) {
    console.log('  The protected ones are REPORT ONLY. Add --fix-signs to include them.')
  } else if (signLocked.length && FIX_SIGNS) {
    console.log('  --fix-signs given: the protected ones ARE included in the plan.');
  }
  console.log('')
}

// ------------------------------------------------------------ the write plan
const writes = []
for (const f of templateFixes) {
  writes.push({ kind: 'template amount', coll: 'templates', id: f.t.id, label: f.t.name, data: { amount: f.after } })
}
for (const f of instanceFixes) {
  writes.push({ kind: 'instance amount', coll: 'instances', id: f.i.id, label: `${f.i.name} ${mLabel(f.i.year, f.i.month)}`, data: { amount: f.after } })
}
for (const f of (FIX_SIGNS ? signFixes : signFree)) {
  writes.push({ kind: 'sign flip', coll: 'instances', id: f.i.id, label: `${f.i.name} ${mLabel(f.i.year, f.i.month)}`, data: { amount: f.after } })
}

const counts = {
  'template defaults': templateFixes.length,
  'instance amounts': instanceFixes.length,
  'sign flips': FIX_SIGNS ? signFixes.length : signFree.length,
}

console.log(rule('═'))
console.log('  PLAN TOTAL')
for (const [k, v] of Object.entries(counts)) console.log(`    ${cell(k, 24)}${right(v, 6)}`)
console.log(`    ${cell('CHANGES', 24)}${right(writes.length, 6)}`)
console.log(`    ${cell('untouched documents', 24)}${right(templates.length + instances.length - writes.length, 6)}`)
console.log(rule('═') + '\n')

if (!writes.length) {
  console.log(signLocked.length && !FIX_SIGNS
    ? `Nothing to repair automatically. ${signLocked.length} wrong-signed row(s) remain, protected by rule 4 - see section 3, then --apply --fix-signs if you want them flipped.`
    : 'Nothing to repair - the data is already consistent.')
  process.exit(0)
}

if (signLocked.length && !FIX_SIGNS) {
  console.log(`  note: ${signLocked.length} wrong-signed row(s) are NOT in this plan (rule 4). Add --fix-signs to include them.\n`)
}

if (!APPLY) {
  console.log(`DRY RUN - nothing written. Re-run with --apply to commit ${writes.length} changes.`)
  process.exit(0)
}

// ------------------------------------------------------------------- commit
// Firestore caps a batch at 500 writes; same 400 chunk as DataContext.
const BATCH_LIMIT = 400
let written = 0
try {
  for (let i = 0; i < writes.length; i += BATCH_LIMIT) {
    const chunk = writes.slice(i, i + BATCH_LIMIT)
    const batch = writeBatch(db)
    for (const w of chunk) batch.update(doc(db, w.coll, w.id), w.data)
    await addPass(db, batch).commit() // the write pass: the database takes no save without it
    written += chunk.length
    console.log(`  committed ${written}/${writes.length}`)
  }
} catch (e) {
  console.error(`\nWRITE FAILED after ${written} of ${writes.length} changes: ${e?.code || e?.message || e}`)
  console.error('Re-run the dry run to see what is left.')
  process.exit(1)
}

console.log(`\n${rule('═')}\n  APPLIED - wrote ${written} changes\n${rule('═')}`)
for (const w of writes) console.log(`  ${cell(w.kind, 18)}${cell(w.coll, 11)}${cell(w.id, 44)}${right(usd(w.data.amount), 12)}`)
console.log(`\n  ${counts['template defaults']} template default(s), ${counts['instance amounts']} instance amount(s), ${counts['sign flips']} sign flip(s).`)
if (signLocked.length && !FIX_SIGNS) console.log(`  ${signLocked.length} wrong-signed row(s) were left alone (rule 4).`)
console.log('  Run `npm run export` to refresh the local snapshot in live/.')
process.exit(0)
