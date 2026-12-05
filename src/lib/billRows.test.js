import { describe, it, expect } from 'vitest'
import { planBillRows, billChangeRemovesRows, rowsFromRecord, recordOf, pendingBillEdit, pendingBillRows } from './billRows'
import { planMonthWrites, rowIdFields } from './materialize'
import { isAdhoc } from './frequency'
import { cmpMonth, addMonths } from './dates'
import { signed, templateChanges, billRowPatch, dormantRemovable, earlierFigures, staleScheduleRows, scheduleChanged } from './writeGuards'

// Synthetic household only.
const TODAY = { y: 2026, m: 12, day: 4 }
const T = [
  { id: 'elm-street-rent', key: 'elm-street-rent', name: 'ELM STREET RENT', category: 'Bill', type: 'Expense', amount: -1200, dueDay: 5, dueLabel: '5th', autopay: false, active: true, frequency: 'monthly' },
  { id: 'electric-co-op', key: 'electric-co-op', name: 'ELECTRIC CO-OP', category: 'Utilities', type: 'Expense', amount: 0, dueDay: 12, dueLabel: '12th', autopay: true, active: true, frequency: 'monthly' },
  { id: 'paycheck', key: 'paycheck', name: 'PAYCHECK', category: 'Income', type: 'Income', amount: 2100, dueDay: null, autopay: false, active: true, frequency: 'biweekly', anchorDate: '2026-11-06' },
  { id: 'water', key: 'water', name: 'WATER', category: 'Utilities', type: 'Expense', amount: -90, dueDay: 20, dueLabel: '20th', autopay: false, active: true, frequency: 'quarterly', nextDue: { year: 2027, month: 1 } },
]
const effectiveAmount = (t) => (t.amount ? t.amount : t.key === 'electric-co-op' ? -85.5 : 0)
const ctxOf = (stored) => ({
  templates: T, stored, byId: new Map(stored.map((r) => [r.id, r])), today: TODAY, effectiveAmount, paidContribution: () => 0,
})

// The row part of saveTemplate as it stood before this change, with each
// write recorded instead of sent.
function referenceBillRows(t, changed, stored, today) {
  const out = { deletes: [], patches: [], kept: 0 }
  const affected = stored.filter((i) =>
    i.templateKey === t.key && !i.paid && !isAdhoc(i.id) &&
    cmpMonth(i.year, i.month, today.y, today.m) >= 0)
  const pastRows = t.amount ? [] : stored.filter((i) =>
    i.templateKey === t.key && cmpMonth(i.year, i.month, today.y, today.m) <= 0)
  const appFigures = (i) => [signed(t.type, t.amount), signed(t.type, effectiveAmount(t)), ...earlierFigures(i, pastRows)]
  if (changed.active === false) {
    for (const i of affected) {
      if (cmpMonth(i.year, i.month, today.y, today.m) <= 0) continue
      if (dormantRemovable(i, 'amount' in changed ? [...appFigures(i), changed.amount] : appFigures(i))) out.deletes.push(i.id)
      else out.kept++
    }
    return out
  }
  const stale = scheduleChanged(t, changed)
    ? staleScheduleRows({ ...t, ...changed }, stored, today,
      (i) => ('amount' in changed ? [...appFigures(i), changed.amount] : appFigures(i)))
    : { removable: [], kept: 0 }
  const gone = new Set(stale.removable.map((i) => i.id))
  for (const i of stale.removable) out.deletes.push(i.id)
  out.kept = stale.kept
  for (const i of affected) {
    if (gone.has(i.id)) continue
    const patch = billRowPatch(t, changed, i, appFigures(i))
    if (Object.keys(patch).length) out.patches.push([i.id, patch])
  }
  return out
}
const flat = (p) => ({ deletes: p.removed.map((i) => i.id), patches: p.patched.map(([i, x]) => [i.id, x]), kept: p.kept })

function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}
function yearOfRows() {
  let stored = []
  for (let k = -1; k <= 8; k++) {
    const { y, m } = addMonths(TODAY.y, TODAY.m, k)
    const p = planMonthWrites(y, m, ctxOf(stored))
    stored = [...stored, ...p.creates.map((c) => ({ id: c.id, ...c.data }))]
  }
  return stored
}

const EDITS = [
  ['dormant', { active: false }],
  ['new figure', { amount: '1250' }],
  ['new day', { dueDay: '9' }],
  ['dormant with a new figure', { active: false, amount: '1250' }],
  ['every two weeks from another date', { anchorDate: '2026-11-13' }],
  ['quarterly from another month', { nextDue: { year: 2027, month: 2 } }],
  ['quarterly to monthly', { frequency: 'monthly' }],
  ['a new day and a new figure', { dueDay: '9', amount: '1250' }],
  ['quarterly from another month at a new figure', { nextDue: { year: 2027, month: 2 }, amount: '1250' }],
  ['every two weeks from another date at a new figure', { anchorDate: '2026-11-13', amount: '1250' }],
]

