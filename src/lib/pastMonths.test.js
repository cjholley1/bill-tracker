// Past months (lib/pastMonths): which bills offer it, which months are listed,
// what a month already holding a row does, and exactly what Save writes.
// Today is 4 December 2026. Made-up bills only.
import { describe, it, expect } from 'vitest'
import {
  PAST_MONTHS_BACK, pastMonthsOffer, pastSpan, startChoices, scheduleIn, pastLines, usualText,
  lineProblem, pastRowsToWrite, stillFree, monthLabel,
} from './pastMonths'
import * as PM from './pastMonths'
import { newRow } from './materialize'
import { instanceId } from './frequency'

const today = { y: 2026, m: 12, day: 4 }
const phone = { key: 'phone', name: 'Comet Mobile', category: 'Bill', type: 'Expense', active: true, amount: -61,
  frequency: 'monthly', dueDay: 12, dueLabel: '12th', autopay: true }
const water = { key: 'water', name: 'Brookside Water', category: 'Bill', type: 'Expense', active: true, amount: -92,
  frequency: 'quarterly', nextDue: { year: 2027, month: 2 }, dueDay: 2, dueLabel: '2nd' }
const pay = { key: 'pay', name: 'Lantern Works Pay', category: 'Income', type: 'Income', active: true, amount: 1450,
  frequency: 'biweekly', anchorDate: '2026-10-02', dueDay: null }
const rent = { key: 'rent', name: 'Harbor Lane Rent', category: 'Income', type: 'Income', active: true, amount: 700,
  frequency: 'semimonthly', dueDay: 1, dueDay2: 15, dueLabel: '1st' }
const save = { key: 'save', name: 'Into Rainy Day', category: 'Savings', type: 'Transfer', active: true, amount: -200,
  frequency: 'monthly', dueDay: 20 }
const row = (t, y, m, extra = {}) => ({ id: instanceId(t.key, y, m), templateKey: t.key, year: y, month: m, name: t.name, amount: t.amount, paid: true, ...extra })
const ids = (lines) => lines.map((l) => (l.kind === 'new' ? l.id : `held:${l.y}-${l.m}`))

describe('which bills offer Past months', () => {
  it('offers it for expenses, income and transfers on a schedule, and says what is missing', () => {
    expect(pastMonthsOffer(phone)).toBe('yes')
    expect(pastMonthsOffer(pay)).toBe('yes')
    expect(pastMonthsOffer(rent)).toBe('yes')
    expect(pastMonthsOffer(save)).toBe('yes')
    expect(pastMonthsOffer(water)).toBe('yes')
    expect(pastMonthsOffer({ ...phone, active: false })).toBe('yes')
    expect(pastMonthsOffer({ ...water, nextDue: null })).toBe('nextDue')
    expect(pastMonthsOffer({ ...water, nextDue: { year: 2027, month: 13 } })).toBe('nextDue')
    expect(pastMonthsOffer({ ...pay, anchorDate: null })).toBe('anchor')
  })
  it('does not offer it for accounts, one-off or "When I say" bills', () => {
    expect(pastMonthsOffer({ ...phone, type: 'Balance' })).toBe('no')
    expect(pastMonthsOffer({ ...phone, frequency: 'oneoff' })).toBe('no')
    expect(pastMonthsOffer({ ...phone, frequency: 'manual', nextDue: { year: 2026, month: 3 } })).toBe('no')
    expect(pastMonthsOffer(null)).toBe('no')
  })
  it('reads a bill with no frequency as monthly', () => {
    const { frequency, ...plain } = phone
    expect(pastMonthsOffer(plain)).toBe('yes')
    expect(pastLines(plain, { y: 2026, m: 10 }, today, []).map((l) => l.id)).toEqual(['phone_2026-10', 'phone_2026-11'])
  })
})

describe('how far back', () => {
  it('goes 36 months back, from December 2023 to last month', () => {
    expect(PAST_MONTHS_BACK).toBe(36)
    expect(pastSpan(today)).toEqual({ first: { y: 2023, m: 12 }, last: { y: 2026, m: 11 } })
    const c = startChoices(today)
    expect(c).toHaveLength(36)
    expect(c[0]).toEqual({ y: 2026, m: 11 })
    expect(c.at(-1)).toEqual({ y: 2023, m: 12 })
    expect(pastSpan({ y: 2027, m: 1 })).toEqual({ first: { y: 2024, m: 1 }, last: { y: 2026, m: 12 } })
  })
  it('takes a start before the span from the span\'s first month, and lists nothing without a start', () => {
    const lines = pastLines(phone, { y: 2019, m: 5 }, today, [])
    expect(lines).toHaveLength(36)
    expect(lines[0].id).toBe('phone_2023-12')
    expect(lines.at(-1).id).toBe('phone_2026-11')
    expect(pastLines(phone, null, today, [])).toEqual([])
  })
  it('never lists this month or a later one', () => {
    expect(pastLines(phone, { y: 2026, m: 12 }, today, [])).toEqual([])
  })
  it('says a month in words', () => {
    expect(monthLabel(2026, 3)).toBe('Mar 2026')
  })
})

