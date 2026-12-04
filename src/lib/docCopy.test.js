import { describe, it, expect } from 'vitest'
import { findLossy, inspectDocs, describeLossy, verifyCopy, lossyPolicy, flattenValue, flattenDocs, exportOutcome, EXIT_SAVED_WITH_CHANGES } from './docCopy'

// Stand-ins for the Firestore classes: plain JSON would flatten them.
class Timestamp { constructor() { this.seconds = 1; this.nanoseconds = 2 } }
class GeoPoint { constructor() { this.latitude = 1; this.longitude = 2 } }
class DocumentReference { constructor() { this.path = 'a/b' } }
class Bytes { constructor() { this._bytes = new Uint8Array(2) } }

const kinds = (v) => findLossy(v).map((x) => `${x.path}:${x.kind}`)

describe('findLossy', () => {
  it('passes plain data: numbers, strings, booleans, null, plain objects, arrays, nested', () => {
    expect(findLossy({ a: 1, b: 'x', c: true, d: null, e: [1, 'y', { f: 2.5 }], g: { h: { i: [] } }, n: -3 })).toEqual([])
    expect(findLossy(Object.assign(Object.create(null), { a: 1 }))).toEqual([])
  })

  it('reports Firestore value types by what they are, with the field path', () => {
    expect(kinds({ when: new Timestamp() })).toEqual(['when:Timestamp (not plain data)'])
    expect(kinds({ a: { pin: new GeoPoint() } })).toEqual(['a.pin:GeoPoint (not plain data)'])
    expect(kinds({ ref: new DocumentReference() })).toEqual(['ref:DocumentReference (not plain data)'])
    expect(kinds({ raw: new Bytes() })).toEqual(['raw:Bytes (not plain data)'])
    expect(kinds({ list: [1, new Timestamp()] })).toEqual(['list[1]:Timestamp (not plain data)'])
  })

  it('reports numbers and values JSON would change', () => {
    expect(kinds({ a: NaN })).toEqual(['a:NaN'])
    expect(kinds({ a: Infinity, b: -Infinity })).toEqual(['a:Infinity', 'b:Infinity'])
    expect(kinds({ a: undefined })).toEqual(['a:undefined'])
    expect(kinds({ a: [undefined] })).toEqual(['a[0]:undefined'])
    expect(kinds({ a: 10n })).toEqual(['a:bigint'])
    expect(kinds({ a: new Date(0) })).toEqual(['a:Date'])
    expect(kinds({ a: () => 1 })).toEqual(['a:function'])
    // eslint-disable-next-line no-sparse-arrays
    expect(kinds({ a: [1, , 3] })).toEqual(['a[1]:empty array slot'])
  })

  it('does not loop on a cycle, and a shared (non-cyclic) object is fine', () => {
    const a = { x: 1 }; a.self = a
    expect(kinds(a)).toEqual(['self:circular reference'])
    const shared = { n: 1 }
    expect(findLossy({ p: shared, q: shared })).toEqual([])
  })

  it('a document that is itself not plain is reported as the document', () => {
    expect(findLossy(new Timestamp())[0].path).toBe('(document)')
  })
})

describe('negative zero is the one value allowed to change', () => {
  it('is not reported, anywhere in a document', () => {
    expect(findLossy({ amount: -0, list: [-0, { x: -0 }] })).toEqual([])
  })

  it('a ledger holding -0 exports: it passes the check and is written as 0', () => {
    const docs = [{ id: 'a', data: { amount: -0, name: 'Elm Street Rent' } }, { id: 'b', data: { amount: -120 } }]
    expect(inspectDocs('instances', docs).lossy).toEqual([])
    const file = JSON.stringify(docs.map((d) => ({ id: d.id, ...d.data })), null, 1)   // what the export writes
    expect(JSON.parse(file)[0].amount).toBe(0)
    expect(Object.is(JSON.parse(file)[0].amount, 0)).toBe(true)
  })

  it('a ledger holding -0 gets a before-import copy that verifies', () => {
    const docs = [{ id: 'a', data: { amount: -0 } }, { id: 'b', data: { rows: [-0, 5] } }]
    expect(inspectDocs('instances', docs).lossy).toEqual([])
    const parsed = JSON.parse(JSON.stringify(docs))
    expect(parsed[0].data.amount).toBe(0)
    expect(verifyCopy(docs, parsed)).toBe(null)
  })

  it('other numbers JSON cannot carry are still stops', () => {
    expect(kinds({ a: NaN, b: Infinity, c: -Infinity })).toEqual(['a:NaN', 'b:Infinity', 'c:Infinity'])
  })
})