describe('a bill edit\'s rows, judged by planBillRows: the same as before for every edit', () => {
  it('over rows as opened and rows changed by hand', () => {
    const rand = rng(5)
    let compared = 0
    for (let round = 0; round < 25; round++) {
      const stored = yearOfRows().map((r) => {
        const x = rand()
        if (x < 0.1) return { ...r, amount: -333, userOverride: true }
        if (x < 0.18) return { ...r, notes: 'card expired' }
        if (x < 0.25) return { ...r, paid: true, userOverride: true }
        // already showing the figure the edit is about to give the bill
        if (x < 0.32) return { ...r, amount: r.type === 'Income' ? 1250 : -1250 }
        return r
      })
      for (const t of T) {
        for (const [, form] of EDITS) {
          const changed = templateChanges(t, { ...t, amount: Math.abs(t.amount), ...form })
          if (!Object.keys(changed).length) continue
          const want = referenceBillRows(t, changed, stored, TODAY)
          expect(flat(planBillRows(t, changed, stored, TODAY, effectiveAmount)), `${t.key} ${JSON.stringify(changed)}`).toEqual(want)
          compared++
        }
      }
    }
    expect(compared).toBeGreaterThan(300)
  })

  it('the edits above really remove and patch rows', () => {
    const stored = yearOfRows()
    const rent = T[0]
    expect(planBillRows(rent, templateChanges(rent, { ...rent, amount: 1200, active: false }), stored, TODAY, effectiveAmount).removed.length).toBeGreaterThan(5)
    expect(planBillRows(rent, templateChanges(rent, { ...rent, amount: 1250 }), stored, TODAY, effectiveAmount).patched.length).toBeGreaterThan(5)
    const water = T[3]
    expect(planBillRows(water, templateChanges(water, { ...water, amount: 90, nextDue: { year: 2027, month: 2 } }), stored, TODAY, effectiveAmount).removed.length).toBeGreaterThan(0)
  })

  it('a row that holds only a change made while it was shown is never patched or removed', () => {
    const stored = yearOfRows()
    const rent = T[0]
    const id = 'elm-street-rent_2027-03'
    const at = stored.findIndex((r) => r.id === id)
    stored[at] = { id, ...rowIdFields(stored[at]), notes: '' }
    for (const form of [{ active: false }, { amount: 1250 }, { dueDay: '9' }]) {
      const p = planBillRows(rent, templateChanges(rent, { ...rent, amount: 1200, ...form }), stored, TODAY, effectiveAmount)
      expect([...p.removed.map((i) => i.id), ...p.patched.map(([i]) => i.id)]).not.toContain(id)
    }
  })

  it('which edits can remove rows', () => {
    expect(billChangeRemovesRows(T[0], { active: false })).toBe(true)
    expect(billChangeRemovesRows(T[0], { dueDay: 9 })).toBe(true)
    expect(billChangeRemovesRows(T[0], { amount: -1250 })).toBe(false)
    expect(billChangeRemovesRows(T[0], { name: 'ELM ST RENT' })).toBe(false)
  })
})

