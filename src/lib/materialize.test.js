import { describe, it, expect } from 'vitest'
import { planMonthWrites, fillPartialRows, overlayRows, plannedIds, fillKey, opsToSend, rowIdFields, isPartialRow, newRow, canOpen, isConfirmed, viewConfirmed, VIEW_FOR } from './materialize'
import { planMonth, keptIds, instanceId, isAdhoc, adhocInstanceId } from './frequency'
import { cmpMonth, addMonths } from './dates'
import { accountKindOf } from './projections'
import { signed, storedAmount, amountFollowsTemplate, planInstanceEdit } from './writeGuards'

// Synthetic household only.
const TODAY = { y: 2026, m: 12, day: 4 }
const T = [
  { id: 'elm-street-rent', key: 'elm-street-rent', name: 'ELM STREET RENT', category: 'Bill', type: 'Expense', amount: -1200, dueDay: 5, dueLabel: '5th', autopay: false, active: true, frequency: 'monthly' },
  { id: 'electric-co-op', key: 'electric-co-op', name: 'ELECTRIC CO-OP', category: 'Utilities', type: 'Expense', amount: 0, dueDay: 12, dueLabel: '12th', autopay: true, active: true, frequency: 'monthly' },
  { id: 'paycheck', key: 'paycheck', name: 'PAYCHECK', category: 'Income', type: 'Income', amount: 2100, dueDay: null, autopay: false, active: true, frequency: 'biweekly', anchorDate: '2026-11-06' },
  { id: 'water', key: 'water', name: 'WATER', category: 'Utilities', type: 'Expense', amount: -90, dueDay: 20, dueLabel: '20th', autopay: false, active: true, frequency: 'quarterly', nextDue: { year: 2027, month: 1 } },
  { id: 'cedar-bank-checking', key: 'cedar-bank-checking', name: 'CEDAR BANK CHECKING BALANCE', category: 'Balance', type: 'Balance', amount: 0, dueDay: 1, autopay: false, active: true, frequency: 'monthly' },
  { id: 'savings-balance', key: 'savings-balance', name: 'SAVINGS BALANCE', category: 'Balance', type: 'Balance', accountKind: 'savings', amount: 0, dueDay: 1, autopay: false, active: true, frequency: 'monthly' },
  { id: 'savings-contribution', key: 'savings-contribution', name: 'SAVINGS CONTRIBUTION', category: 'Transfer', type: 'Transfer', amount: 150, dueDay: 2, autopay: true, active: true, frequency: 'monthly' },
  { id: 'insurance', key: 'insurance', name: 'INSURANCE', category: 'Bill', type: 'Expense', amount: -300, dueDay: 1, dueLabel: '1st', autopay: false, active: true, frequency: 'semimonthly', dueDay2: 16 },
  { id: 'old-gym', key: 'old-gym', name: 'OLD GYM', category: 'Bill', type: 'Expense', amount: -40, dueDay: 3, autopay: false, active: false, frequency: 'monthly' },
  // stored without its sign, as some imported bills are
  { id: 'cedar-bank-loan', key: 'cedar-bank-loan', name: 'CEDAR BANK LOAN', category: 'Bill', type: 'Expense', amount: 250, dueDay: 8, autopay: true, active: true, frequency: 'monthly' },
]

// The history-based figure the app uses for a bill with no amount of its own.
const effectiveAmount = (t) => (t.amount ? t.amount : t.key === 'electric-co-op' ? -85.5 : 0)

function ctxOf(stored, templates = T) {
  const byId = new Map(stored.map((r) => [r.id, r]))
  const paidContribution = (y, m) => stored
    .filter((i) => i.year === y && i.month === m && i.paid && i.templateKey === 'savings-contribution')
    .reduce((s, i) => s + Math.abs(i.amount || 0), 0)
  return { templates, stored, byId, today: TODAY, effectiveAmount, paidContribution }
}

// The new row as DataContext wrote it before this change.
const referenceRow = (t, y, m, occ, seq, amount, estimated) => ({
  templateKey: t.key, year: y, month: m, seq,
  name: t.name, category: t.category, type: t.type,
  dueDay: occ.day ?? null, dueLabel: t.dueLabel || '',
  amount: storedAmount(t.type, amount), autopay: !!t.autopay,
  paid: false, userOverride: false, notes: '', estimated,
})