describe('inspectDocs and describeLossy', () => {
  it('names collection, document and field, and notes own id fields', () => {
    const r = inspectDocs('instances', [{ id: 'a', data: { id: 'x', t: new Timestamp() } }, { id: 'b', data: { n: 1 } }])
    expect(r.lossy).toEqual([{ collection: 'instances', doc: 'a', path: 't', kind: 'Timestamp (not plain data)' }])
    expect(r.ownId).toEqual([{ collection: 'instances', doc: 'a' }])
    expect(describeLossy(r.lossy)).toBe('  instances/a  field "t": Timestamp (not plain data)')
  })
  it('truncates a long list', () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ collection: 'c', doc: `d${i}`, path: 'f', kind: 'NaN' }))
    expect(describeLossy(items, 3).split('\n')).toHaveLength(4)
    expect(describeLossy(items, 3)).toMatch(/and 5 more/)
  })
})

describe('verifyCopy: the read-back compares ids and data, not only the number', () => {
  const docs = [{ id: 'a', data: { n: 1 } }, { id: 'b', data: { id: 'own', n: 2 } }]
  const roundTrip = (v) => JSON.parse(JSON.stringify(v))

  it('accepts a faithful copy, in any order, including a document with its own "id" field', () => {
    expect(verifyCopy(docs, roundTrip(docs))).toBe(null)
    expect(verifyCopy(docs, roundTrip([...docs].reverse()))).toBe(null)
  })
  it('rejects the same number of documents under a different id', () => {
    const bad = roundTrip(docs); bad[1].id = 'c'
    expect(verifyCopy(docs, bad)).toMatch(/set of document ids differs/)
  })
  it('rejects a duplicated id that hides a missing one', () => {
    const bad = roundTrip(docs); bad[1].id = 'a'
    expect(verifyCopy(docs, bad)).toMatch(/set of document ids differs/)
  })
  it('rejects a changed value, a wrong count and a non-list', () => {
    const changed = roundTrip(docs); changed[0].data.n = 9
    expect(verifyCopy(docs, changed)).toMatch(/document "a" does not read back/)
    expect(verifyCopy(docs, roundTrip(docs).slice(1))).toMatch(/holds 1 documents, expected 2/)
    expect(verifyCopy(docs, { a: 1 })).toMatch(/not a list/)
    expect(verifyCopy(docs, [null, null])).toMatch(/set of document ids differs/)
  })
})

describe('lossyPolicy: each script answers an odd value its own way', () => {
  const some = [{ collection: 'instances', doc: 'a', path: 'x', kind: 'NaN' }]
  it('with nothing odd, both scripts carry on', () => {
    expect(lossyPolicy('export', []).action).toBe('ok')
    expect(lossyPolicy('import-copy', []).action).toBe('ok')
  })
  it('the before-import copy stops: an unfaithful copy is not acceptable', () => {
    expect(lossyPolicy('import-copy', some).action).toBe('stop')
  })
  it('the export saves and warns: it must never be the reason there is no snapshot', () => {
    expect(lossyPolicy('export', some).action).toBe('save-and-warn')
  })
  it('an unknown mode stops, the safe answer', () => {
    for (const m of [undefined, '', 'Export', 'backup']) expect(lossyPolicy(m, some).action).toBe('stop')
  })
})

