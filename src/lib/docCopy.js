// Checks for saving Firestore documents as plain JSON without changing them.
// Pure. JSON.stringify quietly turns a Timestamp into a bare object, NaN and
// Infinity into null, undefined into nothing, a Date into text: a copy made
// that way would look complete and not be. So a document holding any value JSON
// cannot carry as itself is reported, and the caller stops instead of saving it.

const isPlain = (v) => {
  const p = Object.getPrototypeOf(v)
  return p === Object.prototype || p === null
}

// What a value is, when it is not something JSON keeps as itself; null if it is fine.
function lossyKind(v) {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return null
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return 'NaN'
    if (!Number.isFinite(v)) return 'Infinity'
    // -0 is deliberately NOT reported: see the note on findLossy.
    return null
  }
  if (typeof v === 'undefined') return 'undefined'
  if (typeof v === 'bigint') return 'bigint'
  if (typeof v === 'function' || typeof v === 'symbol') return typeof v
  if (Array.isArray(v)) return null
  if (v instanceof Date) return 'Date'
  if (typeof v === 'object' && !isPlain(v)) {
    // Firestore's Timestamp, GeoPoint, DocumentReference, Bytes and VectorValue land here
    return `${v.constructor?.name || 'object'} (not plain data)`
  }
  return null
}

// Every place in `data` that a plain JSON copy would change.
//
// Zero is the one value allowed to change: a stored -0 is saved as 0. Older
// versions of this app wrote -0 for a zero amount (a row took the negative of a
// zero figure), Firestore keeps it as a distinct double, and a JSON copy cannot
// say whether a ledger holds any. The app treats -0 and 0 as the same figure
// (it normalises -0 to 0 on every write), so nothing it distinguishes is lost,
// and refusing -0 would stop the export, the read-only safety tool, on a ledger
// that is perfectly fine.
// Returns [{ path: 'a.b[2]', kind }]. A cycle is reported as such, not followed.
export function findLossy(data) {
  const found = []
  const seen = new Set()
  const walk = (v, path) => {
    const kind = lossyKind(v)
    if (kind) { found.push({ path: path || '(document)', kind }); return }
    if (v === null || typeof v !== 'object') return
    if (seen.has(v)) { found.push({ path, kind: 'circular reference' }); return }
    seen.add(v)
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        if (!(i in v)) { found.push({ path: `${path}[${i}]`, kind: 'empty array slot' }); continue }
        walk(v[i], `${path}[${i}]`)
      }
    } else {
      for (const k of Object.keys(v)) walk(v[k], path ? `${path}.${k}` : k)
    }
    seen.delete(v)
  }
  walk(data, '')
  return found
}

// docs: [{ id, data }]. Reports, per collection, what a plain copy would change
// and which documents have a field literally called "id".
export function inspectDocs(name, docs) {
  const lossy = []
  const ownId = []
  for (const { id, data } of docs) {
    for (const f of findLossy(data)) lossy.push({ collection: name, doc: id, ...f })
    if (data && Object.prototype.hasOwnProperty.call(data, 'id')) ownId.push({ collection: name, doc: id })
  }
  return { lossy, ownId }
}

export function describeLossy(items, max = 5) {
  const shown = items.slice(0, max).map((x) => `  ${x.collection}/${x.doc}  field "${x.path}": ${x.kind}`)
  if (items.length > max) shown.push(`  ...and ${items.length - max} more`)
  return shown.join('\n')
}

// After a copy is written and read back: the same documents, by id (not only by
// number), each with the same data. Returns null when it checks out, else why not.
export function verifyCopy(docs, parsed) {
  if (!Array.isArray(parsed)) return 'the saved file is not a list'
  if (parsed.length !== docs.length) return `it holds ${parsed.length} documents, expected ${docs.length}`
  const want = docs.map((d) => d.id).sort()
  const got = parsed.map((d) => d && d.id).sort()
  for (let i = 0; i < want.length; i++) {
    if (typeof got[i] !== 'string' || got[i] !== want[i]) return `its set of document ids differs from what was read (first difference: "${want[i]}" vs "${got[i]}")`
  }
  const byId = new Map(parsed.map((d) => [d.id, d]))
  for (const d of docs) {
    if (JSON.stringify(byId.get(d.id)?.data) !== JSON.stringify(d.data)) return `the data of document "${d.id}" does not read back as it was read`
  }
  return null
}

