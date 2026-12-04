import { describe, it, expect } from 'vitest'
import {
  decideImport, summarizeCounts, confirmPhrase, rowsAtRisk, writeGate, stampName, failureReport,
  COUNTED_COLLECTIONS, WRITE_COLLECTIONS,
} from './importGuard'
import { newHiddenInput, feedHiddenInput } from './hiddenInput'

// Synthetic counts only.
const empty = { templates: 0, instances: 0, properties: 0, missions: 0, settings: 0 }
const filled = { templates: 12, instances: 3456, properties: 2, missions: 1, settings: 3 }
const PHRASE = 'overwrite 3470 rows'   // 12 + 3456 + 2

describe('decideImport: may the seed importer write?', () => {
  it('counts all five collections the app keeps', () => {
    expect(COUNTED_COLLECTIONS).toEqual(['templates', 'instances', 'properties', 'missions', 'settings'])
    expect(WRITE_COLLECTIONS.every((n) => COUNTED_COLLECTIONS.includes(n))).toBe(true)
  })

  it('an empty project imports, with or without a terminal, with or without --force', () => {
    for (const interactive of [true, false]) for (const force of [true, false]) {
      const d = decideImport({ counts: empty, force, interactive })
      expect(d.action).toBe('proceed')
      expect(d.reason).toBe('empty')
    }
  })

  it('a non-empty project without --force is refused, with the counts and the damage in plain words', () => {
    const d = decideImport({ counts: filled, force: false, interactive: true })
    expect(d.action).toBe('refuse')
    expect(d.reason).toBe('not-empty')
    expect(d.message).toMatch(/already holds data/)
    expect(d.message).toMatch(/templates\s+12/)
    expect(d.message).toMatch(/instances\s+3,456/)
    expect(d.message).toMatch(/missions\s+1/)
    expect(d.message).toMatch(/paid ticks, notes and typed amounts would be lost/)
    expect(d.message).toMatch(/deleted would come back/)
    expect(d.message).toMatch(/Nothing was written/)
  })

  it('one non-empty collection of the five is enough to refuse, including the ones it does not write', () => {
    for (const name of COUNTED_COLLECTIONS) {
      const d = decideImport({ counts: { ...empty, [name]: 1 }, force: false, interactive: true })
      expect(d.action).toBe('refuse')
      expect(d.reason).toBe('not-empty')
    }
  })

  it('no --force means no prompt either: a phrase alone cannot override', () => {
    const d = decideImport({ counts: filled, force: false, interactive: true, phrase: PHRASE })
    expect(d.action).toBe('refuse')
    expect(d.reason).toBe('not-empty')
  })

  it('--force without the phrase asks for it, showing the number of rows, and does not proceed', () => {
    const d = decideImport({ counts: filled, force: true, interactive: true })
    expect(d.action).toBe('confirm')
    expect(d.message).toContain(PHRASE)
    expect(d.phrase).toBe(PHRASE)
  })

  it('the phrase depends on the live count: the phrase for another ledger does not work', () => {
    const other = { ...filled, instances: 100 }
    expect(confirmPhrase(other)).toBe('overwrite 114 rows')
    const d = decideImport({ counts: other, force: true, interactive: true, phrase: PHRASE })
    expect(d.action).toBe('refuse')
    expect(d.reason).toBe('wrong-phrase')
  })

  it('a phrase without the number, or the old fixed phrase, is refused', () => {
    for (const phrase of ['overwrite rows', 'overwrite my live data', 'overwrite N rows']) {
      expect(decideImport({ counts: filled, force: true, interactive: true, phrase }).action).toBe('refuse')
    }
  })

  it('counts only the collections the import writes, and says row for one', () => {
    expect(rowsAtRisk(filled)).toBe(3470)
    expect(confirmPhrase({ ...empty, templates: 1 })).toBe('overwrite 1 row')
    expect(confirmPhrase({ ...empty, missions: 4 })).toBe('overwrite 0 rows')
    expect(confirmPhrase({ ...empty, templates: null })).toBe(null)
  })

  it('--force with an empty answer is refused', () => {
    for (const phrase of ['', '   ', null]) {
      const d = decideImport({ counts: filled, force: true, interactive: true, phrase })
      expect(d.action).toBe('refuse')
      expect(d.reason).toBe('wrong-phrase')
    }
  })

  it('--force with the wrong phrase is refused (near misses included)', () => {
    for (const phrase of ['yes', 'y', 'overwrite', 'OVERWRITE 3470 ROWS', 'overwrite 3470 rows please', 'overwrite  3470 rows', 'overwrite 3471 rows', 'overwrite 3470 row']) {
      const d = decideImport({ counts: filled, force: true, interactive: true, phrase })
      expect(d.action).toBe('refuse')
      expect(d.reason).toBe('wrong-phrase')
    }
  })

  it('--force with the exact phrase proceeds (surrounding spaces and the line ending do not matter)', () => {
    for (const phrase of [PHRASE, `  ${PHRASE}  `, `${PHRASE}\r`]) {
      const d = decideImport({ counts: filled, force: true, interactive: true, phrase })
      expect(d.action).toBe('proceed')
      expect(d.reason).toBe('forced')
    }
  })

  it('with no terminal the override is refused, even with --force and the right phrase', () => {
    for (const phrase of [undefined, PHRASE]) {
      const d = decideImport({ counts: filled, force: true, interactive: false, phrase })
      expect(d.action).toBe('refuse')
      expect(d.reason).toBe('no-terminal')
      expect(d.message).toMatch(/terminal/)
    }
  })

  it('a count that could not be read is described as that, not as holding data, and cannot be forced', () => {
    for (const bad of [null, undefined, NaN, -1, 1.5, '0', 'many']) {
      for (const force of [false, true]) {
        const d = decideImport({ counts: { ...empty, instances: bad }, force, interactive: true, phrase: PHRASE })
        expect(d.action).toBe('refuse')
        expect(d.reason).toBe('unreadable')
        expect(d.message).toMatch(/could not be read/)
        expect(d.message).toMatch(/instances\s+could not be read/)
        expect(d.message).not.toMatch(/already holds data/)
        expect(d.message).toMatch(/Nothing was written/)
      }
    }
  })

  it('a collection missing from the counts is treated as unreadable', () => {
    const { settings, ...partial } = empty
    const d = decideImport({ counts: partial, force: false, interactive: true })
    expect(d.reason).toBe('unreadable')
    expect(d.message).toMatch(/settings\s+could not be read/)
  })

  it('no counts at all, or junk, never proceeds', () => {
    for (const counts of [undefined, null, 'zero', 0, []]) {
      expect(decideImport({ counts, force: true, interactive: true, phrase: PHRASE }).action).toBe('refuse')
    }
    expect(decideImport().action).toBe('refuse')
  })

  it('force must be exactly true: truthy lookalikes do not count', () => {
    for (const force of ['true', 1, 'yes', {}]) {
      expect(decideImport({ counts: filled, force, interactive: true, phrase: PHRASE }).action).toBe('refuse')
    }
  })

  it('interactive must be exactly true: truthy lookalikes do not count', () => {
    for (const interactive of ['true', 1, {}]) {
      expect(decideImport({ counts: filled, force: true, interactive, phrase: PHRASE }).action).toBe('refuse')
    }
  })

  it('proceed only ever comes from an empty project or the exact phrase (exhaustive over small inputs)', () => {
    const countSets = [empty, filled, { ...empty, templates: null }, { ...empty, missions: 2 }, undefined]
    const phrases = [undefined, '', 'no', PHRASE, 'overwrite 0 rows']
    for (const counts of countSets) for (const force of [true, false]) for (const interactive of [true, false]) for (const phrase of phrases) {
      const d = decideImport({ counts, force, interactive, phrase })
      if (d.action !== 'proceed') continue
      const s = summarizeCounts(counts)
      expect(s.unreadable).toEqual([])
      expect(s.empty || (force && interactive && phrase === confirmPhrase(counts))).toBe(true)
    }
  })
})