// The month-opening code as it stood before this change (DataContext's
// materializeMonth), with each write recorded instead of sent.
// One change since: a brand-new account's first row (no row of that account in
// any earlier month) is marked estimated even at $0, so it never reads as a
// recorded $0 (`newAccountEstimated`; false is the model exactly as it was at
// 4d89493, which every account with an earlier row still matches).
function referenceMaterialize(y, m, { templates, stored, byId, today, effectiveAmount, paidContribution }, { newAccountEstimated = true } = {}) {
  const ops = []
  if (cmpMonth(y, m, today.y, today.m) < 0) return ops
  if (y * 12 + m > today.y * 12 + today.m + 18) return ops
  const prev = addMonths(y, m, -1)
  const wanted = new Set()
  const monthRows = stored.filter((i) => i.year === y && i.month === m)
  for (const t of templates) {
    if (!t.active) continue
    for (const id of keptIds(t, y, m)) wanted.add(id)
    for (const { occ, id, idSeq, row: existing } of planMonth(t, y, m, monthRows).slots) {
      wanted.add(id)
      wanted.add(instanceId(t.key, y, m, occ.seq))
      if (!existing) {
        if (byId.has(id)) continue
        let amount = effectiveAmount(t)
        let estimated = false
        if (t.type === 'Balance') {
          const prevInst = byId.get(instanceId(t.key, prev.y, prev.m))
          if (prevInst) {
            amount = prevInst.amount
            estimated = true
            if (accountKindOf(t) === 'savings') amount += paidContribution(prev.y, prev.m)
          } else if (amount) {
            estimated = true
          } else if (newAccountEstimated && !stored.some((r) => r.templateKey === t.key && r.year * 12 + r.month < y * 12 + m)) {
            estimated = true
          }
        }
        ops.push({ kind: 'set', id, data: referenceRow(t, y, m, occ, idSeq, amount, estimated) })
      } else if (!existing.amount && !existing.paid && !existing.notes && !existing.userOverride && effectiveAmount(t)) {
        ops.push({ kind: 'update', id, data: {
          amount: storedAmount(t.type, effectiveAmount(t)),
          dueDay: occ.day ?? existing.dueDay ?? null,
          healed: true,
          ...(t.type === 'Balance' ? { estimated: true } : {}),
        } })
      } else if (
        (t.frequency || 'monthly') === 'biweekly' && occ.day != null && existing.dueDay !== occ.day &&
        !existing.paid && !existing.notes && !existing.userOverride &&
        amountFollowsTemplate(existing, [signed(t.type, t.amount), signed(t.type, effectiveAmount(t))])
      ) {
        ops.push({ kind: 'update', id, data: { dueDay: occ.day } })
      }
    }
  }
  if (cmpMonth(y, m, today.y, today.m) > 0) {
    for (const i of stored) {
      if (i.year !== y || i.month !== m) continue
      if (i.paid || i.notes || i.userOverride || isAdhoc(i.id)) continue
      if (i.amount && !i.healed) continue
      if (!wanted.has(i.id)) ops.push({ kind: 'delete', id: i.id })
    }
  }
  return ops
}

const strip = (ops) => ops.map(({ kind, id, data }) => (data ? { kind, id, data } : { kind, id }))

// Applies planned writes the way the database would.
function apply(stored, ops) {
  const m = new Map(stored.map((r) => [r.id, r]))
  for (const o of ops) {
    if (o.kind === 'set') m.set(o.id, { id: o.id, ...o.data })
    else if (o.kind === 'update') m.set(o.id, { ...m.get(o.id), ...o.data })
    else m.delete(o.id)
  }
  return [...m.values()]
}

// Small deterministic generator, so the mixed states below are the same every run.
function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

