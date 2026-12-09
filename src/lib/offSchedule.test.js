// Rows off their bill's schedule (lib/offSchedule): which rows, what they read
// as, and the words. Synthetic data only.
import { describe, it, expect } from 'vitest'
import { onSchedule, offScheduleOf, isSetAside, withSchedule, removableOffSchedule, offScheduleLine, offScheduleText, sidesOnPaid, sidesText } from './offSchedule'
import { advanceNextDue } from './frequency'
import { missedBills, billProgress, monthTotals, forMonth } from './calc'
import { displayStatus } from './status'
import { triageSections } from './triage'

// Every 6 months from April: April and October. Today is 4 December 2026.
const ins = { key: 'ins', name: 'Meadow Home Insurance', category: 'Bill', type: 'Expense', active: true, amount: -624,
  frequency: 'semiannual', nextDue: { year: 2027, month: 4 }, dueDay: 5 }
const water = { key: 'water', name: 'Brookside Water', category: 'Bill', type: 'Expense', active: true, amount: -92,
  frequency: 'quarterly', nextDue: { year: 2027, month: 2 }, dueDay: 22 }
const plan = { key: 'plan', name: 'Fieldnotes Plan', category: 'Subscription', type: 'Expense', active: true, amount: -96,
  frequency: 'annual', nextDue: { year: 2027, month: 3 }, dueDay: 9 }
const phone = { key: 'phone', name: 'Comet Mobile', category: 'Bill', type: 'Expense', active: true, amount: -61,
  frequency: 'monthly', dueDay: 12 }
const today = { y: 2026, m: 12, day: 4 }
const row = (t, y, m, extra = {}) => ({ id: `${t.key}_${y}-${String(m).padStart(2, '0')}`, templateKey: t.key, name: t.name,
  category: t.category, type: t.type, year: y, month: m, seq: 1, amount: t.amount, dueDay: t.dueDay, autopay: false,
  paid: false, userOverride: false, notes: '', ...extra })

describe('onSchedule: the next due month stepped by the interval, both ways', () => {
  it('every 6 months from April 2027 names April and October of every year, and no other month', () => {
    const named = []
    for (let y = 2025; y <= 2028; y++) for (let m = 1; m <= 12; m++) if (onSchedule(ins, y, m)) named.push(`${y}-${m}`)
    expect(named).toEqual(['2025-4', '2025-10', '2026-4', '2026-10', '2027-4', '2027-10', '2028-4', '2028-10'])
  })
  it('quarterly and annual', () => {
    expect([2, 5, 8, 11].every((m) => onSchedule(water, 2026, m))).toBe(true)
    expect([1, 3, 4, 6, 7, 9, 10, 12].some((m) => onSchedule(water, 2026, m))).toBe(false)
    expect(onSchedule(plan, 2024, 3)).toBe(true)
    expect(onSchedule(plan, 2026, 4)).toBe(false)
  })
  it('no schedule to judge by: monthly, twice a month, every two weeks, one-off, when I say, dormant, no next due month', () => {
    for (const t of [phone, { ...phone, frequency: 'semimonthly' }, { ...phone, frequency: 'biweekly' }, { ...phone, frequency: 'oneoff' },
      { ...phone, frequency: 'manual', nextDue: { year: 2027, month: 1 } }, { ...ins, active: false }, { ...ins, nextDue: null },
      { ...ins, nextDue: { year: 2027 } }]) expect(onSchedule(t, 2026, 12)).toBeNull()
  })
})