describe('which months are listed', () => {
  it('lists every month for a monthly bill, oldest first', () => {
    expect(ids(pastLines(phone, { y: 2026, m: 8 }, today, []))).toEqual(['phone_2026-08', 'phone_2026-09', 'phone_2026-10', 'phone_2026-11'])
  })
  it('lists the cycle months of a bill due every few months, counted back from its next due month', () => {
    expect(scheduleIn(water, 2026, 11)).toEqual([{ day: 2, seq: 1 }])
    expect(scheduleIn(water, 2026, 10)).toEqual([])
    expect(ids(pastLines(water, { y: 2025, m: 12 }, today, []))).toEqual(['water_2026-02', 'water_2026-05', 'water_2026-08', 'water_2026-11'])
    const annual = { ...water, key: 'tag', frequency: 'annual', nextDue: { year: 2027, month: 3 } }
    expect(ids(pastLines(annual, { y: 2023, m: 12 }, today, []))).toEqual(['tag_2024-03', 'tag_2025-03', 'tag_2026-03'])
    const twice = { ...water, key: 'ins', frequency: 'semiannual', nextDue: { year: 2026, month: 4 } }
    expect(ids(pastLines(twice, { y: 2025, m: 1 }, today, []))).toEqual(['ins_2025-04', 'ins_2025-10', 'ins_2026-04', 'ins_2026-10'])
  })
  it('lists nothing for a bill due every few months with no next due month', () => {
    expect(scheduleIn({ ...water, nextDue: null }, 2026, 11)).toEqual([])
    expect(pastLines({ ...water, nextDue: null }, { y: 2026, m: 1 }, today, [])).toEqual([])
  })
  it('lists each date of an every-two-weeks bill, with its day', () => {
    const lines = pastLines(pay, { y: 2026, m: 10 }, today, [])
    expect(lines.map((l) => [l.id, l.day, l.label])).toEqual([
      ['pay_2026-10', 2, 'Oct 2026 · 2nd'], ['pay_2026-10_2', 16, 'Oct 2026 · 16th'], ['pay_2026-10_3', 30, 'Oct 2026 · 30th'],
      ['pay_2026-11', 13, 'Nov 2026 · 13th'], ['pay_2026-11_2', 27, 'Nov 2026 · 27th'],
    ])
  })
  it('lists both days of a twice-a-month bill', () => {
    const lines = pastLines(rent, { y: 2026, m: 11 }, today, [])
    expect(lines.map((l) => [l.id, l.seq, l.label])).toEqual([['rent_2026-11', 1, 'Nov 2026 · 1st'], ['rent_2026-11_2', 2, 'Nov 2026 · 15th']])
  })
  it('fills in a dormant bill\'s past like a live one', () => {
    expect(ids(pastLines({ ...phone, active: false }, { y: 2026, m: 10 }, today, []))).toEqual(['phone_2026-10', 'phone_2026-11'])
  })
})

describe('a month that already holds a row of the bill', () => {
  it('is shown as it is, once, with its rows, and gets no new line', () => {
    const had = row(phone, 2026, 9, { amount: -58.4 })
    const lines = pastLines(phone, { y: 2026, m: 8 }, today, [had, row(water, 2026, 8)])
    expect(ids(lines)).toEqual(['phone_2026-08', 'held:2026-9', 'phone_2026-10', 'phone_2026-11'])
    expect(lines[1].rows).toEqual([had])
  })
  it('counts a one-off entry, an unpaid row and a row holding only a change as holding the month', () => {
    const oneOff = { id: 'phone_2026-10_x2026101', templateKey: 'phone', year: 2026, month: 10, name: 'Comet Mobile', amount: -12, adhoc: true }
    const unpaid = row(phone, 2026, 9, { paid: false })
    const partial = { id: 'phone_2026-11', templateKey: 'phone', year: 2026, month: 11, paid: true }
    expect(ids(pastLines(phone, { y: 2026, m: 8 }, today, [oneOff, unpaid, partial])))
      .toEqual(['phone_2026-08', 'held:2026-9', 'held:2026-10', 'held:2026-11'])
  })
  it('holds a whole month of an every-two-weeks bill when any date has a row', () => {
    const lines = pastLines(pay, { y: 2026, m: 10 }, today, [{ ...row(pay, 2026, 10), id: 'pay_2026-10_2', dueDay: 16 }])
    expect(ids(lines)).toEqual(['held:2026-10', 'pay_2026-11', 'pay_2026-11_2'])
  })
  it('is not held by another bill\'s row', () => {
    expect(ids(pastLines(phone, { y: 2026, m: 11 }, today, [row(water, 2026, 11)]))).toEqual(['phone_2026-11'])
  })
})