describe('writeGate: the guard is tied to the writes', () => {
  const approved = () => decideImport({ counts: empty, force: false, interactive: false })

  it('refuses every write before a decision has opened it', () => {
    const g = writeGate()
    expect(() => g.check('templates')).toThrow(/before the import was approved/)
  })

  it('cannot be opened by a refusal, a confirm request, or nothing', () => {
    for (const d of [decideImport({ counts: filled, force: false, interactive: true }),
      decideImport({ counts: filled, force: true, interactive: true }), undefined, null, {}, { action: 'proceed' }]) {
      expect(() => writeGate().open(d)).toThrow()
    }
  })

  it('allows the counted collections once a proceed decision opens it', () => {
    const g = writeGate(); g.open(approved())
    for (const n of COUNTED_COLLECTIONS) expect(() => g.check(n)).not.toThrow()
  })

  it('refuses a collection that was not counted', () => {
    const g = writeGate(); g.open(approved())
    for (const n of ['users', 'plans', 'Templates', '', undefined]) expect(() => g.check(n)).toThrow(/not counted/)
  })
})

describe('stampName and failureReport', () => {
  it('makes a sortable folder name with no colons', () => {
    expect(stampName(new Date('2026-12-04T10:05:33.482Z'))).toBe('2026-12-04T10-05-33Z')
  })

  it('says nothing was written when nothing was', () => {
    const r = failureReport({ reason: 'deadline-exceeded', written: {}, backupDir: '/x/y' })
    expect(r).toMatch(/^IMPORT DID NOT FINISH: deadline-exceeded/)
    expect(r).toMatch(/Nothing was written/)
  })

  it('reports per-collection counts, partly overwritten, and where the copy is', () => {
    const r = failureReport({ reason: 'interrupted (SIGINT)', written: { templates: 12, instances: 900, properties: 0 },
      inFlight: { name: 'instances', size: 450 }, backupDir: '/x/backups/2026-12-04T10-05-33Z-before-import' })
    expect(r).toMatch(/templates 12, instances 900, properties 0/)
    expect(r).toMatch(/up to 450 documents for instances was in flight/)
    expect(r).toMatch(/partly overwritten/)
    expect(r).toMatch(/2026-12-04T10-05-33Z-before-import/)
  })

  it('says so when no copy was saved because the project started empty', () => {
    const r = failureReport({ reason: 'x', written: { templates: 5 }, backupDir: null })
    expect(r).toMatch(/No copy was saved/)
  })

  it('treats an in-flight batch as possibly written even when the counts are zero', () => {
    const r = failureReport({ reason: 'x', written: {}, inFlight: { name: 'templates', size: 3 }, backupDir: '/b' })
    expect(r).toMatch(/partly overwritten/)
  })
})