describe('offScheduleOf: an unpaid scheduled row in a month the schedule does not name', () => {
  it('marks it with the first month the bill is due at or after the row', () => {
    expect(offScheduleOf(row(ins, 2026, 12), ins)).toEqual({ next: { year: 2027, month: 4 } })
    expect(offScheduleOf(row(ins, 2026, 5), ins)).toEqual({ next: { year: 2027, month: 4 } })
    expect(offScheduleOf(row(water, 2027, 3), water)).toEqual({ next: { year: 2027, month: 5 } })
  })
  it('never a row on schedule, past or future', () => {
    expect(offScheduleOf(row(ins, 2026, 10), ins)).toBeNull()
    expect(offScheduleOf(row(ins, 2027, 4), ins)).toBeNull()
    expect(offScheduleOf(row(ins, 2025, 4), ins)).toBeNull()
  })
  it('never a paid row, a balance, a one-off entry, a credit, a partial row, another bill\'s row or a bill without a schedule', () => {
    expect(offScheduleOf(row(ins, 2026, 12, { paid: true }), ins)).toBeNull()
    expect(offScheduleOf(row(ins, 2026, 12, { type: 'Balance' }), ins)).toBeNull()
    expect(offScheduleOf(row(ins, 2026, 12, { id: 'ins_2026-12_x123', adhoc: true }), ins)).toBeNull()
    expect(offScheduleOf(row(ins, 2026, 12, { id: 'ins_2026-12_x123' }), ins)).toBeNull()
    expect(offScheduleOf(row(ins, 2026, 12, { adhoc: true }), ins)).toBeNull()
    expect(offScheduleOf(row(ins, 2026, 12, { isCredit: true }), ins)).toBeNull()
    const { name, ...partial } = row(ins, 2026, 12) // eslint-disable-line no-unused-vars
    expect(offScheduleOf(partial, ins)).toBeNull()
    expect(offScheduleOf(row(water, 2026, 12), ins)).toBeNull()
    expect(offScheduleOf(row(ins, 2026, 12), { ...ins, active: false })).toBeNull()
    expect(offScheduleOf(row(ins, 2026, 12), { ...ins, frequency: 'monthly' })).toBeNull()
  })
  it('income and transfers due every few months are judged the same way', () => {
    const div = { ...ins, key: 'div', type: 'Income', amount: 140 }
    expect(offScheduleOf(row(div, 2026, 12, { type: 'Income', amount: 140 }), div)).toEqual({ next: { year: 2027, month: 4 } })
  })
})

describe('withSchedule: set aside what nobody recorded, mark the rest', () => {
  const untouched = row(ins, 2026, 12)
  const typed = row(ins, 2026, 11, { amount: -50, userOverride: true })
  const noted = row(ins, 2026, 9, { notes: 'asked the agent' })
  const paid = row(ins, 2026, 8, { amount: 0, paid: true, userOverride: true })
  const due = row(ins, 2026, 10)
  const monthly = row(phone, 2026, 12)
  it('a household with no row off schedule gets its own array back', () => {
    const rows = [due, monthly]
    const r = withSchedule(rows, [ins, phone])
    expect(r.rows).toBe(rows)
    expect(r.aside).toEqual([])
    const plain = [monthly]
    expect(withSchedule(plain, [phone]).rows).toBe(plain)
  })
  it('an untouched row is set aside; a typed or noted one is kept and marked; paid and on-schedule rows read as stored', () => {
    const { rows, aside } = withSchedule([untouched, typed, noted, paid, due, monthly], [ins, phone])
    expect(aside.map((i) => i.id)).toEqual([untouched.id])
    expect(aside[0]).toEqual({ ...untouched, offSchedule: { next: { year: 2027, month: 4 } } })
    expect(rows.map((i) => i.id)).toEqual([typed.id, noted.id, paid.id, due.id, monthly.id])
    expect(rows[0].offSchedule).toEqual({ next: { year: 2027, month: 4 } })
    expect(rows[1].offSchedule).toEqual({ next: { year: 2027, month: 4 } })
    expect(rows[2]).toBe(paid)
    expect(rows[3]).toBe(due)
    expect(rows[4]).toBe(monthly)
  })
  it('a mark read earlier and no longer true is dropped (the row was paid)', () => {
    const was = { ...row(ins, 2026, 11, { userOverride: true, paid: true }), offSchedule: { next: { year: 2027, month: 4 } } }
    const { rows } = withSchedule([was], [ins])
    expect('offSchedule' in rows[0]).toBe(false)
  })
  it('a row already carrying its mark is the same object', () => {
    const r1 = withSchedule([typed], [ins]).rows[0]
    expect(withSchedule([r1], [ins]).rows[0]).toBe(r1)
  })
  it('isSetAside wants the mark, no override and no note', () => {
    const mark = { next: null }
    expect(isSetAside({ offSchedule: mark })).toBe(true)
    expect(isSetAside({ offSchedule: mark, userOverride: true })).toBe(false)
    expect(isSetAside({ offSchedule: mark, notes: 'x' })).toBe(false)
    expect(isSetAside({})).toBe(false)
    expect(isSetAside(null)).toBe(false)
  })
})

