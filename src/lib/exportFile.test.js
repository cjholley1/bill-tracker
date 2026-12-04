import { describe, it, expect } from 'vitest'
import { buildExport, describeExport, describeDelivery, exportFileName, sameValue, ExportRefused, EXPORT_FORMAT, EXPORT_VERSION, EXPORT_SETTINGS } from './exportFile.js'

// A made-up store. Documents are given in a scrambled order on purpose, the way a
// listener hands them over.
class FakeTimestamp { constructor(s) { this.seconds = s; this.nanoseconds = 0 } }

const stored = () => ({
  templates: [
    { id: 'water', data: { name: 'Water', type: 'Expense', dueDay: 12, amount: 40, active: true, frequency: 'monthly', key: 'water' }, pending: false },
    { id: 'rent', data: { key: 'rent', name: 'Rent', type: 'Expense', dueDay: 1, amount: 900, active: true, frequency: 'monthly', nested: { z: 1, a: [{ y: 2, b: 1 }] } }, pending: false },
  ],
  instances: [
    { id: 'water_2026-12', data: { year: 2026, month: 12, name: 'Water', templateKey: 'water', amount: -40, paid: false }, pending: false },
    // a document with a field called "id" of its own: the folded in-memory object loses one of the two
    { id: 'rent_2026-12', data: { id: 'not-the-document-id', year: 2026, month: 12, name: 'Rent', templateKey: 'rent', amount: -900, paid: true }, pending: false },
  ],
  properties: [{ id: 'p1', data: { name: 'Elm Street', isRental: true }, pending: false }],
  missions: [],
  // plan exists; prefs and categories do not
  settings: [{ id: 'plan', data: { envelopes: [{ id: 'groceries', name: 'Groceries', pct: 30 }] }, pending: false }],
})

const NOW = new Date(2026, 11, 4, 9, 30, 0)
const SERVER = { templates: 'server', instances: 'server', properties: 'server', missions: 'server', settings: 'server' }
const make = (held, extra = {}) => buildExport({ held, source: SERVER, pendingWrites: false, now: NOW, build: 'abc1234 · 2026-12-04 09:30Z', ...extra })
const parse = (b) => JSON.parse(b.text)

