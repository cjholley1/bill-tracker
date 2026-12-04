// "Export everything": the whole ledger as ONE file, made from what the app is
// already holding. Pure: nothing here reads the network or writes to the database.
//
// The file lists every document of every collection as { id, data }, sorted by
// id, with `data` holding the document's own fields (keys sorted at every level).
// That is the shape of the copy the importer makes before an overwrite, so one
// tool can read both. `data` is what is stored: the in-memory objects the screens
// use fold the id into the fields and replace a missing settings document with a
// default, and neither belongs in a faithful copy, so this works from the raw
// documents kept by heldLedger.js.
//
// Values plain JSON cannot hold (a Timestamp, NaN, ...) are saved as the nearest
// plain value and listed in the file and on screen: an export must never be the
// reason there is no export (lossyPolicy('export') = save and warn).
import { flattenDocs, lossyPolicy, verifyCopy } from './docCopy.js'

export const EXPORT_FORMAT = 'bill-tracker-export'
export const EXPORT_VERSION = 1
export const EXPORT_COLLECTIONS = ['templates', 'instances', 'properties', 'missions', 'settings']
// The settings documents the app reads and writes. The file holds these and no
// others; a document of this list that does not exist is absent from the file.
export const EXPORT_SETTINGS = ['plan', 'prefs', 'categories']

const DATA_SOURCE_MEANING = 'in-step-with-server: the data matched the server at the app\'s last contact with it; a connection that dropped silently since is not noticed at once. phone-cache: the phone\'s own copy, not confirmed by the server.'

// Raised when there is nothing true to put in a file.
export class ExportRefused extends Error {
  constructor(message) { super(message); this.name = 'ExportRefused' }
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (v && typeof v === 'object') {
    const out = {}
    for (const k of Object.keys(v).sort()) out[k] = sortKeys(v[k])
    return out
  }
  return v
}

// The same value, ignoring the order of keys. 0 and -0 are the same figure (the
// file keeps -0 as 0, see docCopy). Only plain data: it is used on stored documents
// that findLossy found nothing wrong with.
export function sameValue(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a === b
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return Object.is(a, b)
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a), kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameValue(a[k], b[k]))
}

const two = (n) => String(n).padStart(2, '0')

// Carries the date and nothing else: no name, no account, no build.
export function exportFileName(now) {
  return `bill-tracker-export-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.json`
}

/**
 * held: { templates, instances, properties, missions, settings }, each a list of
 *   { id, data, pending } as the app holds them. `pending` is true while the
 *   document holds a change the server has not confirmed. A settings document that
 *   does not exist is simply not in the list.
 * source: { templates: 'server' | 'cache', ... } for each collection. 'cache' means
 *   the phone's own copy that the server has not confirmed (no signal, or not yet).
 * pendingWrites: the SDK's own answer to "is any write still waiting to be sent":
 *   true / false, or null when it could not be asked. It is the authority: a
 *   document still flagged while the SDK says nothing is waiting is a stale flag
 *   and is ignored.
 * Throws ExportRefused when there is nothing to export and nothing in step with the server says that is
 * the truth; throws Error if the finished text does not match what it was made from.
 */