describe('S11: opening a month, confirmed by the server, writes what it always wrote', () => {
  const months = []
  for (let k = -1; k <= 19; k++) months.push(addMonths(TODAY.y, TODAY.m, k))

  it('from nothing, every month from last month to past the limit: same writes, id for id, field for field', () => {
    let stored = []
    for (const { y, m } of months) {
      const ctx = ctxOf(stored)
      const want = referenceMaterialize(y, m, ctx)
      const got = planMonthWrites(y, m, ctx)
      expect(strip(got.ops)).toEqual(want)
      stored = apply(stored, want)
    }
    expect(stored.length).toBeGreaterThan(150)
  })

  it('a second opening writes nothing', () => {
    let stored = []
    for (const { y, m } of months) {
      stored = apply(stored, planMonthWrites(y, m, ctxOf(stored)).ops)
      expect(planMonthWrites(y, m, ctxOf(stored)).ops).toEqual([])
    }
  })

  it('over mixed states (placeholders, moved days, ticked, noted, stray rows): same writes as before', () => {
    const rand = rng(7)
    for (let round = 0; round < 40; round++) {
      // Build a month the way it could stand: rows made, some changed by hand,
      // some placeholders at $0, some days off, some rows the schedule no longer wants.
      let stored = []
      for (const { y, m } of months.slice(0, 8)) stored = apply(stored, referenceMaterialize(y, m, ctxOf(stored)))
      stored = stored.map((r) => {
        const x = rand()
        if (x < 0.1) return { ...r, amount: 0 }
        if (x < 0.2) return { ...r, paid: true, userOverride: true }
        if (x < 0.27) return { ...r, notes: 'card expired' }
        if (x < 0.34) return { ...r, dueDay: (r.dueDay || 1) + 1 }
        if (x < 0.38) return null
        return r
      }).filter(Boolean)
      const fy = months[3]
      stored.push({ ...newRow(T[0], fy.y, fy.m, { day: 9 }, 3, -1200, false), id: instanceId(T[0].key, fy.y, fy.m, 3) })
      stored.push({ ...newRow(T[1], fy.y, fy.m, { day: 9 }, 2, 0, false), id: instanceId(T[1].key, fy.y, fy.m, 2) })
      stored.push({ id: adhocInstanceId('water', fy.y, fy.m, '2027112345'), ...newRow(T[3], fy.y, fy.m, { day: 2 }, 99, -10, false), adhoc: true })
      // a nameless row that belongs to no bill (an old import): it is not a
      // row changed while shown, and is judged like any other row
      stored.push({ id: `legacy-entry_${fy.y}-0${fy.m}`, year: fy.y, month: fy.m, amount: 0 })
      for (const { y, m } of months.slice(0, 8)) {
        const ctx = ctxOf(stored)
        const got = planMonthWrites(y, m, ctx).ops
        expect(strip(got)).toEqual(referenceMaterialize(y, m, ctx))
        for (const o of got) seen.add(o.key.split(':')[0])
      }
    }
    // every kind of write was exercised, not just new rows
    expect([...seen].sort()).toEqual(['day', 'del', 'heal', 'set'])
  })
  const seen = new Set()

  it('never writes a month before this one, nor more than 18 ahead', () => {
    expect(canOpen(2026, 11, TODAY)).toBe(false)
    expect(canOpen(2026, 12, TODAY)).toBe(true)
    expect(canOpen(2028, 6, TODAY)).toBe(true)
    expect(canOpen(2028, 7, TODAY)).toBe(false)
    expect(planMonthWrites(2026, 11, ctxOf([])).ops).toEqual([])
    expect(planMonthWrites(2028, 7, ctxOf([])).ops).toEqual([])
  })

  it('the new rows of a plan are exactly its sets', () => {
    const p = planMonthWrites(2027, 1, ctxOf([]))
    expect(p.creates).toEqual(p.ops.filter((o) => o.kind === 'set').map((o) => ({ id: o.id, data: o.data })))
  })
})

describe('S11: a row changed while it was only shown', () => {
  const plan = planMonthWrites(2027, 1, ctxOf([]))
  const rentRow = { id: plan.creates[0].id, ...plan.creates[0].data }

  it('the write carries only the fields that say which row it is and the fields that changed', () => {
    const patch = planInstanceEdit(rentRow, { paid: true, notes: rentRow.notes })
    const payload = { ...rowIdFields(rentRow), ...patch }
    expect(payload).toEqual({ templateKey: 'elm-street-rent', year: 2027, month: 1, seq: 1, paid: true, userOverride: true })
  })

  it('merged onto the row another device filled in, everything that device recorded stays', () => {
    const other = { ...rentRow, paid: false, notes: 'paid by cheque', amount: -999.99, userOverride: true, dueDay: 7, dayByHand: true }
    const mine = { ...rowIdFields(rentRow), ...planInstanceEdit(rentRow, { paid: true }) }
    const merged = { ...other, ...mine }
    expect(merged).toEqual({ ...other, paid: true })
  })

  it('on its own it is a partial row, read with the bill\'s defaults and filled in later', () => {
    const partial = { id: rentRow.id, ...rowIdFields(rentRow), paid: true, userOverride: true }
    expect(isPartialRow(partial)).toBe(true)
    expect(isPartialRow(rentRow)).toBe(false)
    const stored = [partial]
    const fills = fillPartialRows(ctxOf(stored))
    const patch = fills.get(rentRow.id)
    expect(patch).toEqual({ name: 'ELM STREET RENT', category: 'Bill', type: 'Expense', dueDay: 5, dueLabel: '5th', amount: -1200, autopay: false, estimated: false })
    // Never filled in on someone's behalf: paid, override, note.
    expect('paid' in patch || 'notes' in patch || 'userOverride' in patch).toBe(false)
    // Read on screen as the whole row with the change on top.
    const [shown] = overlayRows(stored, fills, [])
    const { notes, ...rest } = rentRow
    expect(notes).toBe('')
    expect(shown).toEqual({ ...rest, paid: true, userOverride: true })
    // Filled in, it is a whole row again and opening the month leaves it alone.
    const done = apply(stored, [{ kind: 'update', id: rentRow.id, data: patch }])
    expect(fillPartialRows(ctxOf(done)).size).toBe(0)
    expect(planMonthWrites(2027, 1, ctxOf(done)).ops.find((o) => o.id === rentRow.id)).toBeUndefined()
  })

  it('a partial row keeps the figure typed into it', () => {
    const partial = { id: rentRow.id, ...rowIdFields(rentRow), amount: -1300, estimated: false, userOverride: true }
    const patch = fillPartialRows(ctxOf([partial])).get(rentRow.id)
    expect('amount' in patch).toBe(false)
    expect(overlayRows([partial], new Map([[rentRow.id, patch]]), [])[0].amount).toBe(-1300)
  })

  it('a partial row of a bill nobody has is left as it is', () => {
    const partial = { id: 'gone-bill_2027-01', templateKey: 'gone-bill', year: 2027, month: 1, seq: 1, paid: true }
    expect(fillPartialRows(ctxOf([partial])).size).toBe(0)
  })

  it('opening the month never sets over a partial row, never heals or removes one', () => {
    const partial = { id: rentRow.id, ...rowIdFields(rentRow), paid: true, userOverride: true }
    const ops = planMonthWrites(2027, 1, ctxOf([partial])).ops
    expect(ops.find((o) => o.id === rentRow.id)).toBeUndefined()
    const stray = { id: 'elm-street-rent_2027-01_4', templateKey: 'elm-street-rent', year: 2027, month: 1, seq: 4 }
    expect(planMonthWrites(2027, 1, ctxOf([partial, stray])).ops.find((o) => o.id === stray.id)).toBeUndefined()
  })
})