describe('what Save writes', () => {
  const keepAll = (text) => () => ({ keep: true, text })
  it('writes each kept line as the row opening its month writes, paid, as his own figure', () => {
    const lines = pastLines(phone, { y: 2026, m: 10 }, today, [])
    const out = pastRowsToWrite(phone, lines, keepAll('61'))
    expect(out).toEqual([
      { id: 'phone_2026-10', data: { ...newRow(phone, 2026, 10, { day: 12 }, 1, 61, false), paid: true, userOverride: true } },
      { id: 'phone_2026-11', data: { ...newRow(phone, 2026, 11, { day: 12 }, 1, 61, false), paid: true, userOverride: true } },
    ])
    expect(Object.keys(out[0].data).sort()).toEqual(['amount', 'autopay', 'category', 'dueDay', 'dueLabel', 'estimated', 'month',
      'name', 'notes', 'paid', 'seq', 'templateKey', 'type', 'userOverride', 'year'])
    expect(out[0].data).toMatchObject({ amount: -61, paid: true, userOverride: true, estimated: false, notes: '', templateKey: 'phone', year: 2026, month: 10, seq: 1, dueDay: 12 })
  })
  it('stores income as received money and keeps a transfer\'s direction', () => {
    const inc = pastRowsToWrite(pay, pastLines(pay, { y: 2026, m: 11 }, today, []), keepAll('1450.25'))
    expect(inc.map((r) => [r.id, r.data.amount, r.data.dueDay, r.data.seq])).toEqual([['pay_2026-11', 1450.25, 13, 1], ['pay_2026-11_2', 1450.25, 27, 2]])
    const tr = pastRowsToWrite(save, pastLines(save, { y: 2026, m: 11 }, today, []), keepAll('200'))
    expect(tr[0].data.amount).toBe(-200)
    const out = pastRowsToWrite({ ...save, amount: 150 }, pastLines(save, { y: 2026, m: 11 }, today, []), keepAll('150'))
    expect(out[0].data.amount).toBe(150)
  })
  it('leaves out a line left out, and writes nothing for a held month', () => {
    const lines = pastLines(phone, { y: 2026, m: 9 }, today, [row(phone, 2026, 10)])
    const out = pastRowsToWrite(phone, lines, (l) => ({ keep: l.id !== 'phone_2026-09', text: '61' }))
    expect(out.map((r) => r.id)).toEqual(['phone_2026-11'])
  })
  it('takes each line\'s own figure and a sum; a 0 is never written (see S2 below)', () => {
    const lines = pastLines(phone, { y: 2026, m: 9 }, today, [])
    const text = { 'phone_2026-09': '57.25', 'phone_2026-10': '=50+11', 'phone_2026-11': '0' }
    expect(pastRowsToWrite(phone, lines, (l) => ({ keep: true, text: text[l.id] }))).toBeNull()
    expect(pastRowsToWrite(phone, lines, (l) => ({ keep: l.id !== 'phone_2026-11', text: text[l.id] })).map((r) => r.data.amount)).toEqual([-57.25, -61])
  })
  it('writes nothing while a kept line cannot be read; a left-out one does not matter', () => {
    const lines = pastLines(phone, { y: 2026, m: 10 }, today, [])
    expect(pastRowsToWrite(phone, lines, () => ({ keep: true, text: '' }))).toBeNull()
    expect(pastRowsToWrite(phone, lines, () => ({ keep: true, text: '6l' }))).toBeNull()
    expect(pastRowsToWrite(phone, lines, () => ({ keep: true, text: '-5' }))).toBeNull()
    expect(pastRowsToWrite(phone, lines, (l) => ({ keep: l.id === 'phone_2026-11', text: l.id === 'phone_2026-11' ? '61' : '' })).map((r) => r.id)).toEqual(['phone_2026-11'])
  })
  it('says what is wrong with a figure', () => {
    expect(lineProblem('')).toBe('blank')
    expect(lineProblem('  ')).toBe('blank')
    expect(lineProblem(undefined)).toBe('blank')
    expect(lineProblem('abc')).toBe('unreadable')
    expect(lineProblem('1.234')).toBe('cents')
    expect(lineProblem('-3')).toBe('negative')
    expect(lineProblem('12.5')).toBeNull()
  })
  it('starts each line with the usual figure as a size', () => {
    expect(usualText(-61)).toBe('61')
    expect(usualText(1450.5)).toBe('1450.50')
    expect(usualText(0)).toBe('')
    expect(usualText(undefined)).toBe('')
  })
})

