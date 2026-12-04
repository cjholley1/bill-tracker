// Puts a new snapshot into live/ without ever destroying the last good one.
// Tests read the current snapshot from live/ (and live/expectations.json beside
// it), so live/ stays the place it is read from.
//
//   1. the new files are written to a staging folder inside live/ and read back;
//      if that fails, live/ has not been touched;
//   2. the snapshot files now in live/ are moved to live/previous/<date>/;
//   3. the new files are moved into place;
//      if 2 or 3 fails, every move is undone, so live/ holds the old snapshot
//      whole, never a mix of old and new files.
//
// Only the named snapshot files are touched. Anything else in live/ (above all
// expectations.json, which is hand-written) is never moved, replaced or deleted.
import nodeFs from 'node:fs'
import { join } from 'node:path'

const NAME = /^[A-Za-z0-9_-]+\.json$/
const NEVER_TOUCH = new Set(['expectations.json'])

export class SnapshotError extends Error {
  constructor(message, { restored }) { super(message); this.name = 'SnapshotError'; this.restored = restored }
}

export function checkSnapshotNames(names) {
  const seen = new Set()
  for (const n of names) {
    if (!NAME.test(n)) throw new Error(`Not a snapshot file name: ${n}`)
    if (NEVER_TOUCH.has(n)) throw new Error(`${n} is hand-written and is never part of a snapshot`)
    if (seen.has(n)) throw new Error(`Duplicate snapshot file: ${n}`)
    seen.add(n)
  }
}

function freshDir(fs, base) {
  for (let n = 1; ; n++) {
    const dir = n === 1 ? base : `${base}-${n}`
    try { fs.mkdirSync(dir); return dir } catch (e) {
      if (e.code !== 'EEXIST' || n > 50) throw e
    }
  }
}

// files: { 'templates.json': '<text>' }. stamp: date text for folder names.
// Returns { archive } (the folder the previous snapshot went to, or null).
export function publishSnapshot({ dir, files, stamp, fs = nodeFs }) {
  const names = Object.keys(files)
  checkSnapshotNames(names)
  fs.mkdirSync(dir, { recursive: true })

  // 1. stage and verify
  const staging = freshDir(fs, join(dir, `.incoming-${stamp}`))
  try {
    for (const n of names) {
      fs.writeFileSync(join(staging, n), files[n])
      if (fs.readFileSync(join(staging, n), 'utf8') !== files[n]) throw new Error(`${n} did not read back as written`)
    }
  } catch (e) {
    try { fs.rmSync(staging, { recursive: true, force: true }) } catch { /* nothing more to do */ }
    throw new SnapshotError(`Could not stage the new snapshot (${e.code || e.message}). live/ was not changed.`, { restored: true })
  }

  // 2 and 3, undoable
  const moved = []   // [from, to] pairs, in order
  const move = (from, to) => { fs.renameSync(from, to); moved.push([from, to]) }
  let archive = null
  try {
    const existing = names.filter((n) => fs.existsSync(join(dir, n)))
    if (existing.length) {
      fs.mkdirSync(join(dir, 'previous'), { recursive: true })
      archive = freshDir(fs, join(dir, 'previous', stamp))
      for (const n of existing) move(join(dir, n), join(archive, n))
    }
    for (const n of names) move(join(staging, n), join(dir, n))
  } catch (e) {
    let restored = true
    for (const [from, to] of moved.reverse()) {
      try { fs.renameSync(to, from) } catch { restored = false }
    }
    if (restored) {
      for (const p of [staging, archive]) {
        if (p) { try { fs.rmSync(p, { recursive: true, force: true }) } catch { /* leftover empty folder is harmless */ } }
      }
      // rmdir only removes an EMPTY folder: older snapshots in previous/ are safe
      try { fs.rmdirSync(join(dir, 'previous')) } catch { /* not empty, or not there */ }
    }
    throw new SnapshotError(
      `Could not put the new snapshot in place (${e.code || e.message}). ` +
      (restored ? 'The previous snapshot is back in live/ exactly as it was.'
        : `Some files could not be moved back; the previous snapshot is in ${archive || 'live/'} and the new files are in ${staging}.`),
      { restored })
  }
  try { fs.rmSync(staging, { recursive: true, force: true }) } catch { /* empty staging folder left behind is harmless */ }
  return { archive }
}
