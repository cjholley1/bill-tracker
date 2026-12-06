// B5: a bill's history in the month row sheet, and the one warning while
// typing. Made-up household.
import { describe, it, expect } from 'vitest'
import { recordedByMonth, middle, billHistory, wellAbove, amountWarning, isRecorded, USUAL_NEEDS } from './billHistory'

// A row ticked paid unless the test says otherwise: a recorded figure.
const row = (y, m, amount, extra = {}) => ({ id: `power_${y}-${String(m).padStart(2, '0')}`, templateKey: 'power', year: y, month: m, seq: 1, type: 'Expense', amount, paid: true, userOverride: false, ...extra })
const dec = row(2026, 12, -176.38)
// The fixture's December case: June to November near $105, last December $176.80.
const year = [row(2025, 12, -176.8), row(2026, 1, -180.1), row(2026, 2, -170.2), row(2026, 3, -150.4), row(2026, 4, -130.3), row(2026, 5, -112.6),
  row(2026, 6, -101.1), row(2026, 7, -98.2), row(2026, 8, -104.9), row(2026, 9, -105.48), row(2026, 10, -109.7), row(2026, 11, -118.3)]

describe('what counts as recorded', () => {
  it('the bill\'s own slot, months before the row\'s, with a figure', () => {
    const rows = [...year, dec, row(2027, 1, -99),
      row(2025, 11, 0), row(2025, 10, -50, { estimated: true }), row(2025, 9, 20, { isCredit: true }),
      { ...row(2025, 8, -40), id: 'power_2025-08_x123', adhoc: true }, { ...row(2025, 7, -41), id: 'power_2025-07_x9' },
      { ...row(2025, 6, -60), seq: 2, id: 'power_2025-06_2' }, { ...row(2025, 5, -70), templateKey: 'water' }]
    const got = recordedByMonth(dec, rows)
    expect([...got.keys()].map((i) => `${Math.floor(i / 12)}-${(i % 12) + 1}`)).toEqual(year.map((r) => `${r.year}-${r.month}`))
  })
  it('a row of another slot reads its own slot', () => {
    const second = { ...row(2026, 12, -10), seq: 2 }
    expect(recordedByMonth(second, [{ ...row(2026, 11, -9), seq: 2 }, row(2026, 11, -100)]).get(2026 * 12 + 10)).toBe(-9)
  })
  it('a month with two rows of the slot counts their sum, to the cent', () => {
    expect(recordedByMonth(dec, [row(2026, 11, -0.1), { ...row(2026, 11, -0.2), id: 'dup' }]).get(2026 * 12 + 10)).toBe(-0.3)
  })
  it('a row with no seq is the first slot', () => {
    const { seq, ...noSeq } = row(2026, 11, -5)
    expect(seq).toBe(1)
    expect(recordedByMonth({ ...dec, seq: undefined }, [noSeq]).size).toBe(1)
  })
})

