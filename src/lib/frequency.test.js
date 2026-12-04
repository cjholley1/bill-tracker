import { describe, it, expect, afterEach } from 'vitest'
import { occurrencesIn, planMonth, keptIds, withReadDays, advanceNextDue, twiceMonthlyProblem, instanceId } from './frequency'

// Synthetic data only. Date tests pin the timezone they run in, and take every
// date from the test itself, so they pass on any machine on any day.
const realTZ = process.env.TZ
afterEach(() => { if (realTZ === undefined) delete process.env.TZ; else process.env.TZ = realTZ })
const inTZ = (tz, fn) => {
  process.env.TZ = tz
  // the pin has to have taken hold, or the test proves nothing
  const winter = new Date(2026, 11, 1).getTimezoneOffset()
  expect(winter).toBe(tz === 'UTC' ? 0 : 300)
  return fn()
}
const days = (t, y, m) => occurrencesIn(t, y, m).map((o) => o.day)
const allYear = (t, from, count) => {
  const out = []
  for (let k = 0; k < count; k++) { const idx = from.y * 12 + from.m - 1 + k; out.push([Math.floor(idx / 12), (idx % 12) + 1]) }
  return out
}
// the weekday a calendar date falls on, independent of the machine's zone
const weekday = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay()

describe('S2: every-two-weeks dates', () => {
  const pay = { key: 'pay', active: true, frequency: 'biweekly', anchorDate: '2026-07-14' } // a Tuesday

  for (const tz of ['America/New_York', 'UTC']) {
    it(`land on the anchor's weekday all year across both clock changes (${tz})`, () => inTZ(tz, () => {
      const seen = []
      for (const [y, m] of allYear(pay, { y: 2026, m: 7 }, 20)) for (const o of occurrencesIn(pay, y, m)) seen.push([y, m, o.day])
      for (const [y, m, d] of seen) expect(weekday(y, m, d)).toBe(2)
      // consecutive occurrences are exactly 14 days apart, month edges included
      for (let i = 1; i < seen.length; i++) {
        const a = Date.UTC(seen[i - 1][0], seen[i - 1][1] - 1, seen[i - 1][2])
        const b = Date.UTC(seen[i][0], seen[i][1] - 1, seen[i][2])
        expect((b - a) / 86400000).toBe(14)
      }
    }))
    it(`the known winter months (${tz})`, () => inTZ(tz, () => {
      expect(days(pay, 2026, 10)).toEqual([6, 20])
      expect(days(pay, 2026, 11)).toEqual([3, 17])
      expect(days(pay, 2026, 12)).toEqual([1, 15, 29])
      expect(days(pay, 2027, 1)).toEqual([12, 26])
      expect(days(pay, 2027, 3)).toEqual([9, 23])
    }))
    it(`an occurrence on the 1st or the last day of a month is in exactly one month (${tz})`, () => inTZ(tz, () => {
      const first = { key: 'p', active: true, frequency: 'biweekly', anchorDate: '2026-07-03' } // Jan 1 2027 is on it
      expect(days(first, 2026, 12)).toEqual([4, 18])
      expect(days(first, 2027, 1)).toEqual([1, 15, 29])
      let total = 0
      for (const [y, m] of allYear(first, { y: 2026, m: 7 }, 12)) total += occurrencesIn(first, y, m).length
      // 2026-07-03 .. 2027-06-30 holds 26 fortnights and the first of the next is Jul 2 2027
      expect(total).toBe(26)
    }))
  }

  it('an anchor after the month, and one long before it, both line up', () => inTZ('America/New_York', () => {
    const late = { key: 'p', active: true, frequency: 'biweekly', anchorDate: '2027-02-02' }
    expect(days(late, 2026, 12)).toEqual([8, 22])
    const old = { key: 'p', active: true, frequency: 'biweekly', anchorDate: '2018-01-03' }
    expect(days(old, 2026, 12)).toEqual([9, 23])
  }))
})