describe('the last check before writing', () => {
  const planned = pastRowsToWrite(phone, pastLines(phone, { y: 2026, m: 9 }, today, []), () => ({ keep: true, text: '61' }))
  it('keeps everything when nothing changed', () => {
    expect(stillFree(planned, [row(water, 2026, 9)]).map((r) => r.id)).toEqual(['phone_2026-09', 'phone_2026-10', 'phone_2026-11'])
  })
  it('drops a row whose id is taken, or whose month holds a row of the bill by now', () => {
    const taken = { id: 'phone_2026-10', templateKey: 'phone', year: 2026, month: 10, paid: false }
    const oneOff = { id: 'phone_2026-11_x99', templateKey: 'phone', year: 2026, month: 11, adhoc: true }
    expect(stillFree(planned, [taken, oneOff]).map((r) => r.id)).toEqual(['phone_2026-09'])
  })
  it('drops a row whose id holds any document, even one that names no bill or month', () => {
    expect(stillFree(planned, [{ id: 'phone_2026-10' }]).map((r) => r.id)).toEqual(['phone_2026-09', 'phone_2026-11'])
  })
  it('reads no rows as nothing in the way', () => {
    expect(stillFree(planned, undefined)).toHaveLength(3)
  })
})

describe('round of 7 December: $0, a transfer\'s way, the kinds not offered, the months said', () => {
  const { lineProblem: lp, usualText: ut, transferDirection, pastRowsToWrite: rows, pastSaidMonths, pastNotOfferedText } = PM
  it('a kept line of 0 is a problem, as a blank is; a bill with no figure starts its lines empty', () => {
    for (const v of ['0', '0.00', ' 0 ', '00', '$0']) expect(lp(v)).toBe('zero')
    expect(lp('')).toBe('blank')
    expect(lp('0.01')).toBe(null)
    expect(ut(0)).toBe('')
    expect(ut(null)).toBe('')
    expect(ut(-61)).toBe('61')
  })
  it('a transfer goes the way its own figure says, else the way its new rows start, else none', () => {
    const tr = { key: 'tr', name: 'Rainy Day Fund', category: 'Savings', type: 'Transfer', active: true, frequency: 'monthly', dueDay: 1 }
    expect(transferDirection({ ...tr, amount: -200 }, 50)).toBe('to')
    expect(transferDirection({ ...tr, amount: 150 }, -50)).toBe('from')
    expect(transferDirection({ ...tr, amount: 0 }, 80)).toBe('from')
    expect(transferDirection({ ...tr, amount: 0 }, -80)).toBe('to')
    expect(transferDirection({ ...tr, amount: 0 }, 0)).toBe(null)
    const line = { kind: 'new', id: 'tr_2026-10', y: 2026, m: 10, seq: 1, day: 1, label: 'Oct 2026' }
    const keep = () => ({ keep: true, text: '40' })
    expect(rows({ ...tr, amount: 0 }, [line], keep, 0)).toBe(null)
    expect(rows({ ...tr, amount: 0 }, [line], keep)).toBe(null)
    expect(rows({ ...tr, amount: 0 }, [line], keep, 80)[0].data.amount).toBe(40)
    expect(rows({ ...tr, amount: 0 }, [line], keep, -80)[0].data.amount).toBe(-40)
    expect(rows({ ...tr, amount: 150 }, [line], keep)[0].data.amount).toBe(40)
    expect(rows({ ...tr, amount: -150 }, [line], keep)[0].data.amount).toBe(-40)
    expect(rows({ ...tr, amount: -150 }, [line], () => ({ keep: true, text: '0' }))).toBe(null)
  })
  it('says months once each, in order', () => {
    const r = (y, m) => ({ data: { year: y, month: m } })
    expect(pastSaidMonths([r(2026, 9)])).toBe('Sep 2026')
    expect(pastSaidMonths([r(2026, 11), r(2026, 9)])).toBe('Sep 2026 and Nov 2026')
    expect(pastSaidMonths([r(2026, 11), r(2025, 12), r(2026, 11), r(2026, 2)])).toBe('Dec 2025, Feb 2026 and Nov 2026')
  })
  it('says why for each kind it is not offered for, and nothing for one it is', () => {
    expect(pastNotOfferedText({ type: 'Balance', frequency: 'monthly' })).toMatch(/^Past months cannot be filled in for an account/)
    expect(pastNotOfferedText({ type: 'Account' })).toMatch(/for an account/)
    expect(pastNotOfferedText({ type: 'Expense', frequency: 'oneoff' })).toMatch(/one-off bill: it has no schedule/)
    expect(pastNotOfferedText({ type: 'Income', frequency: 'manual' })).toMatch(/"When I say" bill: it has no schedule/)
    for (const f of ['monthly', 'quarterly', 'biweekly', 'semimonthly', undefined]) expect(pastNotOfferedText({ type: 'Expense', frequency: f })).toBe(null)
  })
})