describe('bill edits made before the view is confirmed: judged once, from the bill as its rows last saw it', () => {
  const gym = { id: 'gym', key: 'gym', name: 'GYM', category: 'Bill', type: 'Expense', amount: -10, dueDay: 5, dueLabel: '5th', autopay: false, active: true, frequency: 'monthly' }
  const row = (m, over = {}) => ({ id: `gym_2027-0${m}`, templateKey: 'gym', year: 2027, month: m, seq: 1, name: 'GYM', category: 'Bill', type: 'Expense', dueDay: 5, dueLabel: '5th', amount: -10, autopay: false, paid: false, userOverride: false, notes: '', estimated: false, ...over })
  const eff = (t) => t.amount
  // The bill as the SDK shows it after a local save: the fields and the record.
  const saveOffline = (t, form) => {
    const changed = templateChanges(t, form)
    return { ...t, ...changed, rowsFrom: rowsFromRecord(t, changed) }
  }

  it('two figure changes (10 to 20, then 20 to 30) leave the rows at 30', () => {
    let t = saveOffline(gym, { amount: 20 })
    t = saveOffline(t, { amount: 30 })
    expect(t.rowsFrom).toEqual({ fields: { amount: -10 }, absent: [] })
    const [j] = pendingBillRows([t], [row(1), row(2)], TODAY, eff)
    expect(j.before.amount).toBe(-10)
    expect(j.changed).toEqual({ amount: -30 })
    expect(j.plan.patched.map(([r, p]) => [r.id, p.amount])).toEqual([['gym_2027-01', -30], ['gym_2027-02', -30]])
  })

  it('any number of edits to several bills: each ends with the rows its last state calls for', () => {
    const rand = rng(17)
    for (let round = 0; round < 60; round++) {
      const bills = [gym, { ...gym, id: 'pool', key: 'pool', name: 'POOL', amount: -40 }]
      const stored = bills.flatMap((b) => [1, 2, 3].map((m) => ({ ...row(m), id: `${b.key}_2027-0${m}`, templateKey: b.key, name: b.name, amount: b.amount })))
      const now = bills.map((b) => {
        let t = b
        const n = 1 + Math.floor(rand() * 4)
        for (let k = 0; k < n; k++) {
          const x = rand()
          const form = x < 0.6 ? { amount: 10 + Math.floor(rand() * 5) * 10 } : x < 0.8 ? { dueDay: String(3 + Math.floor(rand() * 3)) } : { active: rand() < 0.5 }
          t = saveOffline(t, form)
        }
        return t
      })
      // judged in one go, against what the rows would have become edit by edit with a confirmed view each time
      for (const j of pendingBillRows(now, stored, TODAY, eff)) {
        const { rowsFrom: _r, ...last } = j.t
        const rows = stored.filter((r) => r.templateKey === last.key)
        const after = rows.map((r) => {
          if (!j.plan) return r
          if (j.plan.removed.some((x) => x.id === r.id)) return null
          const p = j.plan.patched.find(([x]) => x.id === r.id)
          return p ? { ...r, ...p[1] } : r
        }).filter(Boolean)
        if (last.active === false) {
          expect(after.filter((r) => r.month > 0 && cmpMonth(r.year, r.month, TODAY.y, TODAY.m) > 0)).toEqual([])
        } else {
          for (const r of after) {
            expect(r.amount, `${last.key} ${JSON.stringify(j.changed)}`).toBe(last.amount)
            expect(Number(r.dueDay)).toBe(Number(last.dueDay))
          }
        }
      }
    }
  })

  it('edits that cancel out leave the rows alone; only the record is removed', () => {
    let t = saveOffline(gym, { active: false })
    t = saveOffline(t, { active: true })
    const [j] = pendingBillRows([t], [row(1)], TODAY, eff)
    expect(j.changed).toEqual({})
    expect(j.plan).toBe(null)
  })

  it('a field the bill did not have is recorded as absent and compared as such', () => {
    const q = { ...gym, frequency: 'quarterly' }
    const t = saveOffline(q, { nextDue: { year: 2027, month: 2 } })
    expect(t.rowsFrom).toEqual({ fields: {}, absent: ['nextDue'] })
    const p = pendingBillEdit(t)
    expect('nextDue' in p.before).toBe(false)
    expect(p.changed).toEqual({ nextDue: { year: 2027, month: 2 } })
  })

  it('a bill without a record is never judged: a ledger with nothing pending gets no write', () => {
    expect(pendingBillEdit(gym)).toBe(null)
    expect(pendingBillRows([gym, { ...gym, id: 'x', key: 'x', active: false }], [row(1), row(2)], TODAY, eff)).toEqual([])
  })
})

// Shapes only a hand-edited document can hold.
const MALFORMED_RECORDS = [{}, [], { fields: 5 }, 'amount', 7, null, { fields: {}, absent: 3 }, { fields: {}, absent: { amount: true } },
  { fields: [], absent: [] }, { fields: {}, absent: [1] }, { fields: 'ab' }, { fields: ['amount'] }]

describe('a record of any other shape', () => {
  it.each(MALFORMED_RECORDS.map((r) => [JSON.stringify(r), r]))('%s: judged as nothing to do, so it is removed and no row is written', (_name, r) => {
    const t = { ...T.find((x) => x.type === 'Expense' && x.amount), rowsFrom: r }
    expect(() => pendingBillEdit(t)).not.toThrow()
    const [j] = pendingBillRows([t], [], TODAY, effectiveAmount)
    expect(j.plan).toBe(null)
    expect(j.changed).toEqual({})
    // an edit on top of it starts a sound record of its own
    expect(rowsFromRecord(t, { amount: -20 })).toEqual({ fields: { amount: t.amount }, absent: [] })
  })
  it('a sound record reads as itself; either part may be missing', () => {
    expect(recordOf({ fields: { amount: -10 }, absent: ['nextDue'] })).toEqual({ fields: { amount: -10 }, absent: ['nextDue'] })
    expect(recordOf({ absent: ['nextDue'] })).toEqual({ fields: {}, absent: ['nextDue'] })
    expect(recordOf({ fields: { amount: -10 } })).toEqual({ fields: { amount: -10 }, absent: [] })
  })
  it('a bill with no record field at all is not judged', () => {
    expect(pendingBillEdit({ ...T[0] })).toBe(null)
    expect(pendingBillRows([{ ...T[0], rowsFrom: undefined }], [], TODAY, effectiveAmount)).toEqual([])
  })
})