describe('S2: stored rows and the corrected dates', () => {
  const pay = { key: 'pay', active: true, frequency: 'biweekly', anchorDate: '2026-07-14' }
  // what the old engine stored for December: days one early, the 1st missing
  const row = (id, dueDay, over = {}) => ({ id, templateKey: 'pay', year: 2026, month: 12, dueDay, paid: false, notes: '', userOverride: false, ...over })

  it('a month with no rows gets the usual ids', () => {
    const { slots } = planMonth(pay, 2026, 12, [])
    expect(slots.map((s) => [s.occ.day, s.id])).toEqual([[1, 'pay_2026-12'], [15, 'pay_2026-12_2'], [29, 'pay_2026-12_3']])
  })
  it('rows stored a day early keep their ids and days; only the missing one is new, on a free id', () => {
    const rows = [row('pay_2026-12', 14, { paid: true }), row('pay_2026-12_2', 28, { notes: 'late' })]
    const { slots, leftover } = planMonth(pay, 2026, 12, rows)
    const by = Object.fromEntries(slots.map((s) => [s.occ.day, s]))
    expect(by[15].id).toBe('pay_2026-12')
    expect(by[29].id).toBe('pay_2026-12_2')
    expect(by[1].row).toBe(null)
    expect(by[1].id).toBe('pay_2026-12_3')
    expect(by[1].idSeq).toBe(3)
    expect(leftover).toEqual([])
    // no two occurrences share an id, and a new id never equals a stored one
    expect(new Set(slots.map((s) => s.id)).size).toBe(3)
  })
  it('planning again once the missing row exists writes nothing new', () => {
    const rows = [row('pay_2026-12', 14, { paid: true }), row('pay_2026-12_2', 28, { notes: 'x' }), row('pay_2026-12_3', 1)]
    const { slots } = planMonth(pay, 2026, 12, rows)
    expect(slots.every((s) => s.row)).toBe(true)
  })
  it('a row the owner moved by hand still counts as its occurrence, so it is not doubled', () => {
    const rows = [row('pay_2026-12', 18, { userOverride: true })]
    const { slots } = planMonth(pay, 2026, 12, rows)
    expect(slots.find((s) => s.occ.day === 15).row.id).toBe('pay_2026-12')
    expect(slots.filter((s) => !s.row).length).toBe(2)
  })
  it('a month never gets more rows of the bill than it has dates, wherever the stored rows sit', () => {
    // dates are the 1st, 15th and 29th
    const cases = [
      [row('pay_2026-12', null), row('pay_2026-12_2', 28), row('pay_2026-12_3', 1)],        // one row has no day
      [row('pay_2026-12', 3), row('pay_2026-12_2', 17), row('pay_2026-12_3', 31)],           // the anchor moved two days
      [row('pay_2026-12', 1), row('pay_2026-12_2', 22, { userOverride: true }), row('pay_2026-12_3', 29)], // moved a week by hand
      [row('pay_2026-12', null, { paid: true }), row('pay_2026-12_2', null), row('pay_2026-12_3', null)],  // no days at all
      [row('pay_2026-12', 9), row('pay_2026-12_2', 23), row('pay_2026-12_3', 24)],           // untouched, off by many days
    ]
    for (const rows of cases) {
      const { slots, leftover } = planMonth(pay, 2026, 12, rows)
      expect(slots.filter((s) => !s.row), JSON.stringify(rows.map((r) => r.dueDay))).toEqual([])
      expect(new Set(slots.map((s) => s.id))).toEqual(new Set(rows.map((r) => r.id)))
      expect(leftover).toEqual([])
    }
  })
  it('fewer rows than dates: one new row per missing date, each stored row used once', () => {
    const { slots } = planMonth(pay, 2026, 12, [row('pay_2026-12', null), row('pay_2026-12_2', 28)])
    expect(slots.filter((s) => !s.row).length).toBe(1)
    expect(slots.find((s) => s.occ.day === 29).row.id).toBe('pay_2026-12_2')
    expect(slots.find((s) => !s.row).id).toBe('pay_2026-12_3')
  })
  it('more rows than dates: the extra row is left over, never matched twice', () => {
    const rows = [row('pay_2026-12', 1), row('pay_2026-12_2', 15), row('pay_2026-12_3', 29), row('pay_2026-12_4', 20)]
    const { slots, leftover } = planMonth(pay, 2026, 12, rows)
    expect(slots.every((s) => s.row)).toBe(true)
    expect(leftover.map((r) => r.id)).toEqual(['pay_2026-12_4'])
  })
  it('a row is matched to the nearest date, and an exact day always wins', () => {
    const rows = [row('pay_2026-12', 16), row('pay_2026-12_2', 15)]
    const { slots } = planMonth(pay, 2026, 12, rows)
    expect(slots.find((s) => s.occ.day === 15).row.id).toBe('pay_2026-12_2')
    expect(slots.find((s) => s.occ.day === 29).row.id).toBe('pay_2026-12')
    expect(slots.find((s) => s.occ.day === 1).row).toBe(null)
  })

  it('other schedules are matched by id exactly as before', () => {
    const rent = { key: 'rent', active: true, frequency: 'monthly', dueDay: 5 }
    const { slots, leftover } = planMonth(rent, 2026, 12, [{ id: 'rent_2026-12', templateKey: 'rent', year: 2026, month: 12 }])
    expect(slots[0].row.id).toBe('rent_2026-12')
    expect(leftover).toEqual([])
  })
})