// M1: only a figure a person settled is history. Today is 6 December 2026 in
// these cases; the app makes rows for months ahead, and keeps rows nobody
// ticked for months gone by.
describe('recorded means ticked paid or typed', () => {
  it('a row nobody ticked or typed is not recorded, missed or forecast; paid or typed is', () => {
    expect(isRecorded({ paid: false, userOverride: false })).toBe(false)
    expect(isRecorded({})).toBe(false)
    expect(isRecorded({ paid: true })).toBe(true)
    expect(isRecorded({ paid: false, userOverride: true })).toBe(true)
  })
  it('an unpaid past row (a missed bill) is a gap, not a figure: November', () => {
    const rows = [...year.slice(0, 11), row(2026, 11, -193.51, { paid: false }), dec]
    const h = billHistory(dec, rows)
    expect(h.recent[0]).toEqual({ y: 2026, m: 10, amount: -109.7 })
    expect(h.recent.map((r) => r.m)).not.toContain(11)
    expect(h.bars[11]).toEqual({ y: 2026, m: 11, amount: null, lastYear: false })
  })
  it('a figure typed on a row not yet paid counts', () => {
    const h = billHistory(dec, [...year.slice(0, 11), row(2026, 11, -120, { paid: false, userOverride: true }), dec])
    expect(h.recent[0]).toEqual({ y: 2026, m: 11, amount: -120 })
  })
  it('forecast rows in later months are left out: February 2027 sees December and January as gaps', () => {
    const feb = row(2027, 2, -138, { paid: false })
    const rows = [...year, row(2026, 12, -176.38, { paid: false }), row(2027, 1, -138, { paid: false }), feb]
    const h = billHistory(feb, rows)
    expect(h.recent[0]).toEqual({ y: 2026, m: 11, amount: -118.3 })
    expect(h.bars.slice(-2).map((b) => b.amount)).toEqual([null, null])
    expect(h.usual).toBe(-105.19)
    expect(h.lastYear).toEqual({ y: 2026, m: 2, amount: -170.2 })
  })
  it('a row paid ahead, in a month after today and before the sheet\'s, counts; one in or after the sheet\'s month does not', () => {
    const mar = row(2027, 3, -40, { paid: false })
    const rows = [row(2027, 1, -40), row(2027, 2, -41), row(2027, 3, -42), row(2027, 4, -43), mar]
    const h = billHistory(mar, rows)
    expect(h.recent.map((r) => `${r.y}-${r.m}`)).toEqual(['2027-2', '2027-1'])
  })
  it('the same month last year must be recorded too', () => {
    const h = billHistory(dec, [row(2025, 12, -300, { paid: false }), ...year.slice(1), dec])
    expect(h.lastYear).toBeNull()
    expect(h.bars[0]).toEqual({ y: 2025, m: 12, amount: null, lastYear: true })
  })
  it(`a usual needs ${USUAL_NEEDS} recorded figures: none from one or two, and then nothing is warned against`, () => {
    expect(USUAL_NEEDS).toBe(3)
    const one = billHistory(dec, [row(2026, 11, -50), dec])
    expect(one.recent).toHaveLength(1)
    expect(one.usual).toBeNull()
    expect(amountWarning({ type: 'Expense' }, one, '900', '')).toBeNull()
    const three = billHistory(dec, [row(2026, 11, -50), row(2026, 10, -60), row(2026, 9, -70), dec])
    expect(three.usual).toBe(-60)
    expect(amountWarning({ type: 'Expense' }, three, '900', '')).toEqual({ typed: 900, usual: 60 })
  })
  it('forecasts never make a usual, however many there are', () => {
    const feb = row(2027, 2, -138, { paid: false })
    const forecasts = [1, 2, 3, 4, 5, 6].map((k) => row(2026, 6 + k > 12 ? 1 : 6 + k, -100, { paid: false }))
    expect(billHistory(feb, [...forecasts, feb])).toBeNull()
  })
})

describe('the middle', () => {
  it('odd: the middle one; even: halfway between the two middle ones', () => {
    expect(middle([3, 1, 2])).toBe(2)
    expect(middle([4, 1, 3, 2])).toBe(2.5)
    expect(middle([-105.48, -104.9])).toBe(-105.19)
    expect(middle([7])).toBe(7)
    expect(middle([1.13, 1.15])).toBe(1.14)       // worked in whole cents: 1.15 * 100 is 114.999…
    expect(middle([])).toBeNull()
  })
})

describe('the history', () => {
  const h = billHistory(dec, [...year, dec])
  it('the last six recorded, newest first, and their middle as the usual', () => {
    expect(h.recent.map((r) => `${r.y}-${r.m} ${r.amount}`)).toEqual(['2026-11 -118.3', '2026-10 -109.7', '2026-9 -105.48', '2026-8 -104.9', '2026-7 -98.2', '2026-6 -101.1'])
    expect(h.usual).toBe(-105.19)
  })
  it('the same month last year', () => {
    expect(h.lastYear).toEqual({ y: 2025, m: 12, amount: -176.8 })
  })
  it('twelve bars, the year before the row, oldest first, last year\'s month marked', () => {
    expect(h.bars).toHaveLength(12)
    expect(h.bars[0]).toEqual({ y: 2025, m: 12, amount: -176.8, lastYear: true })
    expect(h.bars[11]).toEqual({ y: 2026, m: 11, amount: -118.3, lastYear: false })
    expect(h.bars.filter((b) => b.lastYear)).toHaveLength(1)
  })
  it('a month with nothing recorded is an empty bar, and no last year where there was none', () => {
    const few = billHistory(dec, [row(2026, 11, -50), row(2026, 9, -60)])
    expect(few.recent).toHaveLength(2)
    expect(few.usual).toBeNull()          // two recorded figures give no usual
    expect(few.lastYear).toBeNull()
    expect(few.bars.filter((b) => b.amount != null)).toHaveLength(2)
    expect(few.bars[10]).toEqual({ y: 2026, m: 10, amount: null, lastYear: false })
  })
  it('none for a row with nothing before it, an extra entry, a credit, or a row of no bill', () => {
    expect(billHistory(dec, [dec])).toBeNull()
    expect(billHistory({ ...dec, adhoc: true }, year)).toBeNull()
    expect(billHistory({ ...dec, id: 'power_2026-12_x77' }, year)).toBeNull()
    expect(billHistory({ ...dec, isCredit: true }, year)).toBeNull()
    expect(billHistory({ ...dec, templateKey: null }, year)).toBeNull()
    expect(billHistory(null, year)).toBeNull()
  })
  it('across a new year', () => {
    const jan = row(2027, 1, -1)
    const hj = billHistory(jan, [row(2026, 1, -9), row(2026, 12, -8)])
    expect(hj.lastYear).toEqual({ y: 2026, m: 1, amount: -9 })
    expect(hj.bars[0]).toMatchObject({ y: 2026, m: 1, lastYear: true })
    expect(hj.bars[11]).toMatchObject({ y: 2026, m: 12, amount: -8 })
  })
})