describe('flattenValue: the export saves the nearest plain value and says what it did', () => {
  class Timestamp { constructor() { this.seconds = 5; this.nanoseconds = 6 } toJSON() { return { seconds: this.seconds, nanoseconds: this.nanoseconds } } }
  class DocumentReference { constructor() { this.path = 'a/b' } }

  it('leaves plain data exactly as it is, with no changes, and -0 as 0', () => {
    const data = { a: 1, b: 'x', c: [true, null, { d: 2 }], z: -0 }
    const f = flattenValue(data)
    expect(f.changes).toEqual([])
    expect(f.value).toEqual({ a: 1, b: 'x', c: [true, null, { d: 2 }], z: 0 })
    expect(f.value).not.toBe(data)
  })

  it('NaN and Infinity are saved as null, and the change says so', () => {
    const f = flattenValue({ a: NaN, b: [Infinity] })
    expect(f.value).toEqual({ a: null, b: [null] })
    expect(f.changes).toEqual([
      { path: 'a', kind: 'NaN', savedAs: 'null' },
      { path: 'b[0]', kind: 'Infinity', savedAs: 'null' },
    ])
  })

  it('undefined is left out of an object and becomes null in a list', () => {
    const f = flattenValue({ a: undefined, b: [undefined, 1] })
    expect(f.value).toEqual({ b: [null, 1] })
    expect(f.changes.map((c) => `${c.path}:${c.savedAs}`)).toEqual(['a:left out', 'b[0]:null'])
  })

  it('a Timestamp is saved as what its own toJSON gives; a reference with none is saved as null', () => {
    const f = flattenValue({ when: new Timestamp(), ref: new DocumentReference() })
    expect(f.value).toEqual({ when: { seconds: 5, nanoseconds: 6 }, ref: null })
    expect(f.changes.find((c) => c.path === 'when').savedAs).toBe('{"seconds":5,"nanoseconds":6}')
    expect(f.changes.find((c) => c.path === 'ref').savedAs).toBe('null')
  })

  it('a bigint, a Date, an invalid Date and a cycle do not throw: they become text or null', () => {
    const a = { n: 1 }; a.self = a
    const f = flattenValue({ big: 12345678901234567890n, d: new Date('2026-01-02T03:04:05.000Z'), bad: new Date(NaN), a })
    expect(f.value.big).toBe('12345678901234567890')
    expect(f.value.d).toBe('2026-01-02T03:04:05.000Z')
    expect(f.value.bad).toBe(null)
    expect(f.value.a).toEqual({ n: 1, self: null })
    expect(() => JSON.stringify(f.value)).not.toThrow()
  })

  it('its output always survives JSON.stringify, whatever went in', () => {
    const weird = { a: NaN, b: [undefined, () => 1, Symbol('s')], c: new Date(0), d: 10n, e: new DocumentReference() }
    expect(() => JSON.stringify(flattenValue(weird).value)).not.toThrow()
  })

  it('flattenDocs names collection and document in each change', () => {
    const f = flattenDocs('instances', [{ id: 'a', data: { x: NaN } }, { id: 'b', data: { x: 1 } }])
    expect(f.docs).toEqual([{ id: 'a', data: { x: null } }, { id: 'b', data: { x: 1 } }])
    expect(f.changes).toEqual([{ collection: 'instances', doc: 'a', path: 'x', kind: 'NaN', savedAs: 'null' }])
  })
})

describe('exportOutcome: what the export says last, and how it exits', () => {
  const change = { collection: 'instances', doc: 'a', path: 'when', kind: 'Timestamp (not plain data)', savedAs: '{"seconds":5}' }

  it('exit code 0 and no message when everything was saved exactly', () => {
    expect(exportOutcome({ changes: [], ownId: [] })).toEqual({ exitCode: 0, message: '' })
    expect(exportOutcome({})).toEqual({ exitCode: 0, message: '' })
  })

  it('exit code 3, distinct from failure (1) and success (0), when a value was saved as something else', () => {
    const o = exportOutcome({ changes: [change], ownId: [] })
    expect(o.exitCode).toBe(EXIT_SAVED_WITH_CHANGES)
    expect([0, 1]).not.toContain(o.exitCode)
  })

  it('the message names document, field, what it was and what it was saved as, and says the snapshot was saved', () => {
    const m = exportOutcome({ changes: [change] }).message
    expect(m).toMatch(/SNAPSHOT WAS SAVED/)
    expect(m).toContain('instances/a')
    expect(m).toContain('field "when"')
    expect(m).toContain('Timestamp (not plain data)')
    expect(m).toContain('saved as {"seconds":5}')
    expect(m).toMatch(/previous snapshot is kept/)
  })

  it('a document with its own "id" field also makes it exit 3 and is listed', () => {
    const o = exportOutcome({ changes: [], ownId: [{ collection: 'templates', doc: 't1' }] })
    expect(o.exitCode).toBe(3)
    expect(o.message).toContain('templates/t1')
    expect(o.message).toMatch(/field called "id"/)
  })

  it('a long list is cut at twenty, with the rest counted', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ ...change, doc: `d${i}` }))
    const m = exportOutcome({ changes: many }).message
    expect(m).toMatch(/25 value\(s\)/)
    expect(m).toMatch(/and 5 more/)
    expect(m).not.toContain('d24')
  })
})