describe('C2: a twice-a-month bill never lands twice on one date', () => {
  it('a blank second day that falls back to the first day is one row', () => {
    const t = { key: 'pay', active: true, frequency: 'semimonthly', dueDay: 15, dueDay2: null }
    expect(occurrencesIn(t, 2026, 12)).toEqual([{ day: 15, seq: 1 }])
  })
  it('equal days are one row; 30 and 31 in February are one row, in March two', () => {
    const t = { key: 'pay', active: true, frequency: 'semimonthly', dueDay: 30, dueDay2: 31 }
    expect(occurrencesIn(t, 2027, 2)).toEqual([{ day: 28, seq: 1 }])
    expect(days(t, 2027, 3)).toEqual([30, 31])
    expect(days({ ...t, dueDay: 10, dueDay2: 10 }, 2026, 12)).toEqual([10])
  })
  it('two different days are still two rows, in order', () => {
    expect(occurrencesIn({ key: 'p', active: true, frequency: 'semimonthly', dueDay: 20, dueDay2: 5 }, 2026, 12))
      .toEqual([{ day: 5, seq: 1 }, { day: 20, seq: 2 }])
  })
  it('the sheet refuses a blank, equal or out-of-range pair and says why; a good pair passes', () => {
    expect(twiceMonthlyProblem(15, NaN)).toMatch(/two days/)
    expect(twiceMonthlyProblem(NaN, 15)).toMatch(/two days/)
    expect(twiceMonthlyProblem(15, 15)).toMatch(/different/)
    expect(twiceMonthlyProblem(0, 15)).toMatch(/two days/)
    expect(twiceMonthlyProblem(1, 15)).toBe(null)
    expect(twiceMonthlyProblem(31, 30)).toBe(null)
  })
})

describe('S12: a bill with no due day has no day', () => {
  for (const frequency of ['monthly', undefined]) {
    it(`monthly (${frequency}) with no day is undated`, () => {
      expect(occurrencesIn({ key: 'b', active: true, frequency, dueDay: null }, 2026, 12)).toEqual([{ day: null, seq: 1 }])
    })
  }
  it('interval and manual bills with no day are undated, with a day they keep it (clamped)', () => {
    const annual = { key: 'b', active: true, frequency: 'annual', nextDue: { year: 2026, month: 12 }, dueDay: null }
    expect(occurrencesIn(annual, 2026, 12)).toEqual([{ day: null, seq: 1 }])
    expect(occurrencesIn({ ...annual, dueDay: 31 }, 2026, 12)).toEqual([{ day: 31, seq: 1 }])
    const manual = { key: 'b', active: true, frequency: 'manual', nextDue: { year: 2026, month: 12 } }
    expect(occurrencesIn(manual, 2026, 12)).toEqual([{ day: null, seq: 1 }])
    expect(occurrencesIn({ ...manual, dueDay: 31 }, 2027 - 1, 12)[0].day).toBe(31)
  })
  it('every-two-weeks and twice-a-month bills still get days', () => {
    expect(days({ key: 'b', active: true, frequency: 'biweekly', anchorDate: '2026-07-14' }, 2026, 12).every((d) => d > 0)).toBe(true)
    expect(days({ key: 'b', active: true, frequency: 'semimonthly', dueDay: null, dueDay2: 15 }, 2026, 12)).toEqual([1, 15])
  })
  it('a real due day 1 stays day 1', () => {
    expect(occurrencesIn({ key: 'b', active: true, frequency: 'monthly', dueDay: 1 }, 2026, 12)).toEqual([{ day: 1, seq: 1 }])
  })

  const rows = [
    { id: 'a_2026-12', templateKey: 'a', dueDay: 1 },   // undated bill, day only from the old default
    { id: 'b_2026-12', templateKey: 'b', dueDay: 1 },   // bill that really is due on the 1st
    { id: 'c_2026-12', templateKey: 'c', dueDay: 1 },   // paid-every-two-weeks: its days come from the anchor
    { id: 'a_2026-12_x9', templateKey: 'a', dueDay: 1, adhoc: true },
    { id: 'a_2026-11', templateKey: 'a', dueDay: 7 },    // a day someone chose
    { id: 'a_2026-10', templateKey: 'a', dueDay: null },
  ]
  const templates = [{ key: 'a', dueDay: null }, { key: 'b', dueDay: 1 }, { key: 'c', dueDay: null, frequency: 'biweekly' }]
  it('rows holding the old default day read as undated; nothing else changes and the stored rows are untouched', () => {
    const before = JSON.stringify(rows)
    const read = withReadDays(rows, templates)
    expect(read.map((r) => r.dueDay)).toEqual([null, 1, 1, 1, 7, null])
    expect(JSON.stringify(rows)).toBe(before)
    expect(read[1]).toBe(rows[1])
  })
})

