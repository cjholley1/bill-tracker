import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import nodeFs, { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { publishSnapshot, checkSnapshotNames, SnapshotError } from './snapshot.mjs'

let dir
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'snap-test-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const OLD = { 'templates.json': 'old-t', 'instances.json': 'old-i', 'properties.json': 'old-p', 'settings.json': 'old-s' }
const NEW = { 'templates.json': 'new-t', 'instances.json': 'new-i', 'properties.json': 'new-p', 'settings.json': 'new-s' }
const put = (files) => { mkdirSync(dir, { recursive: true }); for (const [n, c] of Object.entries(files)) writeFileSync(join(dir, n), c) }
const slurp = (d) => Object.fromEntries(readdirSync(d).filter((n) => n.endsWith('.json')).sort().map((n) => [n, readFileSync(join(d, n), 'utf8')]))

// fs whose Nth call to `op` throws, once
const flaky = (op, nth) => {
  let calls = 0
  return { ...nodeFs, [op]: (...a) => { if (++calls === nth) throw Object.assign(new Error('disk'), { code: 'EIO' }); return nodeFs[op](...a) } }
}

describe('publishSnapshot', () => {
  it('first run: writes the files, nothing to keep, no leftovers', () => {
    const r = publishSnapshot({ dir, files: NEW, stamp: 'S1' })
    expect(r.archive).toBe(null)
    expect(slurp(dir)).toEqual(NEW)
    expect(readdirSync(dir).sort()).toEqual(Object.keys(NEW).sort())
  })

  it('keeps the previous snapshot in a dated folder and puts the new one in live/', () => {
    put(OLD)
    const r = publishSnapshot({ dir, files: NEW, stamp: '2026-12-04T10-05-33Z' })
    expect(slurp(dir)).toEqual(NEW)
    expect(r.archive).toBe(join(dir, 'previous', '2026-12-04T10-05-33Z'))
    expect(slurp(r.archive)).toEqual(OLD)
  })

  it('two runs keep both earlier snapshots, and a same-stamp rerun does not overwrite one', () => {
    put(OLD)
    publishSnapshot({ dir, files: NEW, stamp: 'S1' })
    publishSnapshot({ dir, files: { ...NEW, 'templates.json': 'newer-t' }, stamp: 'S1' })
    expect(readFileSync(join(dir, 'previous', 'S1', 'templates.json'), 'utf8')).toBe('old-t')
    expect(readFileSync(join(dir, 'previous', 'S1-2', 'templates.json'), 'utf8')).toBe('new-t')
    expect(readFileSync(join(dir, 'templates.json'), 'utf8')).toBe('newer-t')
  })

  it('never touches expectations.json or other files in live/, and refuses to treat them as snapshot files', () => {
    put({ ...OLD, 'expectations.json': 'hand written', 'notes.txt': 'mine' })
    publishSnapshot({ dir, files: NEW, stamp: 'S1' })
    expect(readFileSync(join(dir, 'expectations.json'), 'utf8')).toBe('hand written')
    expect(readFileSync(join(dir, 'notes.txt'), 'utf8')).toBe('mine')
    expect(existsSync(join(dir, 'previous', 'S1', 'expectations.json'))).toBe(false)
    expect(() => publishSnapshot({ dir, files: { 'expectations.json': 'x' }, stamp: 'S2' })).toThrow(/never part of a snapshot/)
    expect(readFileSync(join(dir, 'expectations.json'), 'utf8')).toBe('hand written')
  })

  it('checks file names', () => {
    for (const bad of ['../x.json', 'a/b.json', 'x.txt', '.hidden', '', 'expectations.json']) {
      expect(() => checkSnapshotNames([bad])).toThrow()
    }
    expect(() => checkSnapshotNames(['a.json', 'a.json'])).toThrow(/Duplicate/)
  })

  it('a failure while staging leaves live/ exactly as it was and no staging folder', () => {
    put(OLD)
    for (let nth = 1; nth <= 4; nth++) {
      expect(() => publishSnapshot({ dir, files: NEW, stamp: 'S1', fs: flaky('writeFileSync', nth) })).toThrow(SnapshotError)
      expect(slurp(dir)).toEqual(OLD)
      expect(readdirSync(dir).sort()).toEqual(Object.keys(OLD).sort())
    }
  })

  it('a failure at ANY move leaves the old snapshot whole in live/, never a mix', () => {
    // 4 moves into previous/, then 4 moves into place: fail each in turn
    for (let nth = 1; nth <= 8; nth++) {
      rmSync(dir, { recursive: true, force: true }); put(OLD)
      let err
      try { publishSnapshot({ dir, files: NEW, stamp: 'S1', fs: flaky('renameSync', nth) }) } catch (e) { err = e }
      expect(err).toBeInstanceOf(SnapshotError)
      expect(err.restored).toBe(true)
      expect(err.message).toMatch(/previous snapshot is back in live\/ exactly as it was/)
      expect(slurp(dir)).toEqual(OLD)
      expect(readdirSync(dir).sort()).toEqual(Object.keys(OLD).sort())   // no previous/, no staging
    }
  })

  it('a rolled-back run leaves older snapshots in previous/ alone', () => {
    put(OLD)
    publishSnapshot({ dir, files: NEW, stamp: 'S1' })
    expect(() => publishSnapshot({ dir, files: OLD, stamp: 'S2', fs: flaky('renameSync', 6) })).toThrow(SnapshotError)
    expect(slurp(dir)).toEqual(NEW)
    expect(readdirSync(join(dir, 'previous'))).toEqual(['S1'])
    expect(slurp(join(dir, 'previous', 'S1'))).toEqual(OLD)
  })

  it('when the undo itself fails it says where everything is', () => {
    put(OLD)
    let calls = 0
    const fs = { ...nodeFs, renameSync: (a, b) => { calls++; if (calls === 6 || calls === 7) throw Object.assign(new Error('disk'), { code: 'EIO' }); return nodeFs.renameSync(a, b) } }
    let err
    try { publishSnapshot({ dir, files: NEW, stamp: 'S1', fs }) } catch (e) { err = e }
    expect(err.restored).toBe(false)
    expect(err.message).toMatch(/could not be moved back/)
    expect(err.message).toContain(join(dir, 'previous', 'S1'))
  })
})