// ---- what each script does when it finds such a value -----------------------
// The two scripts have different jobs, so they answer differently:
//   'import-copy'  the copy made before a forced overwrite: it must be faithful,
//                  so any such value STOPS the import.
//   'export'       the read-only snapshot: it must never be the reason there is no
//                  snapshot, so it SAVES (flattened) and WARNS.
// An unknown mode stops: the safe answer.
export function lossyPolicy(mode, items) {
  if (!items || items.length === 0) return { action: 'ok' }
  return { action: mode === 'export' ? 'save-and-warn' : 'stop' }
}

// Exit code of an export that saved a snapshot but not every value as it is.
// Distinct from 0 (all faithful) and 1 (failed, nothing saved).
export const EXIT_SAVED_WITH_CHANGES = 3

// What the file will hold instead of `value`, as short text.
const savedAsText = (rep, omitted) => {
  if (omitted) return 'left out'
  const s = JSON.stringify(rep)
  return s.length > 70 ? `${s.slice(0, 67)}...` : s
}

// A JSON-safe copy of `data`, and the list of every place it differs from the
// original: [{ path, kind, savedAs }]. Never throws on odd values (a bigint or a
// cycle would make JSON.stringify throw; here they become text or null).
// -0 becomes 0 silently, as findLossy allows.
export function flattenValue(data) {
  const changes = []
  const seen = new Set()
  const note = (path, kind, rep, omitted) => changes.push({ path: path || '(document)', kind, savedAs: savedAsText(rep, omitted) })

  // returns { omit: true } or { value }
  const walk = (v, path, inArray) => {
    const kind = lossyKind(v)
    if (kind) {
      let rep = null, omit = false
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') { omit = !inArray }
      else if (typeof v === 'bigint') rep = String(v)
      else if (v instanceof Date) { rep = Number.isNaN(v.getTime()) ? null : v.toISOString() }
      else if (typeof v === 'object') {
        if (typeof v.toJSON === 'function') {
          try { rep = walk(v.toJSON(), path, inArray).value ?? null } catch { rep = null }
        }
      }
      note(path, kind, rep, omit)
      return omit ? { omit: true } : { value: rep }
    }
    if (v === null || typeof v !== 'object') return { value: v === 0 ? 0 : v }
    if (seen.has(v)) { note(path, 'circular reference', null, false); return { value: null } }
    seen.add(v)
    let out
    if (Array.isArray(v)) {
      out = []
      for (let i = 0; i < v.length; i++) {
        if (!(i in v)) { note(`${path}[${i}]`, 'empty array slot', null, false); out.push(null); continue }
        out.push(walk(v[i], `${path}[${i}]`, true).value ?? null)
      }
    } else {
      out = {}
      for (const k of Object.keys(v)) {
        const r = walk(v[k], path ? `${path}.${k}` : k, false)
        if (!r.omit) out[k] = r.value
      }
    }
    seen.delete(v)
    return { value: out }
  }
  const top = walk(data, '', false)
  return { value: top.omit ? null : top.value, changes }
}

// docs: [{ id, data }] -> the same list made JSON-safe, plus the changes, each
// naming collection and document.
export function flattenDocs(name, docs) {
  const changes = []
  const out = docs.map(({ id, data }) => {
    const f = flattenValue(data)
    for (const c of f.changes) changes.push({ collection: name, doc: id, ...c })
    return { id, data: f.value }
  })
  return { docs: out, changes }
}

// The last thing the export prints, and how it exits, once the snapshot is saved.
// changes: from flattenDocs; ownId: [{ collection, doc }] (documents with a field called "id").
export function exportOutcome({ changes = [], ownId = [] }) {
  if (changes.length === 0 && ownId.length === 0) return { exitCode: 0, message: '' }
  const lines = ['', '!! THE SNAPSHOT WAS SAVED, BUT NOT EVERYTHING IN IT IS EXACTLY AS IT IS IN THE LEDGER !!']
  if (changes.length) {
    lines.push(`${changes.length} value(s) a plain copy cannot hold were saved as something else:`)
    for (const c of changes.slice(0, 20)) lines.push(`  ${c.collection}/${c.doc}  field "${c.path}": ${c.kind}, saved as ${c.savedAs}`)
    if (changes.length > 20) lines.push(`  ...and ${changes.length - 20} more`)
  }
  if (ownId.length) {
    lines.push(`${ownId.length} document(s) have a field called "id", which replaced the document id in the snapshot:`)
    for (const d of ownId.slice(0, 20)) lines.push(`  ${d.collection}/${d.doc}`)
    if (ownId.length > 20) lines.push(`  ...and ${ownId.length - 20} more`)
  }
  lines.push(`The previous snapshot is kept as usual. Exit code ${EXIT_SAVED_WITH_CHANGES} means "saved, with changes".`)
  return { exitCode: EXIT_SAVED_WITH_CHANGES, message: lines.join('\n') }
}