export function buildExport({ held, source = {}, pendingWrites = null, now, build }) {
  const counts = {}
  const flagged = {}
  const collections = {}
  const stored = {}     // the documents as held, for the read-back check
  const built = {}
  const changed = []

  for (const name of EXPORT_COLLECTIONS) {
    const list = held?.[name]
    if (!Array.isArray(list)) throw new Error(`The app has not finished loading ${name}.`)
    const docs = list.map((d) => ({ id: d.id, data: d.data })).sort(byId)
    const flat = flattenDocs(name, docs)
    if (lossyPolicy('export', flat.changes).action === 'stop') throw new Error('An export must save, not stop.')
    for (const c of flat.changes) changed.push(c)
    stored[name] = docs
    built[name] = flat.docs.map((d) => ({ id: d.id, data: sortKeys(d.data) }))
    collections[name] = built[name]
    counts[name] = built[name].length
    flagged[name] = list.filter((d) => d.pending).length
  }

  const where = Object.fromEntries(EXPORT_COLLECTIONS.map((n) => [n, source[n] === 'server' ? 'in-step-with-server' : source[n] === 'cache' ? 'phone-cache' : 'unknown']))
  const inStepWithServer = EXPORT_COLLECTIONS.every((n) => where[n] === 'in-step-with-server')
  const total = EXPORT_COLLECTIONS.reduce((s, n) => s + counts[n], 0)
  if (!inStepWithServer && total === 0) {
    throw new ExportRefused('The phone has no stored copy of your data and cannot reach the server to ask for one, so there is nothing to put in a file. Open the app with a signal first.')
  }

  // Waiting changes. The SDK's answer decides; flags are only counted while it agrees
  // something is waiting (or when it could not be asked).
  const flaggedTotal = EXPORT_COLLECTIONS.reduce((s, n) => s + flagged[n], 0)
  const documentsWaiting = pendingWrites === false ? 0 : flaggedTotal
  const anyWriteWaiting = pendingWrites === false ? false : pendingWrites === true ? true : (flaggedTotal > 0 ? true : null)

  const file = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    takenAt: now.toISOString(),
    build: build ?? 'unknown',
    counts,
    // 'in-step-with-server': at the app's last contact with the server this collection matched
    //   it. A connection that has dropped since is not noticed at once, so this is not a
    //   promise that the server holds the same data at the moment the file is read.
    // 'phone-cache': the phone's own copy, which the server has not confirmed (no signal, or
    //   still catching up).
    dataSource: { inStepWithServer, meaning: DATA_SOURCE_MEANING, collections: where },
    // anyWriteWaiting: some change (a deletion included) had not reached the server.
    // documentsWithUnsyncedChanges: how many documents hold such a change.
    syncState: { anyWriteWaiting, documentsWithUnsyncedChanges: documentsWaiting },
    settingsDocumentsCovered: [...EXPORT_SETTINGS],
    valuesNotHeldExactly: changed.map((c) => ({ collection: c.collection, doc: c.doc, field: c.path, kind: c.kind, savedAs: c.savedAs })),
    collections,
  }
  const text = JSON.stringify(file, null, 1)

  // Read the finished text back. Two checks: it parses to the list of documents it
  // was made from (ids and data, in order), and each document that was not listed as
  // changed has, in the parsed file, the very values that were held (so neither the
  // sorting nor the JSON round trip altered anything).
  const parsed = JSON.parse(text)
  const hasChange = new Set(changed.map((c) => `${c.collection}/${c.doc}`))
  for (const name of EXPORT_COLLECTIONS) {
    const got = parsed.collections?.[name]
    const why = verifyCopy(built[name], got)
    if (why) throw new Error(`The file for ${name} does not read back: ${why}`)
    if (parsed.counts?.[name] !== counts[name]) throw new Error(`The count for ${name} does not match.`)
    const byIdGot = new Map(got.map((d) => [d.id, d.data]))
    for (const d of stored[name]) {
      if (hasChange.has(`${name}/${d.id}`)) continue
      if (!sameValue(byIdGot.get(d.id), d.data)) throw new Error(`The file holds "${name}/${d.id}" differently from how it is stored.`)
    }
  }

  return {
    text, fileName: exportFileName(now), takenAt: file.takenAt, counts, changed,
    bytes: new TextEncoder().encode(text).length,
    inStepWithServer,
    unsynced: anyWriteWaiting === true,
    unsyncedDocuments: documentsWaiting,
    unsyncedUnknown: anyWriteWaiting === null,
  }
}

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

// What to tell the owner about a built export, in plain words.
// { summary: 'What the file holds', warnings: [text, ...] }
export function describeExport(built) {
  const c = built.counts
  const summary = `${plural(c.templates, 'bill')} and ${plural(c.instances, 'row')} (one per bill per month), `
    + `${plural(c.properties, 'property', 'properties')}, ${plural(c.missions, 'mission')} and `
    + `${c.settings} of the ${EXPORT_SETTINGS.length} settings documents (${EXPORT_SETTINGS.join(', ')}).`
  const warnings = []
  if (!built.inStepWithServer) {
    warnings.push('This is the phone\'s own copy of your data. The server had not confirmed it when the app last heard from it (no signal, or still catching up), '
      + 'so it may be behind the online copy, and anything not yet on the phone, a setting included, is missing from the file.')
  }
  if (built.unsyncedDocuments > 0) {
    const n = built.unsyncedDocuments
    warnings.push(`${plural(n, 'change')} ${n === 1 ? 'has' : 'have'} not reached the server yet. `
      + `${n === 1 ? 'It is' : 'They are'} in the file, but not in the online copy. Open the app with a signal and wait a moment before relying on either.`)
  } else if (built.unsynced) {
    warnings.push('Some change (a deletion, for example) has not reached the server yet. The file shows it as done.')
  }
  if (built.unsyncedUnknown) {
    warnings.push('The app could not check whether every change had reached the server.')
  }
  if (built.changed.length) {
    const shown = built.changed.slice(0, 3).map((x) => `${x.collection}/${x.doc} field "${x.path}" (${x.kind})`)
    warnings.push(`${plural(built.changed.length, 'value')} could not be held exactly in a plain file and were put in the file as something close: `
      + `${shown.join('; ')}${built.changed.length > 3 ? `; and ${built.changed.length - 3} more` : ''}. All of them are listed inside the file.`)
  }
  const note = built.inStepWithServer
    ? 'The data matched the server when the app last heard from it. A connection that has since dropped is not noticed at once.'
    : null
  return { summary, warnings, note }
}

// What to tell the owner after the phone was asked to take the file.
// result: { outcome, reason? } from deliverFile. Never says the file is saved.
export function describeDelivery(result, fileName) {
  switch (result.outcome) {
    case 'shared':
      return { tone: 'ok', text: `The phone's share sheet reported ${fileName} as shared. The phone does not tell the app where you put it, so look there once to be sure.` }
    case 'download-started':
      return { tone: 'info', text: `The phone was asked to download ${fileName}. It does not tell the app whether the download finished, so look in your Downloads folder.` }
    case 'cancelled':
      return { tone: 'warn', text: 'Cancelled. Nothing was saved.' }
    default:
      return { tone: 'bad', text: `The phone would not take the file${result.reason ? ` (${result.reason})` : ''}. Nothing was saved.` }
  }
}
