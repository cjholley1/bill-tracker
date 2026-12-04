// Decides whether the one-time seed importer may write, and words what happened
// when it did not finish. Pure: no I/O, no prompting. The script reads the live
// counts, asks this, and acts on the answer.
//
// The importer sets every seed document over the live one with the same id, so
// on a ledger that already holds anything it would throw away paid ticks, notes
// and typed amounts, and bring back rows that were deleted. The default is
// therefore "refuse"; only an empty project, or a deliberate override, proceeds.

// Every collection the app keeps data in. All of them are counted before the
// import, so "the project holds data" means any of these has a document.
export const COUNTED_COLLECTIONS = ['templates', 'instances', 'properties', 'missions', 'settings']

// The ones the importer actually writes to.
export const WRITE_COLLECTIONS = ['templates', 'instances', 'properties']

const isCount = (n) => Number.isInteger(n) && n >= 0
const fmt = (n) => n.toLocaleString('en-US')

// counts: { collectionName: number | null }. A missing, null or malformed entry
// means "could not be read".
export function summarizeCounts(counts, names = COUNTED_COLLECTIONS) {
  const src = counts && typeof counts === 'object' ? counts : {}
  const rows = names.map((name) => {
    const n = src[name]
    return isCount(n) ? { name, count: n, readable: true } : { name, count: null, readable: false }
  })
  const unreadable = rows.filter((r) => !r.readable).map((r) => r.name)
  const filled = rows.filter((r) => r.readable && r.count > 0)
  return { rows, unreadable, filled, empty: unreadable.length === 0 && filled.length === 0 }
}

// The documents the import would overwrite: those now in the collections it
// writes to. (Documents with ids the seed does not have are left alone, but this
// is the number at risk.) null when any of those counts could not be read.
export function rowsAtRisk(counts, writeNames = WRITE_COLLECTIONS) {
  const src = counts && typeof counts === 'object' ? counts : {}
  let total = 0
  for (const name of writeNames) {
    if (!isCount(src[name])) return null
    total += src[name]
  }
  return total
}

// What must be typed for an override to count. It carries the number of rows at
// risk, so it has to be read off the screen: it cannot be typed from memory or
// copied from documentation.
export function confirmPhrase(counts) {
  const n = rowsAtRisk(counts)
  if (n === null) return null
  return `overwrite ${n} ${n === 1 ? 'row' : 'rows'}`
}

function describeCounts(summary) {
  const width = Math.max(...summary.rows.map((r) => r.name.length))
  return summary.rows
    .map((r) => `  ${r.name.padEnd(width)}  ${r.readable ? fmt(r.count) : 'could not be read'}`)
    .join('\n')
}

const DAMAGE =
  'Running the importer would replace every document that shares an id with the spreadsheet seed ' +
  'with the seed\'s version: paid ticks, notes and typed amounts would be lost, and rows you deleted ' +
  'would come back.'

