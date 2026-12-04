// The seed import as a sequence, with every outside thing handed in (the
// Firestore calls, the prompt, the output, the clock, the signals), so the whole
// run can be exercised against a fake backend. importer/upload.mjs wires the
// real ones. Nothing here knows how to sign in.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspectDocs, describeLossy, verifyCopy, lossyPolicy } from '../src/lib/docCopy.js'
import {
  COUNTED_COLLECTIONS, WRITE_COLLECTIONS, decideImport, writeGate, stampName, failureReport,
} from '../src/lib/importGuard.js'

const pad2 = (n) => String(n).padStart(2, '0')
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')

// Documents to write, in write order, each with its deterministic id (re-running
// overwrites the same documents).
export function seedEntries({ templates, instances, properties }) {
  return {
    templates: templates.map((t) => ({ id: t.key, data: t })),
    instances: instances.map((i) => ({ id: `${i.templateKey}_${i.year}-${pad2(i.month)}`, data: i })),
    properties: properties.map((p) => ({ id: slug(p.name), data: p })),
  }
}

// Save every collection the project holds into a NEW dated folder, as a safety
// net to put things back from by hand or with help. THERE IS NO RESTORE TOOL: a
// script that writes a copy back over a live ledger would need its own design
// and proof. A full restore means two things: put back every saved document
// (overwrite the live one with the same id), and delete the documents the
// import added that were not in the copy (seed ids missing from the saved files).
//
// Each document is saved as { id, data }, so a document with its own "id" field
// keeps both. The copy is checked before it is trusted: the number of documents
// against the counts taken a moment ago; no value a plain JSON copy would change
// (a Timestamp, a GeoPoint, a reference, bytes, NaN, Infinity, ...), which stops
// the import instead of being flattened; and, after reading each file back, the
// set of ids and the data. Throws if anything is off, so the caller writes
// nothing. manifest.json is written last: a folder without it is an incomplete copy.
export async function saveBackup({ backend, counts, backupRoot, now }) {
  // Read and inspect everything before creating anything on disk.
  const all = {}
  const lossy = []
  for (const name of COUNTED_COLLECTIONS) {
    const docs = await backend.readCollection(name)
    if (docs.length !== counts[name]) {
      throw new Error(`the copy of ${name} is incomplete: read ${docs.length} documents, expected ${counts[name]}`)
    }
    lossy.push(...inspectDocs(name, docs).lossy)
    all[name] = docs
  }
  if (lossyPolicy('import-copy', lossy).action === 'stop') {
    throw new Error(`these values cannot be saved as plain JSON without changing them, so no copy was made:\n${describeLossy(lossy)}`)
  }

  mkdirSync(backupRoot, { recursive: true })
  const base = join(backupRoot, `${stampName(now())}-before-import`)
  let dir = base
  for (let n = 2; ; n++) {
    try { mkdirSync(dir); break } catch (e) {
      if (e.code !== 'EEXIST' || n > 50) throw e
      dir = `${base}-${n}`
    }
  }
  const saved = {}
  for (const name of COUNTED_COLLECTIONS) {
    const docs = all[name]
    const file = join(dir, `${name}.json`)
    writeFileSync(file, JSON.stringify(docs, null, 1))
    const why = verifyCopy(docs, JSON.parse(readFileSync(file, 'utf8')))
    if (why) throw new Error(`the saved file for ${name} is not a faithful copy: ${why}`)
    saved[name] = docs.length
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ savedAt: now().toISOString(), counts: saved }, null, 1))
  return dir
}

// The only code that sends a write. It asks the gate before every batch, so a
// write is refused unless the import was approved and the collection was counted.
export function createBatchWriter({ backend, gate, chunk = 450, onStart = () => {}, onDone = () => {} }) {
  return async function batchWrite(name, entries) {
    gate.check(name)
    let sent = 0
    for (let i = 0; i < entries.length; i += chunk) {
      const batch = entries.slice(i, i + chunk)
      gate.check(name)
      onStart(name, batch.length)
      await backend.commit(name, batch)
      sent += batch.length
      onDone(name, batch.length, sent)
    }
    return sent
  }
}

// backend: { countCollection(name) -> n, readCollection(name) -> [{id, data}],
//            commit(name, [{id, data}]) -> one atomic batch }
// io: { out(text), err(text) }  raw writers, no newline added
// Returns the process exit code: 0 done, 1 failed, 2 refused. Cancelled from the
// phrase prompt propagates to the caller (nothing has been written by then).
export async function runImport({
  backend, seed, force, interactive, askPhrase, backupRoot, io,
  now = () => new Date(), signals = process, exit = process.exit, chunk = 450, showProgress = false,
}) {
  let progressOpen = false
  const endProgress = () => { if (progressOpen) { io.out('\n'); progressOpen = false } }
  const out = (s) => { endProgress(); io.out(`${s}\n`) }
  const err = (s) => { endProgress(); io.err(`${s}\n`) }

  // Look at everything the app keeps before deciding anything.
  const counts = {}
  for (const name of COUNTED_COLLECTIONS) {
    try { counts[name] = await backend.countCollection(name) } catch (e) {
      err(`Could not count ${name}: ${e.code || e.message}`)
      counts[name] = null
    }
  }

  let decision = decideImport({ counts, force, interactive })
  if (decision.action === 'confirm') {
    err(`\n${decision.message}\n`)
    const phrase = await askPhrase('> ')
    decision = decideImport({ counts, force, interactive, phrase })
  }
  if (decision.action !== 'proceed') {
    err(`\n${decision.message}`)
    return 2
  }
  out(decision.message)

  // A forced import saves a copy first (a safety net, not an undo button: there
  // is no restore tool). No copy, no write.
  let backupDir = null
  if (decision.reason === 'forced') {
    try {
      backupDir = await saveBackup({ backend, counts, backupRoot, now })
    } catch (e) {
      err(`\nCould not save a copy of the live data first: ${e.code || e.message}\nNothing was written.`)
      return 1
    }
    out(`Saved a copy of the live data to: ${backupDir}\n(There is no restore tool; the copy is for putting things back by hand or with help.)`)
  }

  const gate = writeGate()
  gate.open(decision)

  const written = Object.fromEntries(WRITE_COLLECTIONS.map((n) => [n, 0]))
  let inFlight = null

  const batchWrite = createBatchWriter({
    backend, gate, chunk,
    onStart: (name, size) => { inFlight = { name, size } },
    onDone: (name, size, sent) => {
      inFlight = null
      written[name] += size
      if (showProgress) { io.out(`\r  ${name} ${sent}`); progressOpen = true }
    },
  })

  // Ctrl-C, hang-up or kill while writing: say what is true, then stop.
  const codes = { SIGINT: 130, SIGHUP: 129, SIGTERM: 143 }
  const handlers = Object.keys(codes).map((sig) => {
    const fn = () => {
      err(`\n${failureReport({ reason: `interrupted (${sig})`, written, inFlight, backupDir })}`)
      exit(codes[sig])
    }
    signals.on(sig, fn)
    return [sig, fn]
  })

  try {
    const entries = seedEntries(seed)
    for (const name of WRITE_COLLECTIONS) {
      out(`Uploading ${name}…`)
      const n = await batchWrite(name, entries[name])
      out(`  ${n} ${name}`)
    }
    out('✅ Import complete.')
    return 0
  } catch (e) {
    err(`\nUpload failed: ${e.code || e.message}`)
    err(failureReport({ reason: e.code || e.message, written, inFlight, backupDir }))
    return 1
  } finally {
    for (const [sig, fn] of handlers) signals.off(sig, fn)
  }
}