describe('S11: what is shown before anything is written', () => {
  it('stored rows win over planned ones with the same id', () => {
    const stored = [{ id: 'a', name: 'A', paid: true }]
    const rows = overlayRows(stored, new Map(), [{ id: 'a', data: { name: 'A', paid: false } }, { id: 'b', data: { name: 'B' } }])
    expect(rows).toEqual([{ id: 'a', name: 'A', paid: true }, { id: 'b', name: 'B' }])
  })

  it('what is stored always wins over what filling in would give', () => {
    const stored = [{ id: 'a', templateKey: 'elm-street-rent', year: 2027, month: 1, amount: -1300 }]
    expect(overlayRows(stored, new Map([['a', { amount: -1200, name: 'ELM STREET RENT' }]]), [])[0])
      .toEqual({ id: 'a', templateKey: 'elm-street-rent', year: 2027, month: 1, amount: -1300, name: 'ELM STREET RENT' })
  })

  it('with nothing to add, the stored list itself is returned', () => {
    const stored = [{ id: 'a', name: 'A' }]
    expect(overlayRows(stored, new Map(), [])).toBe(stored)
  })

  it('a stale view shows the month\'s rows; once the other device\'s rows arrive they replace them', () => {
    const plan = planMonthWrites(2027, 1, ctxOf([]))
    const shown = overlayRows([], new Map(), plan.creates)
    expect(shown.map((r) => r.id).sort()).toEqual(plan.creates.map((c) => c.id).sort())
    const fromOther = plan.creates.map((c) => ({ id: c.id, ...c.data, paid: true, notes: 'other device' }))
    const now = planMonthWrites(2027, 1, ctxOf(fromOther))
    expect(now.creates).toEqual([])
    expect(overlayRows(fromOther, new Map(), now.creates).every((r) => r.notes === 'other device')).toBe(true)
  })
})

describe('S11/S6: which planned writes go out', () => {
  const op = (kind, id, key = `${kind}:${id}`) => ({ kind, id, key })

  it('a write already sent is not sent again until the view shows it', () => {
    const sent = new Set(), refused = new Set()
    const ops = [op('set', 'a'), op('update', 'b', 'heal:b')]
    const first = opsToSend(ops, { sent, refused })
    expect(first).toEqual(ops)
    first.forEach((o) => sent.add(o.key))
    expect(opsToSend(ops, { sent, refused })).toEqual([])
    // the view now holds both: the plan no longer calls for them, and they are forgotten
    expect(opsToSend([], { sent, refused })).toEqual([])
    expect(sent.size).toBe(0)
    // called for again later (a row taken away and needed again): sent again
    expect(opsToSend([op('set', 'a')], { sent, refused })).toEqual([op('set', 'a')])
  })

  it('a write the server refused is not tried again', () => {
    const refused = new Set(['set:a'])
    expect(opsToSend([op('set', 'a'), op('set', 'b')], { sent: new Set(), refused })).toEqual([op('set', 'b')])
  })

})

describe('S11: when a view counts as the server\'s', () => {
  it('needs an answer from the server with none of our changes still unacknowledged', () => {
    expect(isConfirmed(undefined)).toBe(false)
    expect(isConfirmed({ fromCache: true, pending: false })).toBe(false)
    expect(isConfirmed({ fromCache: true, pending: true })).toBe(false)
    // reconnected, but a row is still read through our own unsent change
    expect(isConfirmed({ fromCache: false, pending: true })).toBe(false)
    expect(isConfirmed({ fromCache: false, pending: false })).toBe(true)
  })
})