describe('failure report and the copy: no claim of more than exists', () => {
  it('says there is no restore tool and what a full restore involves', () => {
    const r = failureReport({ reason: 'x', written: { templates: 1 }, backupDir: '/b/2026-before-import' })
    expect(r).toMatch(/safety net, not an undo/)
    expect(r).toMatch(/no restore tool/)
    expect(r).toMatch(/putting back every saved document, and deleting the documents the import added that were not in the copy/)
  })
  it('the prompt that asks for the phrase says the same', () => {
    const d = decideImport({ counts: filled, force: true, interactive: true })
    expect(d.message).toMatch(/no restore tool/)
  })
})

describe('summarizeCounts', () => {
  it('reports each collection and whether the whole is empty', () => {
    expect(summarizeCounts(empty).empty).toBe(true)
    const s = summarizeCounts({ ...empty, templates: 2, instances: null })
    expect(s.empty).toBe(false)
    expect(s.unreadable).toEqual(['instances'])
    expect(s.filled.map((r) => r.name)).toEqual(['templates'])
  })
})

// Pure side of the hidden password prompt.
const type = (s, chunks) => chunks.reduce(feedHiddenInput, s)
describe('hidden input keystrokes', () => {
  it('collects typed characters and finishes on Enter', () => {
    const s = type(newHiddenInput(), ['hun', 'ter2', '\r'])
    expect(s).toMatchObject({ buffer: 'hunter2', done: true, aborted: false })
  })
  it('a pasted chunk with its line ending works, and keys after Enter are ignored', () => {
    expect(type(newHiddenInput(), ['abc\nzzz'])).toMatchObject({ buffer: 'abc', done: true })
  })
  it('Backspace removes the last character; Ctrl-U clears the line', () => {
    expect(type(newHiddenInput(), ['abcd', '\u007f', '\b', 'x']).buffer).toBe('abx')
    expect(type(newHiddenInput(), ['abcd', '\u0015', 'q']).buffer).toBe('q')
    expect(type(newHiddenInput(), ['\u007f']).buffer).toBe('')
  })
  it('Backspace removes a whole character, not half of an emoji', () => {
    expect(type(newHiddenInput(), ['a😀', '\u007f']).buffer).toBe('a')
  })
  it('arrow keys and other escape sequences are swallowed, not typed', () => {
    expect(type(newHiddenInput(), ['ab', '\u001b[A', '\u001b[1;5C', 'c', '\u001bOP', 'd']).buffer).toBe('abcd')
  })
  it('an escape sequence split across chunks is still swallowed', () => {
    expect(type(newHiddenInput(), ['a', '\u001b', '[', 'B', 'b']).buffer).toBe('ab')
  })
  it('Tab and other control keys are ignored', () => {
    expect(type(newHiddenInput(), ['a\tb\u0001c']).buffer).toBe('abc')
  })
  it('Ctrl-C aborts; Ctrl-D aborts only on an empty line', () => {
    expect(type(newHiddenInput(), ['ab', '\u0003'])).toMatchObject({ aborted: true, done: false })
    expect(type(newHiddenInput(), ['\u0004']).aborted).toBe(true)
    expect(type(newHiddenInput(), ['ab', '\u0004']).aborted).toBe(false)
  })
  it('does not mutate the state it was given', () => {
    const s0 = newHiddenInput()
    feedHiddenInput(s0, 'abc\r')
    expect(s0).toEqual(newHiddenInput())
  })
})