describe('well above', () => {
  it('more than 25% and at least $10 above, as sizes', () => {
    expect(wellAbove(140, 100)).toBe(true)
    expect(wellAbove(125, 100)).toBe(false)        // exactly 25%: not more
    expect(wellAbove(125.01, 100)).toBe(true)
    expect(wellAbove(47.37, 37.37)).toBe(true)     // just over 25%, and exactly $10 above
    expect(wellAbove(47.36, 37.37)).toBe(false)    // $9.99 above
    expect(wellAbove(50, 40)).toBe(false)          // exactly 25%
    expect(wellAbove(19.99, 10)).toBe(false)       // twice, but $9.99 above
    expect(wellAbove(20, 10)).toBe(true)           // twice and $10 above
    expect(wellAbove(-140, -100)).toBe(true)
    expect(wellAbove(80, 100)).toBe(false)
  })
})

describe('the warning while typing', () => {
  const h = billHistory(dec, [...year, dec])
  const exp = { type: 'Expense' }
  it('$340 for December warns, naming the figure and the usual', () => {
    expect(amountWarning(exp, h, '340', '176.38')).toEqual({ typed: 340, usual: 105.19 })
  })
  it('a December bill in line with last December does not, though well above the usual', () => {
    expect(amountWarning(exp, h, '176.38', '')).toBeNull()
    expect(amountWarning(exp, h, '220', '')).toBeNull()       // 24.4% above last December
    expect(amountWarning(exp, h, '221.01', '')).toEqual({ typed: 221.01, usual: 105.19 })
  })
  it('with no figure last year, well above the usual warns', () => {
    const noLy = { ...h, lastYear: null }
    expect(amountWarning(exp, noLy, '176.38', '')).toEqual({ typed: 176.38, usual: 105.19 })
  })
  it('nothing for the figure the field opened with, text it cannot read, or a figure in line', () => {
    expect(amountWarning(exp, h, '340', '340')).toBeNull()
    expect(amountWarning(exp, h, '34o', '')).toBeNull()
    expect(amountWarning(exp, h, '', '1')).toBeNull()
    expect(amountWarning(exp, h, '120', '')).toBeNull()
  })
  it('a figure in line with the usual does not warn, even well above last year', () => {
    const cheapLastYear = { ...h, lastYear: { y: 2025, m: 12, amount: -50 } }
    expect(amountWarning(exp, cheapLastYear, '110', '')).toBeNull()
  })
  it('a sum is read as its figure', () => {
    expect(amountWarning(exp, h, '=300+40', '')).toEqual({ typed: 340, usual: 105.19 })
  })
  it('only for an expense with a usual: never income, a transfer, a balance or a credit', () => {
    for (const t of ['Income', 'Transfer', 'Balance']) expect(amountWarning({ type: t }, h, '340', '')).toBeNull()
    expect(amountWarning({ type: 'Expense', isCredit: true }, h, '340', '')).toBeNull()
    expect(amountWarning(exp, null, '340', '')).toBeNull()
    expect(amountWarning(exp, { ...h, usual: null }, '340', '')).toBeNull()
  })
})