// A change made to a row that was only shown, as rowOp writes it: the id fields
// and the changed fields, nothing else.
const shownChanges = [
  { paid: true, userOverride: true },        // a tick
  { notes: 'paid at the counter' },           // a note
  { paid: false, userOverride: false },       // a tick taken back
  { amount: -77.7, estimated: false, userOverride: true }, // a typed figure
]
const LEFT_ALONE = ['paid', 'userOverride', 'notes']

// For every new row a plan shows, a change to it must land on that row: filled
// in, it is that row with the change on top, and the rest of the month is
// planned as if nothing had happened to it.
function expectLandsOnItsRow(y, m, stored) {
  const base = planMonthWrites(y, m, ctxOf(stored))
  for (const c of base.creates) {
    for (const change of shownChanges) {
      const partial = { id: c.id, ...rowIdFields(c.data), ...change }
      const now = [...stored, partial]
      const ctx = ctxOf(now)
      const patch = fillPartialRows(ctx).get(c.id) || {}
      // never fills in a mark on someone's behalf
      for (const k of LEFT_ALONE) expect(k in patch, `${c.id} ${k}`).toBe(false)
      // filled in, it is the row that was shown, with the change on top
      const want = { id: c.id, ...c.data, ...change }
      for (const k of LEFT_ALONE) if (!(k in change)) delete want[k]
      expect({ ...partial, ...patch }, `${c.id} ${JSON.stringify(change)}`).toEqual(want)
      // the rest of the month is planned as before, and nothing is written to it
      const after = planMonthWrites(y, m, ctx)
      expect(after.ops.filter((o) => o.id === c.id), c.id).toEqual([])
      expect(strip(after.ops)).toEqual(strip(base.ops.filter((o) => o.id !== c.id)))
      expect(after.creates).toEqual(base.creates.filter((x) => x.id !== c.id))
    }
  }
}

describe('S11: a change to a shown row lands on that row, for every schedule', () => {
  it('a month never opened: monthly, twice-a-month, every-two-weeks, quarterly, balances', () => {
    let stored = []
    for (let k = 0; k <= 12; k++) {
      const { y, m } = addMonths(TODAY.y, TODAY.m, k)
      expectLandsOnItsRow(y, m, stored)
      stored = apply(stored, planMonthWrites(y, m, ctxOf(stored)).ops)
    }
  })

  it('the third paycheck of a month with three: ticked while shown, filled in on its own day', () => {
    const plan = planMonthWrites(2027, 1, ctxOf([]))
    const pay = plan.creates.filter((c) => c.data.templateKey === 'paycheck')
    expect(pay.map((c) => [c.id, c.data.dueDay])).toEqual([['paycheck_2027-01', 1], ['paycheck_2027-01_2', 15], ['paycheck_2027-01_3', 29]])
    const partial = { id: 'paycheck_2027-01_3', ...rowIdFields(pay[2].data), paid: true, userOverride: true }
    const ctx = ctxOf([partial])
    expect(fillPartialRows(ctx).get(partial.id).dueDay).toBe(29)
    const now = planMonthWrites(2027, 1, ctx).creates.filter((c) => c.data.templateKey === 'paycheck')
    expect(now.map((c) => [c.id, c.data.dueDay])).toEqual([['paycheck_2027-01', 1], ['paycheck_2027-01_2', 15]])
  })

  it('a month partly there (rows moved, ticked, removed by hand): each shown row still takes its change', () => {
    const rand = rng(11)
    for (let round = 0; round < 12; round++) {
      let stored = []
      for (let k = 0; k <= 3; k++) {
        const { y, m } = addMonths(TODAY.y, TODAY.m, k)
        stored = apply(stored, planMonthWrites(y, m, ctxOf(stored)).ops)
      }
      stored = stored.filter(() => rand() > 0.3).map((r) => (rand() < 0.2 ? { ...r, dueDay: (r.dueDay || 1) + 1 } : r))
      for (let k = 0; k <= 3; k++) {
        const { y, m } = addMonths(TODAY.y, TODAY.m, k)
        expectLandsOnItsRow(y, m, stored)
      }
    }
  })

  it('a shown row whose id no date would take now is left over, not dropped', () => {
    let stored = []
    stored = apply(stored, planMonthWrites(2027, 1, ctxOf(stored)).ops)
    const stray = { id: 'paycheck_2027-01_4', templateKey: 'paycheck', year: 2027, month: 1, seq: 4, paid: true, userOverride: true }
    const { slots, leftover } = planMonth(T[2], 2027, 1, [...stored, stray])
    expect(slots.every((s) => s.row && s.row !== stray)).toBe(true)
    expect(leftover).toEqual([stray])
  })

  it('a row typed into while shown has a day of its own: matched by that day like any row', () => {
    const plan = planMonthWrites(2027, 1, ctxOf([]))
    const third = plan.creates.find((c) => c.id === 'paycheck_2027-01_3')
    const partial = { id: third.id, ...rowIdFields(third.data), dueDay: 28, userOverride: true }
    const slots = planMonth(T[2], 2027, 1, [partial]).slots
    expect(slots.find((s) => s.occ.day === 29).row).toBe(partial)
  })
})