describe('what counts: set-aside rows are in no count, kept rows count exactly as before', () => {
  // December is not on the schedule; November held a row the owner typed; October was due and is unpaid.
  const dec = row(ins, 2026, 12, { dueDay: 1 })
  const nov = row(ins, 2026, 11, { amount: -50, userOverride: true })
  const oct = row(ins, 2026, 10)
  const may = row(ins, 2026, 5)
  const ph = row(phone, 2026, 12, { dueDay: 2 })
  const all = [dec, nov, oct, may, ph]
  const read = withSchedule(all, [ins, phone]).rows
  it('missed bills: the past untouched row is not missed; the typed and on-schedule ones are, as before', () => {
    expect(missedBills(all, today).map((i) => i.id).sort()).toEqual([may.id, nov.id, oct.id].sort())
    expect(missedBills(read, today).map((i) => i.id).sort()).toEqual([nov.id, oct.id].sort())
  })
  it('this month: Out, Left to pay and the triage list leave the untouched row out', () => {
    const before = forMonth(all, 2026, 12), after = forMonth(read, 2026, 12)
    expect(monthTotals(after).expense - monthTotals(before).expense).toBeCloseTo(624, 2)
    expect(billProgress(before).totalAmt - billProgress(after).totalAmt).toBeCloseTo(624, 2)
    expect(displayStatus(dec, 2026, 12, today)).toBe('overdue')
    const s = triageSections(after, { y: 2026, m: 12, today, isCurrent: true })
    expect([...s.needs, ...s.before, ...s.after, ...s.undated].map((i) => i.id)).toEqual([ph.id])
  })
  it('without the set-aside rows every figure is the one the same rows give with the stored copies', () => {
    const plain = all.filter((i) => i !== dec && i !== may)
    expect(monthTotals(forMonth(read, 2026, 12))).toEqual(monthTotals(forMonth(plain, 2026, 12)))
    expect(billProgress(forMonth(read, 2026, 12))).toEqual(billProgress(forMonth(plain, 2026, 12)))
    expect(missedBills(read, today).map((i) => i.id)).toEqual(missedBills(plain, today).map((i) => i.id))
    expect(read.map(({ offSchedule, ...r }) => r)).toEqual(plain) // eslint-disable-line no-unused-vars
  })
})

describe('removableOffSchedule: unpaid and marked, in any month', () => {
  const mark = { next: { year: 2027, month: 4 } }
  it('this month, later and past months alike; never a paid row or a row on schedule', () => {
    expect(removableOffSchedule({ ...row(ins, 2026, 12), offSchedule: mark })).toBe(true)
    expect(removableOffSchedule({ ...row(ins, 2027, 1), offSchedule: mark })).toBe(true)
    expect(removableOffSchedule({ ...row(ins, 2026, 11), offSchedule: mark })).toBe(true)
    expect(removableOffSchedule({ ...row(ins, 2025, 2, { userOverride: true }), offSchedule: mark })).toBe(true)
    expect(removableOffSchedule({ ...row(ins, 2026, 12, { paid: true }), offSchedule: mark })).toBe(false)
    expect(removableOffSchedule(row(ins, 2026, 12))).toBe(false)
    expect(removableOffSchedule(null)).toBe(false)
  })
})