describe('a month holding an entry of the bill off its schedule (lib/offSchedule)', () => {
  // Water is due Feb, May, Aug and Nov. An October entry is off its schedule.
  const aside = row(water, 2026, 10, { paid: false, offSchedule: { next: { year: 2026, month: 11 } } })

  it('is never listed, so nothing is written to it, and it is named in order, once, from the start chosen', () => {
    const counted = row(water, 2026, 6, { paid: false, userOverride: true, offSchedule: { next: { year: 2026, month: 8 } } })
    const twin = { ...aside, id: 'water_2026-10_2' }
    const rows = [aside, twin, counted, row(phone, 2026, 9, { offSchedule: { next: null } })]
    expect(ids(pastLines(water, { y: 2026, m: 1 }, today, rows))).toEqual(['water_2026-02', 'water_2026-05', 'water_2026-08', 'water_2026-11'])
    expect(PM.pastOffMonths(water, { y: 2026, m: 1 }, today, rows)).toEqual(['Jun 2026', 'Oct 2026'])
    expect(PM.pastOffMonths(water, { y: 2026, m: 7 }, today, rows)).toEqual(['Oct 2026'])
  })

  it('names only months the sheet covers: from the start (or 36 months back) to last month', () => {
    const rows = [aside, row(water, 2026, 12, { paid: false, offSchedule: { next: null } }),
      row(water, 2023, 10, { paid: false, offSchedule: { next: null } }), row(water, 2023, 12, { paid: false, offSchedule: { next: null } })]
    expect(PM.pastOffMonths(water, { y: 2023, m: 1 }, today, rows)).toEqual(['Dec 2023', 'Oct 2026'])
    expect(PM.pastOffMonths(water, { y: 2026, m: 11 }, today, rows)).toEqual([])
  })

  it('names nothing with no start, for a bill not offered, or for rows without the mark', () => {
    expect(PM.pastOffMonths(water, null, today, [aside])).toEqual([])
    expect(PM.pastOffMonths({ ...water, nextDue: null }, { y: 2026, m: 1 }, today, [aside])).toEqual([])
    expect(PM.pastOffMonths(water, { y: 2026, m: 1 }, today, [{ ...aside, offSchedule: null }])).toEqual([])
  })
})

describe('asAsked: a stored row exactly as a Save asked for it', () => {
  it('compares every field and value, in any key order, its id aside', () => {
    const data = { templateKey: 'phone', year: 2026, month: 10, amount: -61, paid: true, notes: '' }
    expect(PM.asAsked({ id: 'phone_2026-10', notes: '', paid: true, amount: -61, month: 10, year: 2026, templateKey: 'phone' }, data)).toBe(true)
    expect(PM.asAsked({ id: 'phone_2026-10', ...data, amount: -61.01 }, data)).toBe(false)
    expect(PM.asAsked({ id: 'phone_2026-10', ...data, notes: 'from phone B' }, data)).toBe(false)
    expect(PM.asAsked({ ...data, extra: true }, data)).toBe(false)
    const { notes, ...less } = data
    expect(PM.asAsked(less, data)).toBe(false)
    expect(PM.asAsked(null, data)).toBe(false)
    expect(PM.asAsked(data, null)).toBe(false)
  })
})