describe('S11: what a partial row is, and what filling one in may not do', () => {
  it('a row is partial only if it names a bill and carries no name', () => {
    expect(isPartialRow({ id: 'x', templateKey: 'elm-street-rent', year: 2027, month: 1, paid: true })).toBe(true)
    expect(isPartialRow({ id: 'x', year: 2027, month: 1, amount: 0 })).toBe(false)
    expect(isPartialRow({ id: 'x', templateKey: 'elm-street-rent', name: 'ELM STREET RENT' })).toBe(false)
    expect(isPartialRow(null)).toBe(false)
  })

  it('a partial row without its month is not filled in', () => {
    const bad = { id: 'elm-street-rent_x', templateKey: 'elm-street-rent', paid: true }
    expect(fillPartialRows(ctxOf([bad])).size).toBe(0)
    expect(fillPartialRows(ctxOf([{ ...bad, year: 2027 }])).size).toBe(0)
    expect(fillPartialRows(ctxOf([{ ...bad, month: 1 }])).size).toBe(0)
  })

  it('a balance whose previous month holds only a change made while shown carries that month\'s planned figure', () => {
    const dec = planMonthWrites(2026, 12, ctxOf([])).creates.map((c) => ({ id: c.id, ...c.data }))
    const novCheck = { id: 'cedar-bank-checking_2026-11', ...newRow(T[4], 2026, 11, { day: 1 }, 1, 2500, false) }
    const novSave = { id: 'savings-balance_2026-11', ...newRow(T[5], 2026, 11, { day: 1 }, 1, 900, false) }
    const contrib = dec.find((r) => r.templateKey === 'savings-contribution')
    // December's balances were only shown; one was ticked, one noted.
    const partials = [
      { id: 'cedar-bank-checking_2026-12', ...rowIdFields({ templateKey: 'cedar-bank-checking', year: 2026, month: 12, seq: 1 }), paid: true, userOverride: true },
      { id: 'savings-balance_2026-12', ...rowIdFields({ templateKey: 'savings-balance', year: 2026, month: 12, seq: 1 }), notes: 'x' },
    ]
    const stored = [novCheck, novSave, { ...contrib, paid: true }, ...partials]
    const ctx = ctxOf(stored)
    const fills = fillPartialRows(ctx)
    const jan = planMonthWrites(2027, 1, ctx).creates
    const amountOf = (key) => jan.find((c) => c.data.templateKey === key).data.amount
    expect(amountOf('cedar-bank-checking')).toBe(fills.get('cedar-bank-checking_2026-12').amount)
    expect(amountOf('cedar-bank-checking')).toBe(2500)
    // December's planned savings figure, plus what was transferred in December
    expect(fills.get('savings-balance_2026-12').amount).toBe(900)
    expect(amountOf('savings-balance')).toBe(900 + 150)
  })

  it('a balance whose previous month holds a figure typed while shown starts from that figure', () => {
    const novCheck = { id: 'cedar-bank-checking_2026-11', ...newRow(T[4], 2026, 11, { day: 1 }, 1, 2500, false) }
    const typed = { id: 'cedar-bank-checking_2026-12', ...rowIdFields({ templateKey: 'cedar-bank-checking', year: 2026, month: 12, seq: 1 }), amount: 3100.25, estimated: false, userOverride: true }
    const jan = planMonthWrites(2027, 1, ctxOf([novCheck, typed])).creates
    expect(jan.find((c) => c.data.templateKey === 'cedar-bank-checking').data.amount).toBe(3100.25)
  })
})