describe('the file holds exactly what is stored', () => {
  it('says what it is, when, which build, and how much of each', () => {
    const f = parse(make(stored()))
    expect(f.format).toBe(EXPORT_FORMAT)
    expect(f.version).toBe(EXPORT_VERSION)
    expect(f.takenAt).toBe(NOW.toISOString())
    expect(f.build).toBe('abc1234 · 2026-12-04 09:30Z')
    expect(f.counts).toEqual({ templates: 2, instances: 2, properties: 1, missions: 0, settings: 1 })
    expect(f.settingsDocumentsCovered).toEqual(['plan', 'prefs', 'categories'])
    expect(f.dataSource.inStepWithServer).toBe(true)
    expect(f.dataSource.collections).toEqual(Object.fromEntries(Object.keys(SERVER).map((k) => [k, 'in-step-with-server'])))
    expect(f.dataSource.meaning).toMatch(/last contact.*dropped silently/)
    expect(JSON.stringify(f)).not.toMatch(/confirmedByServer/)
    expect(Object.keys(f.collections)).toEqual(['templates', 'instances', 'properties', 'missions', 'settings'])
  })

  it('each collection is { id, data } sorted by id, keys sorted at every level', () => {
    const f = parse(make(stored()))
    expect(f.collections.templates.map((d) => d.id)).toEqual(['rent', 'water'])
    expect(f.collections.instances.map((d) => d.id)).toEqual(['rent_2026-12', 'water_2026-12'])
    const rent = f.collections.templates[0]
    expect(Object.keys(rent)).toEqual(['id', 'data'])
    expect(Object.keys(rent.data)).toEqual(['active', 'amount', 'dueDay', 'frequency', 'key', 'name', 'nested', 'type'])
    expect(Object.keys(rent.data.nested)).toEqual(['a', 'z'])
    expect(Object.keys(rent.data.nested.a[0])).toEqual(['b', 'y'])
    expect(f.collections.templates[0].data.nested.a).toEqual([{ b: 1, y: 2 }])   // array order is kept
  })

  it('the data is the stored fields: the same values, nothing added, nothing taken', () => {
    const f = parse(make(stored()))
    const s = stored()
    for (const name of ['templates', 'instances', 'properties', 'settings']) {
      for (const d of s[name]) {
        const got = f.collections[name].find((x) => x.id === d.id)
        expect(got.data).toEqual(d.data)   // order-insensitive deep equality
      }
    }
  })

  it('a document with a field of its own called "id" keeps both, which an in-memory fold cannot', () => {
    const f = parse(make(stored()))
    const d = f.collections.instances.find((x) => x.id === 'rent_2026-12')
    expect(d.id).toBe('rent_2026-12')
    expect(d.data.id).toBe('not-the-document-id')
    // what the screens hold: { id: d.id, ...data } puts the field over the id
    const folded = { id: 'rent_2026-12', ...stored().instances[1].data }
    expect(folded.id).toBe('not-the-document-id')
  })

  it('a settings document that does not exist is absent, not invented', () => {
    const f = parse(make(stored()))
    expect(f.collections.settings.map((d) => d.id)).toEqual(['plan'])
    expect(f.counts.settings).toBe(1)
    const none = parse(make({ ...stored(), settings: [] }))
    expect(none.collections.settings).toEqual([])
    expect(none.counts.settings).toBe(0)
  })

  it('does not touch what it was given', () => {
    const s = stored()
    const before = JSON.stringify(s)
    make(s)
    expect(JSON.stringify(s)).toBe(before)
  })

  it('refuses to make a file while a collection has not loaded', () => {
    expect(() => make({ ...stored(), instances: null })).toThrow(/instances/)
  })

  it('two exports of the same store are the same bytes apart from the time', () => {
    const a = make(stored()).text
    const b = make({ ...stored(), templates: [...stored().templates].reverse() }).text
    expect(b).toBe(a)
  })
})

describe('what the owner is told about syncing', () => {
  const flagged = () => { const s = stored(); s.instances[0].pending = true; s.settings[0].pending = true; return s }

  it('nothing waiting: no warning, and the file says so', () => {
    const b = make(stored())
    expect(b.unsynced).toBe(false)
    expect(describeExport(b).warnings).toEqual([])
    expect(parse(b).syncState).toEqual({ documentsWithUnsyncedChanges: 0, anyWriteWaiting: false })
  })

  it('SDK says something is waiting and documents are flagged: counted, warned about, recorded', () => {
    const b = make(flagged(), { pendingWrites: true })
    expect(b.unsynced).toBe(true)
    expect(b.unsyncedDocuments).toBe(2)
    const w = describeExport(b).warnings
    expect(w).toHaveLength(1)
    expect(w[0]).toMatch(/^2 changes have not reached the server yet\. They are in the file/)
    expect(parse(b).syncState).toEqual({ documentsWithUnsyncedChanges: 2, anyWriteWaiting: true })
    // the pending change is IN the file: it is what the app holds
    expect(parse(b).collections.instances.find((d) => d.id === 'water_2026-12').data.paid).toBe(false)
  })

  it('one change reads in the singular', () => {
    const s = stored(); s.instances[0].pending = true
    expect(describeExport(make(s, { pendingWrites: true })).warnings[0]).toMatch(/^1 change has not reached the server yet\. It is in the file/)
  })

  it('SDK says NOTHING is waiting but a document is still flagged: the flag is stale, no warning, nothing counted', () => {
    const b = make(flagged(), { pendingWrites: false })
    expect(b.unsynced).toBe(false)
    expect(b.unsyncedDocuments).toBe(0)
    expect(b.unsyncedUnknown).toBe(false)
    expect(describeExport(b).warnings).toEqual([])
    expect(parse(b).syncState).toEqual({ documentsWithUnsyncedChanges: 0, anyWriteWaiting: false })
  })

  it('a waiting write that no document shows (a deletion) still warns', () => {
    const b = make(stored(), { pendingWrites: true })
    expect(b.unsynced).toBe(true)
    expect(b.unsyncedDocuments).toBe(0)
    expect(describeExport(b).warnings[0]).toMatch(/deletion/)
  })

  it('when the SDK could not be asked, flagged documents still warn, and with none the file says unknown', () => {
    const f = make(flagged(), { pendingWrites: null })
    expect(f.unsynced).toBe(true)
    expect(f.unsyncedDocuments).toBe(2)
    const b = make(stored(), { pendingWrites: null })
    expect(parse(b).syncState.anyWriteWaiting).toBeNull()
    expect(describeExport(b).warnings[0]).toMatch(/could not check/)
  })
})