describe('S10: nextDue only moves forward when a row is paid', () => {
  const annual = { frequency: 'annual', nextDue: { year: 2027, month: 5 } }
  it('an older row leaves nextDue where it is', () => {
    expect(advanceNextDue(annual, 2026, 3)).toBe(null)
    expect(advanceNextDue({ frequency: 'quarterly', nextDue: { year: 2027, month: 1 } }, 2024, 1)).toBe(null)
  })
  it('a row at or past nextDue advances it by the interval', () => {
    expect(advanceNextDue(annual, 2027, 5)).toEqual({ year: 2028, month: 5 })
    expect(advanceNextDue({ frequency: 'quarterly', nextDue: { year: 2026, month: 10 } }, 2026, 10)).toEqual({ year: 2027, month: 1 })
    expect(advanceNextDue({ frequency: 'semiannual', nextDue: null }, 2026, 12)).toEqual({ year: 2027, month: 6 })
  })
  it('a row paid in the month nextDue already moved past does not pull it back', () => {
    expect(advanceNextDue({ frequency: 'annual', nextDue: { year: 2027, month: 3 } }, 2026, 3)).toBe(null)
  })
  it('monthly and manual bills never move', () => {
    expect(advanceNextDue({ frequency: 'monthly' }, 2026, 3)).toBe(null)
    expect(advanceNextDue({ frequency: 'manual', nextDue: { year: 2026, month: 3 } }, 2026, 3)).toBe(null)
  })
})

describe('instance ids are unchanged', () => {
  it('seq 1 keeps the original shape', () => {
    expect(instanceId('pay', 2026, 12)).toBe('pay_2026-12')
    expect(instanceId('pay', 2026, 12, 2)).toBe('pay_2026-12_2')
  })
})

describe('a day the owner typed on a bill with no day of its own', () => {
  const templates = [{ key: 'a', dueDay: null }]
  it('is kept when it is the 1st; the old default 1st still reads as undated', () => {
    const rows = [
      { id: 'a_2026-12', templateKey: 'a', dueDay: 1, userOverride: true, dayByHand: true },
      { id: 'a_2026-11', templateKey: 'a', dueDay: 1, userOverride: true }, // an amount was typed, not the day
      { id: 'a_2026-10', templateKey: 'a', dueDay: 1 },
    ]
    expect(withReadDays(rows, templates).map((r) => r.dueDay)).toEqual([1, null, null])
  })
})

describe('row ids a month keeps besides those of its dates', () => {
  it('a twice-a-month bill keeps its second id, whatever its days', () => {
    for (const t of [{ key: 'util', frequency: 'semimonthly', dueDay: 15, dueDay2: 15 },
      { key: 'util', frequency: 'semimonthly', dueDay: 30, dueDay2: 31 },
      { key: 'util', frequency: 'semimonthly', dueDay: 15, dueDay2: null }]) {
      expect(keptIds(t, 2027, 2)).toEqual(['util_2027-02_2'])
      const ids = new Set([...keptIds(t, 2027, 2), ...planMonth(t, 2027, 2, []).slots.map((s) => s.id)])
      expect(ids.has('util_2027-02')).toBe(true)
    }
  })
  it('no other schedule keeps an extra id', () => {
    for (const frequency of [undefined, 'monthly', 'biweekly', 'quarterly', 'annual', 'manual']) {
      expect(keptIds({ key: 'k', frequency, anchorDate: '2026-07-03' }, 2027, 2)).toEqual([])
    }
  })
})

describe('which bills with no due day read an old day 1 as undated', () => {
  const row = (k) => ({ id: k + '_2026-12', templateKey: k, dueDay: 1 })
  it('every schedule that takes its day from the bill, a One-off bill included', () => {
    for (const frequency of [undefined, 'monthly', 'quarterly', 'semiannual', 'annual', 'manual', 'oneoff']) {
      expect([frequency, withReadDays([row('k')], [{ key: 'k', dueDay: null, frequency }])[0].dueDay]).toEqual([frequency, null])
    }
  })
  it('not every two weeks or twice a month, whose days come from their own schedule', () => {
    for (const frequency of ['biweekly', 'semimonthly']) {
      expect([frequency, withReadDays([row('k')], [{ key: 'k', dueDay: null, frequency }])[0].dueDay]).toEqual([frequency, 1])
    }
  })
  it('a one-off entry added by hand keeps the day it was given', () => {
    const adhoc = { id: 'k_2026-12_x7', templateKey: 'k', dueDay: 1, adhoc: true }
    expect(withReadDays([adhoc], [{ key: 'k', dueDay: null, frequency: 'oneoff' }])[0].dueDay).toBe(1)
  })
})