// input: { counts, force, interactive, phrase }
//   force        true only when --force was given on the command line
//   interactive  true only when there is a terminal to prompt on
//   phrase       what was typed at the prompt; undefined until it has been asked
// Returns { action, reason, message, summary }:
//   'proceed'  write is allowed (reason 'empty' or 'forced')
//   'confirm'  ask for the phrase, then call again with it (only ever returned
//              for force + terminal + phrase not yet asked); message shows it
//   'refuse'   write nothing (reason 'unreadable' | 'not-empty' | 'no-terminal' | 'wrong-phrase')
export function decideImport(input = {}) {
  const { counts, force, interactive, phrase } = input
  const summary = summarizeCounts(counts)

  // Not knowing is not the same as empty, and not the same as "holds data":
  // say what is true, and do not let --force paper over it.
  if (summary.unreadable.length) {
    return {
      action: 'refuse', reason: 'unreadable', summary,
      message: `Could not check what the project holds: ${summary.unreadable.join(', ')} could not be read.\n` +
        `${describeCounts(summary)}\n\n` +
        'Without knowing, the importer will not write. Nothing was written. ' +
        'Check the login, the connection and the security rules, then run it again.',
    }
  }

  if (summary.empty) {
    return { action: 'proceed', reason: 'empty', message: 'The project is empty; importing.', summary }
  }

  const found = `The project already holds data:\n${describeCounts(summary)}`

  if (force !== true) {
    return {
      action: 'refuse', reason: 'not-empty', summary,
      message: `${found}\n\n${DAMAGE}\nNothing was written.\n\n` +
        'This importer is for first-time setup of an empty project. If you really mean to start over ' +
        'from the seed, run it again with --force at a terminal and type the confirmation phrase it shows.',
    }
  }

  if (interactive !== true) {
    return {
      action: 'refuse', reason: 'no-terminal', summary,
      message: `${found}\n\n${DAMAGE}\nNothing was written.\n\n` +
        '--force needs a terminal so you can type the confirmation phrase, and none is available ' +
        '(input or output is piped or scripted). The override is refused.',
    }
  }

  const expected = confirmPhrase(counts)

  if (phrase === undefined) {
    return {
      action: 'confirm', reason: 'needs-phrase', summary, phrase: expected,
      message: `${found}\n\n${DAMAGE}\n` +
        'A copy of everything above is saved first, to a dated folder, to put things back from by hand\n' +
        '(there is no restore tool).\n\n' +
        `To go ahead anyway, type exactly: ${expected}`,
    }
  }

  if (typeof phrase !== 'string' || phrase.trim() !== expected) {
    return {
      action: 'refuse', reason: 'wrong-phrase', summary,
      message: 'That is not the confirmation phrase. Nothing was written.',
    }
  }

  return {
    action: 'proceed', reason: 'forced', summary,
    message: 'Confirmed. Saving a copy, then overwriting live documents with the seed.',
  }
}

// The write gate. batchWrite asks it before every batch: nothing is written until
// a 'proceed' decision has opened it, and only to collections that were counted.
export function writeGate() {
  let allowed = null
  return {
    open(decision) {
      if (!decision || decision.action !== 'proceed' || !decision.summary) {
        throw new Error('Internal error: the write gate was opened without an approved decision.')
      }
      allowed = new Set(decision.summary.rows.filter((r) => r.readable).map((r) => r.name))
    },
    check(name) {
      if (!allowed) throw new Error('Internal error: write attempted before the import was approved.')
      if (!allowed.has(name)) throw new Error(`Internal error: write to "${name}" refused; it was not counted before the import.`)
    },
  }
}

// 2026-12-04T10-05-33Z : sortable, no characters that need quoting in a shell.
export function stampName(date) {
  return date.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-')
}

// The last thing printed when an import stops after it may have written.
// written: { name: documents committed }; inFlight: { name, size } | null
export function failureReport({ reason, written = {}, inFlight = null, backupDir = null, names = WRITE_COLLECTIONS }) {
  const total = names.reduce((a, n) => a + (written[n] || 0), 0)
  const lines = [`IMPORT DID NOT FINISH: ${reason}`]
  if (total === 0 && !inFlight) {
    lines.push('Nothing was written.')
    return lines.join('\n')
  }
  lines.push(`Documents written before it stopped: ${names.map((n) => `${n} ${fmt(written[n] || 0)}`).join(', ')}.`)
  if (inFlight) {
    lines.push(`A batch of up to ${fmt(inFlight.size)} documents for ${inFlight.name} was in flight and may or may not have been written.`)
  }
  lines.push('The project is now partly overwritten.')
  if (backupDir) {
    lines.push(`The copy saved before the import is in: ${backupDir}`)
    lines.push('It is a safety net, not an undo: there is no restore tool, so putting things back is done by hand or with help.')
    lines.push('A full restore means putting back every saved document, and deleting the documents the import added that were not in the copy.')
  } else {
    lines.push('No copy was saved before this import (the project was empty when it started).')
  }
  return lines.join('\n')
}