describe('S11: what the screens read', () => {
  it('a partial row of a bill this device lacks reads with its bill key as its name; nothing stored changes', () => {
    const partial = { id: 'gone-bill_2027-01', templateKey: 'gone-bill', year: 2027, month: 1, seq: 1, paid: true }
    const stored = [partial]
    const [shown] = overlayRows(stored, fillPartialRows(ctxOf(stored)), [])
    expect(shown).toEqual({ ...partial, name: 'gone-bill' }) // a name and nothing else
    expect('name' in partial).toBe(false)
    expect(() => [shown, { id: 'b', name: 'BETA' }].sort((a, b) => a.name.localeCompare(b.name))).not.toThrow()
  })

  it('rows with planned figures are the unwritten new rows and the partial rows, nothing else', () => {
    const plan = planMonthWrites(2027, 1, ctxOf([]))
    const [first, second] = plan.creates
    const partial = { id: first.id, ...rowIdFields(first.data), paid: true, userOverride: true }
    const whole = { id: second.id, ...second.data }
    const fills = fillPartialRows(ctxOf([partial, whole]))
    const ids = plannedIds([partial, whole], plan.creates, fills)
    expect(ids.has(first.id)).toBe(true)
    expect(ids.has(second.id)).toBe(false)
    expect(ids.size).toBe(plan.creates.length - 1)
    expect(plannedIds([whole], [], new Map()).size).toBe(0)
    // filled in (or never fillable: its bill is gone), it no longer counts
    const orphan = { id: 'gone-bill_2027-01', templateKey: 'gone-bill', year: 2027, month: 1, seq: 1, paid: true }
    expect(plannedIds([orphan, whole], [], fillPartialRows(ctxOf([orphan, whole]))).size).toBe(0)
    // on a confirmed view they are being written as the screen draws: none counted
    expect(plannedIds([partial, whole], plan.creates, fills, true).size).toBe(0)
  })

  it('rows whose writing this device has sent are not counted, whatever the SDK says first', () => {
    const plan = planMonthWrites(2027, 1, ctxOf([]))
    const [first, second, third] = plan.creates
    const partial = { id: first.id, ...rowIdFields(first.data), paid: true, userOverride: true }
    const fills = fillPartialRows(ctxOf([partial]))
    const sent = new Set([`set:${second.id}`, fillKey(first.id, fills.get(first.id))])
    const ids = plannedIds([partial], plan.creates, fills, false, sent)
    expect(ids.has(first.id)).toBe(false)
    expect(ids.has(second.id)).toBe(false)
    expect(ids.has(third.id)).toBe(true)
    expect(ids.size).toBe(plan.creates.length - 2)
    // a fill sent for other fields than it now needs is still to be written
    expect(plannedIds([partial], [], fills, false, new Set([`fill:${first.id}:amount`])).has(first.id)).toBe(true)
  })
})

describe('S11: which listeners each kind of write waits for', () => {
  const ok = { fromCache: false, pending: false }
  const stale = { fromCache: true, pending: false }
  const all = { instances: ok, templates: ok, missions: ok, prefs: ok }
  it('rows and bill edits: the rows and the bills', () => {
    expect(viewConfirmed(all, VIEW_FOR.rows)).toBe(true)
    expect(viewConfirmed({ ...all, templates: stale }, VIEW_FOR.rows)).toBe(false)
    expect(viewConfirmed({ ...all, instances: stale }, VIEW_FOR.rows)).toBe(false)
  })
  it('missions also wait for the missions', () => {
    expect(viewConfirmed({ ...all, missions: stale }, VIEW_FOR.missions)).toBe(false)
    expect(viewConfirmed({ ...all, templates: stale }, VIEW_FOR.missions)).toBe(false)
    expect(viewConfirmed(all, VIEW_FOR.missions)).toBe(true)
  })
  it('the autopay sweep also waits for the setting that switches it on', () => {
    expect(viewConfirmed({ ...all, prefs: stale }, VIEW_FOR.autoMark)).toBe(false)
    expect(viewConfirmed({ ...all, prefs: undefined }, VIEW_FOR.autoMark)).toBe(false)
    expect(viewConfirmed({ ...all, instances: stale }, VIEW_FOR.autoMark)).toBe(false)
    expect(viewConfirmed(all, VIEW_FOR.autoMark)).toBe(true)
  })
})

describe("opening a month never writes over a document that holds a row's id", () => {
  it('even one whose fields name another month: its id is taken, so nothing is set there', () => {
    // A row moved by hand to April still sits at March's id.
    const moved = { ...newRow(T[0], 2027, 4, { day: 5 }, 1, -1200, false), id: 'elm-street-rent_2027-03', notes: 'paid with April' }
    const plan = planMonthWrites(2027, 3, ctxOf([moved], [T[0]]))
    expect(plan.ops.filter((o) => o.id === 'elm-street-rent_2027-03')).toEqual([])
    expect(plan.creates).toEqual([])
  })
})