describe('confirmed by the server, or only the phone\'s own copy', () => {
  const CACHE = { ...SERVER, instances: 'cache' }
  it('a collection straight from the cache is said to be, in the file and on screen', () => {
    const b = make(stored(), { source: CACHE })
    expect(b.inStepWithServer).toBe(false)
    const f = parse(b)
    expect(f.dataSource.inStepWithServer).toBe(false)
    expect(f.dataSource.collections.instances).toBe('phone-cache')
    expect(f.dataSource.collections.templates).toBe('in-step-with-server')
    expect(describeExport(b).warnings[0]).toMatch(/phone's own copy.*had not confirmed it when the app last heard from it/)
    expect(describeExport(b).note).toBeNull()
  })
  it('an unknown source is not claimed as confirmed', () => {
    const b = make(stored(), { source: {} })
    expect(parse(b).dataSource.collections.templates).toBe('unknown')
    expect(b.inStepWithServer).toBe(false)
  })
  it('in step with the server: says so as of the last contact, never "confirmed" or "up to date"', () => {
    const d = describeExport(make(stored()))
    expect(d.note).toBe('The data matched the server when the app last heard from it. A connection that has since dropped is not noticed at once.')
    expect(d.note).not.toMatch(/up to date|is confirmed|are confirmed/i)
  })
  it('nothing in the phone and nothing from the server is refused, not saved as "0 bills and 0 rows"', () => {
    const empty = { templates: [], instances: [], properties: [], missions: [], settings: [] }
    expect(() => make(empty, { source: CACHE })).toThrow(ExportRefused)
    expect(() => make(empty, { source: CACHE })).toThrow(/no stored copy.*nothing to put in a file/)
  })
  it('a ledger the server confirmed as empty is a real answer and is saved', () => {
    const empty = { templates: [], instances: [], properties: [], missions: [], settings: [] }
    const b = make(empty)
    expect(parse(b).counts).toEqual({ templates: 0, instances: 0, properties: 0, missions: 0, settings: 0 })
  })
  it('a cache with something in it is exported, with the warning', () => {
    expect(() => make(stored(), { source: { ...CACHE, templates: 'cache' } })).not.toThrow()
  })
})

describe('values plain JSON cannot hold', () => {
  const withOdd = () => {
    const s = stored()
    s.instances[0].data.paidAt = new FakeTimestamp(1796000000)
    s.instances[0].data.ratio = NaN
    s.templates[0].data.big = Infinity
    s.templates[1].data.gone = undefined
    return s
  }

  it('are saved as something close, listed in the file, and warned about', () => {
    const b = make(withOdd())
    expect(b.changed.length).toBe(4)
    const f = parse(b)
    expect(f.valuesNotHeldExactly.map((c) => `${c.collection}/${c.doc}.${c.field}`).sort())
      .toEqual(['instances/water_2026-12.paidAt', 'instances/water_2026-12.ratio', 'templates/rent.gone', 'templates/water.big'].sort())
    expect(f.valuesNotHeldExactly.find((c) => c.field === 'ratio')).toMatchObject({ kind: 'NaN' })
    const w = describeExport(b).warnings
    expect(w.some((x) => /4 values could not be held exactly/.test(x))).toBe(true)
  })

  it('the export still saves: it is never the reason there is no file', () => {
    const b = make(withOdd())
    expect(b.text.length).toBeGreaterThan(100)
    expect(parse(b).counts.instances).toBe(2)
  })

  it('a stored -0 is not reported (it is saved as 0, which the app treats as the same figure)', () => {
    const s = stored()
    s.instances[0].data.amount = -0
    expect(make(s).changed).toEqual([])
  })

  it('a clean store lists nothing', () => {
    expect(parse(make(stored())).valuesNotHeldExactly).toEqual([])
  })
})

describe('the file name', () => {
  it('carries the local date and nothing else', () => {
    expect(exportFileName(new Date(2026, 0, 5, 23, 59))).toBe('bill-tracker-export-2026-01-05.json')
    expect(exportFileName(new Date(2026, 11, 31, 0, 0))).toBe('bill-tracker-export-2026-12-31.json')
    expect(make(stored()).fileName).toBe('bill-tracker-export-2026-12-04.json')
  })
})

describe('what the owner reads', () => {
  it('says how many bills and rows are in the file', () => {
    const { summary } = describeExport(make(stored()))
    expect(summary).toBe('2 bills and 2 rows (one per bill per month), 1 property, 0 missions and 1 of the 3 settings documents (plan, prefs, categories).')
  })

  it('says exactly what the phone reported, and no more', () => {
    const shared = describeDelivery({ outcome: 'shared' }, 'f.json')
    expect(shared.text).toBe("The phone's share sheet reported f.json as shared. The phone does not tell the app where you put it, so look there once to be sure.")
    const dl = describeDelivery({ outcome: 'download-started' }, 'f.json')
    expect(dl.text).toBe('The phone was asked to download f.json. It does not tell the app whether the download finished, so look in your Downloads folder.')
    expect(dl.tone).toBe('info')   // not the green of a finished job
    for (const t of [shared.text, dl.text]) expect(t).not.toMatch(/\b(saved|done|success|complete)/i)
    expect(describeDelivery({ outcome: 'cancelled' }, 'f.json').text).toMatch(/Nothing was saved/)
    const refused = describeDelivery({ outcome: 'refused', reason: 'NotAllowedError: Permission denied' }, 'f.json')
    expect(refused.tone).toBe('bad')
    expect(refused.text).toMatch(/would not take the file \(NotAllowedError: Permission denied\)\. Nothing was saved\./)
  })
})

describe('the read-back check proves something', () => {
  it('sameValue ignores key order, tells 0 from -0 only as the same figure, and sees every other difference', () => {
    expect(sameValue({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true)
    expect(sameValue({ a: 0 }, { a: -0 })).toBe(true)
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false)
    expect(sameValue({ a: 1 }, { a: 1, b: 1 })).toBe(false)
    expect(sameValue({ a: 1, b: 1 }, { a: 1, c: 1 })).toBe(false)
    expect(sameValue([1, 2], [2, 1])).toBe(false)
    expect(sameValue([1], { 0: 1 })).toBe(false)
    expect(sameValue('1', 1)).toBe(false)
    expect(sameValue(null, {})).toBe(false)
    expect(sameValue(undefined, null)).toBe(false)
  })
  it('a document the file would hold differently from how it is stored makes the export fail, not pass', () => {
    // A key called __proto__ is silently lost when an object is rebuilt with out[key] = value.
    // The ids-and-data check against the cleaned copy cannot see that (the copy lost it too);
    // the comparison with the held document does.
    const s = stored()
    s.properties[0].data = JSON.parse('{"__proto__": {"x": 1}, "name": "Elm Street"}')
    expect(() => make(s)).toThrow(/properties\/p1" differently from how it is stored/)
  })
})

describe('byte count', () => {
  it('counts bytes, not characters', () => {
    const s = stored()
    s.properties[0].data.name = 'Café Ünïcode ✓'
    const b = make(s)
    expect(b.bytes).toBe(new TextEncoder().encode(b.text).length)
    expect(b.bytes).toBeGreaterThan(b.text.length)
  })
})

describe('settings documents named', () => {
  it('the three the app uses, in the file and in what the owner reads', () => {
    expect(EXPORT_SETTINGS).toEqual(['plan', 'prefs', 'categories'])
    expect(describeExport(make(stored())).summary).toMatch(/of the 3 settings documents \(plan, prefs, categories\)/)
  })
})