describe('the words', () => {
  it('the card line names the next due month', () => {
    expect(offScheduleLine({ next: { year: 2027, month: 4 } })).toBe("Not on this bill's schedule · next due Apr 2027")
    expect(offScheduleLine({ next: null })).toBe("Not on this bill's schedule")
  })
  it('an untouched row: not counted, and what Paid does to the next due month', () => {
    const r = withSchedule([row(ins, 2026, 12)], [ins]).aside[0]
    expect(offScheduleText(r, ins)).toBe('Meadow Home Insurance is due every 6 months, next in April 2027. December 2026 is not on its schedule. ' +
      'Nothing is owed on it, so it is not counted: not due, late or missed, and not in Out or Left to pay. ' +
      'If you did pay it, turn on Paid: it is then counted, and the next due month moves to June 2027.')
  })
  it('when paying it would not move the next due month, it says the month stays', () => {
    const r = withSchedule([row(ins, 2026, 5)], [ins]).aside[0]
    expect(offScheduleText(r, ins)).toMatch(/the next due month stays April 2027\.$/)
  })
  it('a typed row says it is counted', () => {
    const r = withSchedule([row(water, 2026, 12, { userOverride: true })], [water]).rows[0]
    expect(offScheduleText(r, water)).toBe('Brookside Water is due every 3 months, next in February 2027. December 2026 is not on its schedule. ' +
      'This entry holds a figure, mark or note you entered, so it is counted like any other entry.')
  })
  it('annual', () => {
    const r = withSchedule([row(plan, 2026, 12)], [plan]).aside[0]
    expect(offScheduleText(r, plan)).toMatch(/^Fieldnotes Plan is due once a year, next in March 2027\./)
  })
})

// An annual bill whose stored next due month is November 2026 and was never
// moved on: November is unpaid and overdue on 4 December 2026.
const stale = { ...plan, key: 'stale', name: 'Harbor Storage', nextDue: { year: 2026, month: 11 } }

describe('the stored next due month still owed (earlier than the row, nothing paid in it)', () => {
  it('the mark carries it, and only then', () => {
    const r = withSchedule([row(stale, 2026, 12), row(stale, 2026, 11)], [stale])
    expect(r.aside.map((i) => [i.id, i.offSchedule])).toEqual([['stale_2026-12', { next: { year: 2027, month: 11 }, due: { year: 2026, month: 11 } }]])
    // Paid in November: not owed, the mark is as before.
    const p = withSchedule([row(stale, 2026, 12), row(stale, 2026, 11, { paid: true })], [stale])
    expect(p.aside[0].offSchedule).toEqual({ next: { year: 2027, month: 11 } })
    // A row before the next due month: as before.
    expect(withSchedule([row(water, 2026, 12)], [water]).aside[0].offSchedule).toEqual({ next: { year: 2027, month: 2 } })
  })
  it('the card names it as due and not paid, never a year ahead', () => {
    expect(offScheduleLine({ next: { year: 2027, month: 11 }, due: { year: 2026, month: 11 } })).toBe("Not on this bill's schedule · Nov 2026 due, not paid")
  })
  it('the sheet names it as passed and never says nothing is owed', () => {
    const r = withSchedule([row(stale, 2026, 12)], [stale]).aside[0]
    const text = offScheduleText(r, stale, today)
    expect(text).toBe('Harbor Storage is due once a year. December 2026 is not on its schedule. Its next due month on record, November 2026, has passed with nothing marked paid. ' +
      'This entry is not counted: not due, late or missed, and not in Out or Left to pay. ' +
      'If you did pay it, turn on Paid: it is then counted, and the next due month moves to December 2027.')
    expect(text).not.toMatch(/nothing is owed|next in/i)
  })
  it('a later row while the owed month has not come round yet says it is not paid yet', () => {
    const soon = { ...stale, nextDue: { year: 2027, month: 1 } }
    const r = withSchedule([row(soon, 2027, 3)], [soon]).aside[0]
    expect(offScheduleText(r, soon, today)).toContain('Its next due month on record, January 2027, is not marked paid yet.')
  })
  it('an owed month that is this month is not paid yet; it has passed only once the month is over', () => {
    const thisMonth = { ...stale, nextDue: { year: 2026, month: 12 } }
    const r = withSchedule([row(thisMonth, 2027, 1)], [thisMonth]).aside[0]
    expect(r.offSchedule.due).toEqual({ year: 2026, month: 12 })
    const text = offScheduleText(r, thisMonth, today)
    expect(text).toContain('Its next due month on record, December 2026, is not marked paid yet.')
    expect(text).not.toContain('has passed')
    expect(offScheduleText(r, thisMonth, { y: 2027, m: 1, day: 2 })).toContain('Its next due month on record, December 2026, has passed with nothing marked paid.')
  })
  it('a kept row names it too, and says it is counted', () => {
    const r = withSchedule([row(stale, 2026, 12, { notes: 'asked for a refund' })], [stale]).rows[0]
    expect(offScheduleText(r, stale, today)).toBe('Harbor Storage is due once a year. December 2026 is not on its schedule. Its next due month on record, November 2026, has passed with nothing marked paid. ' +
      'This entry holds a figure, mark or note you entered, so it is counted like any other entry.')
  })
})