describe("a brand-new account's first month reads as not recorded (Q)", () => {
  const CHECK = T[4], SAVE = T[5]
  const balanceSet = (ops, key) => ops.find((o) => o.kind === 'set' && o.data.templateKey === key)

  it('its first row is $0 and estimated, checking and savings alike', () => {
    const { ops } = planMonthWrites(2026, 12, ctxOf([]))
    for (const t of [CHECK, SAVE]) {
      const o = balanceSet(ops, t.key)
      expect(o.data.amount).toBe(0)
      expect(o.data.estimated).toBe(true)
    }
  })

  it('a bill that is not an account is untouched: a $0 expense row is not estimated', () => {
    const blank = { ...T[0], id: 'blank', key: 'blank', name: 'BLANK', amount: 0 }
    const { ops } = planMonthWrites(2026, 12, ctxOf([], [blank]))
    expect(ops[0].data.estimated).toBe(false)
  })

  it('an account with an earlier row but none last month starts as it did before: a recorded $0', () => {
    const sept = { id: 'cedar-bank-checking_2026-09', ...newRow(CHECK, 2026, 9, { day: 1 }, 1, 1200, false) }
    const ctx = ctxOf([sept])
    const got = balanceSet(planMonthWrites(2026, 12, ctx).ops, CHECK.key)
    expect(got.data.estimated).toBe(false)
    expect(strip(planMonthWrites(2026, 12, ctx).ops.filter((o) => o.data?.templateKey === CHECK.key)))
      .toEqual(referenceMaterialize(2026, 12, ctx, { newAccountEstimated: false }).filter((o) => o.data?.templateKey === CHECK.key))
  })

  it('a row in a later month does not count as an earlier one', () => {
    const feb = { id: 'cedar-bank-checking_2027-02', ...newRow(CHECK, 2027, 2, { day: 1 }, 1, 1200, false) }
    expect(balanceSet(planMonthWrites(2026, 12, ctxOf([feb])).ops, CHECK.key).data.estimated).toBe(true)
  })

  it('a row of the same month (a second slot) does not count as an earlier one', () => {
    const same = { id: 'cedar-bank-checking_2026-12_2', templateKey: CHECK.key, year: 2026, month: 12, seq: 2, amount: 5 }
    expect(balanceSet(planMonthWrites(2026, 12, ctxOf([same])).ops, CHECK.key).data.estimated).toBe(true)
  })

  it('another account\'s earlier row does not count for this one', () => {
    const other = { id: 'savings-balance_2026-09', ...newRow(SAVE, 2026, 9, { day: 1 }, 1, 900, false) }
    expect(balanceSet(planMonthWrites(2026, 12, ctxOf([other])).ops, CHECK.key).data.estimated).toBe(true)
    expect(balanceSet(planMonthWrites(2026, 12, ctxOf([other])).ops, SAVE.key).data.estimated).toBe(false)
  })

  it('every account with an earlier row: the same writes as at 4d89493, over mixed states', () => {
    const months = []
    for (let k = 0; k <= 19; k++) months.push(addMonths(TODAY.y, TODAY.m, k))
    const rand = rng(11)
    let compared = 0
    for (let round = 0; round < 30; round++) {
      // Every account has a row in October, so each has an earlier row for every month opened.
      let stored = [CHECK, SAVE].map((t) => ({ id: instanceId(t.key, 2026, 10), ...newRow(t, 2026, 10, { day: 1 }, 1, round % 3 ? 1500 : 0, false) }))
      for (const { y, m } of months.slice(0, 6)) stored = apply(stored, planMonthWrites(y, m, ctxOf(stored)).ops)
      stored = stored.map((r) => {
        const x = rand()
        if (x < 0.15) return { ...r, amount: 0 }
        if (x < 0.25) return { ...r, paid: true, userOverride: true }
        if (x < 0.35) return null
        return r
      }).filter(Boolean)
      for (const { y, m } of months.slice(0, 8)) {
        const ctx = ctxOf(stored)
        expect(strip(planMonthWrites(y, m, ctx).ops)).toEqual(referenceMaterialize(y, m, ctx, { newAccountEstimated: false }))
        compared++
      }
    }
    expect(compared).toBe(240)
  })

  it('filling in a partial row of a brand-new account marks it estimated; a typed figure keeps its own mark', () => {
    const ticked = { id: 'cedar-bank-checking_2026-12', ...rowIdFields({ templateKey: CHECK.key, year: 2026, month: 12, seq: 1 }), notes: 'opened' }
    expect(fillPartialRows(ctxOf([ticked])).get(ticked.id)).toMatchObject({ amount: 0, estimated: true })
    const typed = { ...ticked, amount: 400, estimated: false, userOverride: true }
    const fill = fillPartialRows(ctxOf([typed])).get(typed.id)
    expect(fill.amount).toBeUndefined()
    expect(fill.estimated).toBeUndefined()
  })

  it('its second month is carried and estimated, as it always was', () => {
    const dec = planMonthWrites(2026, 12, ctxOf([])).ops
    const stored = apply([], dec)
    const jan = balanceSet(planMonthWrites(2027, 1, ctxOf(stored)).ops, CHECK.key)
    expect(jan.data).toMatchObject({ amount: 0, estimated: true })
    expect(strip(planMonthWrites(2027, 1, ctxOf(stored)).ops)).toEqual(referenceMaterialize(2027, 1, ctxOf(stored), { newAccountEstimated: false }))
  })
})