describe('the kept card says why it is counted', () => {
  it('a few words after the schedule line', () => {
    expect(offScheduleLine({ next: { year: 2027, month: 4 } }, { kept: true })).toBe("Not on this bill's schedule · next due Apr 2027 · counted because you entered something")
  })
})

describe('sidesOnPaid: which other entries change sides when a row is paid', () => {
  const read = (rows, t) => { const w = withSchedule(rows, [t]); return [...w.rows, ...w.aside] }
  it('the stale annual bill: paying December hides the overdue November, and says so', () => {
    const rows = read([row(stale, 2026, 12), row(stale, 2026, 11), row(stale, 2025, 11, { paid: true })], stale)
    const dec = rows.find((r) => r.id === 'stale_2026-12')
    const s = sidesOnPaid(dec, stale, rows)
    expect(s.to).toEqual({ year: 2027, month: 12 })
    expect(s.stop.map((r) => r.id)).toEqual(['stale_2026-11'])
    expect(s.start).toEqual([])
    expect(sidesText(s)).toBe("Turning on Paid also changes which of this bill's other entries count: November 2026 would stop being counted.")
  })
  it('quarterly: paying December brings back an old September row on the new cycle', () => {
    const rows = read([row(water, 2026, 12), row(water, 2026, 9), row(water, 2026, 11), row(water, 2026, 6)], water)
    const s = sidesOnPaid(rows.find((r) => r.id === 'water_2026-12'), water, rows)
    expect(s.to).toEqual({ year: 2027, month: 3 })
    expect(s.stop.map((r) => r.id)).toEqual(['water_2026-11'])
    expect(s.start.map((r) => r.id)).toEqual(['water_2026-06', 'water_2026-09'])
    expect(sidesText(s)).toBe("Turning on Paid also changes which of this bill's other entries count: November 2026 would stop being counted; June 2026 and September 2026 would start being counted.")
  })
  it('kept, paid, $0 untouched and other bills\' rows never change sides; none says so', () => {
    const rows = read([row(water, 2026, 12), row(water, 2026, 11, { paid: true }), row(water, 2026, 9, { userOverride: true }),
      row(water, 2026, 6, { amount: 0 }), row(ins, 2026, 9)], water)
    const s = sidesOnPaid(rows.find((r) => r.id === 'water_2026-12'), water, rows)
    expect([s.stop, s.start]).toEqual([[], []])
    expect(sidesText(s)).toBe('Turning on Paid changes no other entry of this bill: each stays counted or not, as now.')
  })
  it('when Paid leaves the next due month where it is, nothing changes sides', () => {
    const rows = read([row(ins, 2026, 5), row(ins, 2026, 10)], ins)
    expect(sidesOnPaid(rows[0], ins, rows)).toEqual({ to: null, stop: [], start: [] })
  })
  it('a row on schedule moves the date along its own cycle: nothing changes sides', () => {
    const rows = read([row(water, 2026, 11), row(water, 2026, 8), row(water, 2026, 12)], water)
    const s = sidesOnPaid(rows.find((r) => r.id === 'water_2026-11'), water, rows)
    expect([s.stop, s.start]).toEqual([[], []])
  })

  // What it says is what happens: for many made-up households, the rows it names
  // are exactly the rows of the bill whose side changes once the row is paid
  // and the next due month is moved as setPaid moves it.
  it('is true for every case: 4,000 households against what the schedule then reads', () => {
    let seed = 7 // mulberry32: whole-number steps only, so the same households every run
    const rnd = (n) => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) % n }
    const freqs = ['quarterly', 'semiannual', 'annual']
    let named = 0
    for (let k = 0; k < 4000; k++) {
      const t = { key: 'b', name: 'Test Bill', category: 'Bill', type: 'Expense', active: true, amount: -100,
        frequency: freqs[rnd(3)], nextDue: { year: 2024 + rnd(5), month: 1 + rnd(12) }, dueDay: 3 }
      const stored = []
      for (let i = 0, n = 2 + rnd(10); i < n; i++) {
        const y = 2025 + rnd(3), m = 1 + rnd(12)
        if (stored.some((r) => r.year === y && r.month === m)) continue
        stored.push(row(t, y, m, { paid: rnd(4) === 0, userOverride: rnd(5) === 0, notes: rnd(8) === 0 ? 'n' : '', amount: rnd(7) === 0 ? 0 : -100 }))
      }
      const rows = read(stored, t)
      const unpaid = rows.filter((r) => !r.paid)
      if (!unpaid.length) continue
      const target = unpaid[rnd(unpaid.length)]
      const s = sidesOnPaid(target, t, rows)
      const to = advanceNextDue(t, target.year, target.month)
      const after = to ? { ...t, nextDue: to } : t
      const paidRows = stored.map((r) => (r.id === target.id ? { ...r, paid: true, userOverride: true } : r))
      const asideBefore = new Set(withSchedule(stored, [t]).aside.map((r) => r.id))
      const asideAfter = new Set(withSchedule(paidRows, [after]).aside.map((r) => r.id))
      const visible = (r) => !(r.amount === 0 && !r.userOverride && !r.notes)
      const others = stored.filter((r) => r.id !== target.id && !r.paid && visible(r))
      expect(s.stop.map((r) => r.id).sort()).toEqual(others.filter((r) => !asideBefore.has(r.id) && asideAfter.has(r.id)).map((r) => r.id).sort())
      expect(s.start.map((r) => r.id).sort()).toEqual(others.filter((r) => asideBefore.has(r.id) && !asideAfter.has(r.id)).map((r) => r.id).sort())
      // Nothing else of the bill changes side: no hidden flips among rows it leaves out.
      for (const r of stored) if (r.id !== target.id && !others.includes(r) && r.amount !== 0) expect(asideBefore.has(r.id)).toBe(asideAfter.has(r.id))
      named += s.stop.length + s.start.length
    }
    expect(named).toBeGreaterThan(200)
  }, 60000) // 4,000 cases: about 7 s on a very busy machine, against the 5 s default
})

describe('round 2: marks read again, and rows that are not off schedule themselves', () => {
  it('a row that already carries a mark gets the owed month once the bill is owed there', () => {
    const marked = { ...row(stale, 2026, 12), offSchedule: { next: { year: 2027, month: 11 } } }
    expect(withSchedule([marked], [stale]).aside[0].offSchedule).toEqual({ next: { year: 2027, month: 11 }, due: { year: 2026, month: 11 } })
  })
  it('an extra charge in a month off the schedule moves the date when paid, and its changes are named too', () => {
    const extra = { ...row(water, 2026, 12), id: 'water_2026-12_x2026121', adhoc: true }
    const rows = withSchedule([extra, row(water, 2026, 11), row(water, 2026, 9)], [water])
    const all = [...rows.rows, ...rows.aside]
    const s = sidesOnPaid(all.find((r) => r.id === extra.id), water, all)
    expect(s.stop.map((r) => r.id)).toEqual(['water_2026-11'])
    expect(s.start.map((r) => r.id)).toEqual(['water_2026-09'])
  })
})
