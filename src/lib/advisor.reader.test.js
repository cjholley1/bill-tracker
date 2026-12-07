// The independent reader's households, each held at the figure it must read:
// a repriced bill still counts as not moving, rental figures add to their
// total and average over the months on record, a half-entered month does not
// drop an account, a chart ends on its headline, money is written "-$157", and
// a cushion exactly at three months is already there. Made-up rows only.
import { describe, it, expect } from 'vitest'
import {
  buildLedger, healthRead, keptByMonth, keptPace, cushionReach, typicalMonth, fixedBills, doesNotMove, stretches,
  lastWindow, rentalsOver, missionsRead, missionSavings, longCarries, cashSeries, dropOuts, REPRICED_MAX_RUNS,
} from './advisor'

const TEMPLATES = [
  { key: 'chk', name: 'Checking', type: 'Balance', category: 'Balance', accountKind: 'checking' },
  { key: 'svg', name: 'Savings', type: 'Balance', category: 'Balance', accountKind: 'savings' },
]
const mi = (y, m) => y * 12 + (m - 1)
const ym = (i) => ({ y: Math.floor(i / 12), m: (i % 12) + 1 })
const row = (i, o) => ({ ...ym(i), year: ym(i).y, month: ym(i).m, name: o.name || o.key || o.category, templateKey: o.key, ...o })
const income = (i, amount, key = 'pay', category = 'Pay') => row(i, { type: 'Income', category, amount, key })
const exp = (i, key, category, amount, more = {}) => row(i, { type: 'Expense', category, amount: -Math.abs(amount), key, ...more })
const transfer = (i, intoSavings) => row(i, { type: 'Transfer', category: 'Transfer', amount: -intoSavings, key: 'sav' })
const bal = (i, which, amount, more = {}) => row(i, { type: 'Balance', category: 'Balance', amount, key: which, name: which === 'chk' ? 'Checking' : 'Savings', ...more })
const ledger = (instances, today, rentals = [], templates = TEMPLATES) => buildLedger({ instances, templates, rentalGroups: rentals, today: { day: 10, ...today } })
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k)

describe('bills that do not move: repriced now and then still counts, wandering does not (reader P1)', () => {
  // Rent 4,900; insurance 190 to August 2026, then 210; food 1,000 and 1,300 by turns; income 10,000.
  const rows = range(mi(2025, 3), mi(2027, 2)).flatMap((i) => [income(i, 10000), exp(i, 'rent', 'Housing', 4900),
    exp(i, 'ins', 'Insurance', i >= mi(2026, 9) ? 210 : 190), exp(i, 'v', 'Food', 1000 + (i % 2) * 300)])
  const H = healthRead(ledger(rows, { y: 2027, m: 3 }))
  it('reads 51% and watch, counting the insurance at what was actually paid', () => {
    expect(H.fixed.share).toBe(51)
    expect(H.fixed.verdict).toBe('watch')
    expect(H.fixed.bills.map((b) => [b.key, b.total, b.amounts])).toEqual([['rent', 5880000, 1], ['ins', 240000, 2]])
  })
  it('says what the rule left out, a month: the food that moved, unnamed (it changes every time), and no card bills here', () => {
    expect(H.fixed.leftOut).toEqual({ card: 0, moving: 115000, bills: [] })
  })
  it('steady bills paid by card are reported, not counted', () => {
    const card = range(mi(2026, 3), mi(2027, 2)).flatMap((i) => [income(i, 1000), exp(i, 'stream', 'Fun', 15, { onCard: true })])
    const fb = fixedBills(lastWindow(ledger(card, { y: 2027, m: 3 })))
    expect(fb).toMatchObject({ total: 0, card: 18000, moving: 0 })
  })
})

describe('what counts as steady, edge by edge', () => {
  it('runs at one amount, each joining while within 1% of its largest', () => {
    expect(stretches([100, 101, 100, 120, 120])).toEqual([{ n: 3, min: 100, max: 101 }, { n: 2, min: 120, max: 120 }])
    expect(stretches([100, 102])).toEqual([{ n: 1, min: 100, max: 100 }, { n: 1, min: 102, max: 102 }])
  })
  it('one amount throughout needs two times; one time is not enough', () => {
    expect(doesNotMove([500, 500])).toBe(true)
    expect(doesNotMove([500])).toBe(false)
  })
  it('a run in the middle shorter than three is wandering; the first and last may be short, the longest may not', () => {
    expect(doesNotMove([100, 100, 100, 130, 130, 130])).toBe(true)
    expect(doesNotMove([90, 100, 100, 100, 130])).toBe(true)
    expect(doesNotMove([100, 100, 100, 130, 130, 160, 160, 160])).toBe(false)
    expect(doesNotMove([100, 100, 130])).toBe(false)
    expect(doesNotMove([100, 130, 100, 130])).toBe(false)
    expect(doesNotMove([100, 100, 100, 130, 130, 130, 160])).toBe(true)
  })
})

describe('rentals: figures that add to their total, averaged over the months on record', () => {
  it('three rentals of $100.50 a month print parts that add to the $302 total (reader R1)', () => {
    const rows = range(mi(2026, 2), mi(2027, 1)).flatMap((i) => ['Elm', 'Pine', 'Oak'].flatMap((g) =>
      [income(i, 1000.5, `${g}r`, g), exp(i, `${g}c`, g, 900)]))
    const H = healthRead(ledger(rows, { y: 2027, m: 2 }, ['Elm', 'Pine', 'Oak']))
    expect(Math.round(H.rentals.perMonth / 100)).toBe(302)
    expect(H.rentals.each.map((r) => r.shown)).toEqual([101, 101, 100])
  })
  it('a rental on record four months reads +$400 over 4 months, not +$133 (reader N1)', () => {
    const rows = range(mi(2025, 3), mi(2027, 2)).flatMap((i) => [income(i, 5000), exp(i, 'x', 'Food', 1000),
      ...(i >= mi(2026, 11) ? [income(i, 1000, 'er', 'Elm'), exp(i, 'ec', 'Elm', 600)] : [])])
    const H = healthRead(ledger(rows, { y: 2027, m: 3 }, ['Elm']))
    expect(H.rentals.each[0]).toMatchObject({ months: 4, n: 12, perMonth: 40000, shown: 400, monthsIn: 4 })
    expect(H.rentals.perMonth).toBe(40000)
  })
  it('a rental losing money is priced at its own printed month, over its own months', () => {
    const rows = range(mi(2026, 3), mi(2027, 2)).flatMap((i) => [income(i, 5000), exp(i, 'x', 'Food', 1000),
      ...(i >= mi(2026, 11) ? [income(i, 500, 'er', 'Elm'), exp(i, 'ec', 'Elm', 800)] : [])])
    const f = healthRead(ledger(rows, { y: 2027, m: 3 }, ['Elm'])).findings.find((x) => x.key === 'rental:Elm')
    expect(f).toMatchObject({ perMonth: 300, perYear: 3600, about: false })
    expect(f.text).toBe('Over the last 4 months its bills came to $300 a month more than its rent, $3,600 a year.')
  })
  it('rentalsOver gives the same parts to every screen that prints them', () => {
    const rows = range(mi(2026, 2), mi(2027, 1)).flatMap((i) => ['Elm', 'Pine'].flatMap((g) => [income(i, 10.25, `${g}r`, g)]))
    const L = ledger(rows, { y: 2027, m: 2 }, ['Elm', 'Pine'])
    expect(rentalsOver(lastWindow(L), ['Elm', 'Pine']).map((r) => r.shown)).toEqual(healthRead(L).rentals.each.map((r) => r.shown))
  })
})

describe('a half-entered month never drops an account (reader B1)', () => {
  // Checking 2,000 every month; savings 10,000 every month but the current one, not yet entered.
  const rows = range(mi(2025, 3), mi(2027, 3)).flatMap((i) => [income(i, 5000), exp(i, 'x', 'Food', 3000), bal(i, 'chk', 2000),
    ...(i < mi(2027, 3) ? [bal(i, 'svg', 10000)] : [])])
  it('carries the savings from its last row and marks the figure estimated: 4 months, not 0.7', () => {
    const H = healthRead(ledger(rows, { y: 2027, m: 3 }))
    expect(H.cushion.cash).toMatchObject({ cash: 1200000, estimated: true, m: 3 })
    expect(H.cushion.months).toBe(4)
    expect(H.cushion.history[H.cushion.history.length - 1]).toMatchObject({ value: 4, estimated: true })
  })
  it('missions read the latest month with a savings row of its own, as Projections does; the months to a cushion read the carried cash', () => {
    const L = ledger(rows, { y: 2027, m: 3 })
    expect(missionsRead(L, []).savings).toMatchObject({ y: 2027, m: 2, savings: 1000000, estimated: false })
    expect(cushionReach(L).cash).toMatchObject({ cash: 1200000, estimated: true })
  })
  it('an account whose template is switched off is not carried', () => {
    const off = [TEMPLATES[0], { ...TEMPLATES[1], active: false }]
    expect(healthRead(ledger(rows, { y: 2027, m: 3 }, [], off)).cushion.cash).toMatchObject({ cash: 200000, estimated: false })
  })
  it('a month with every account entered is not marked estimated', () => {
    const whole = rows.concat([bal(mi(2027, 3), 'svg', 9000)])
    expect(healthRead(ledger(whole, { y: 2027, m: 3 })).cushion.cash).toMatchObject({ cash: 1100000, estimated: false })
  })
})

describe("the reader's second read: an emptied or closed account cannot hold the cushion up (C1 to C4, B1)", () => {
  // Income 5,000, food 3,000 a month, checking 2,000 every month; savings as each case says. Today 10 March 2027.
  const base = (svg, from = mi(2025, 3), to = mi(2027, 3)) => range(from, to).flatMap((i) =>
    [income(i, 5000), exp(i, 'x', 'Food', 3000), bal(i, 'chk', 2000), ...svg(i)])
  const read = (rows, today = { y: 2027, m: 3 }, templates = TEMPLATES) => healthRead(ledger(rows, today, [], templates))
  it('C1, savings emptied and $0 entered this month: $2,000, 0.7 months, act, nothing carried', () => {
    const H = read(base((i) => [bal(i, 'svg', i < mi(2027, 3) ? 10000 : 0)]))
    expect(H.cushion.cash).toMatchObject({ cash: 200000, estimated: false, carried: [], missing: [] })
    expect([H.cushion.months, H.cushion.verdict]).toEqual([0.7, 'act'])
  })
  it('C2, template switched off: unchanged, $2,000, 0.7, and not named as missing', () => {
    const off = [TEMPLATES[0], { ...TEMPLATES[1], active: false }]
    const H = read(base((i) => (i <= mi(2026, 12) ? [bal(i, 'svg', 10000)] : [])), undefined, off)
    expect(H.cushion.cash).toMatchObject({ cash: 200000, carried: [], missing: [] })
    expect(H.cushion.months).toBe(0.7)
  })
  it('C3, rows stop in December 2026: carried and stated for two months, then left out and named missing', () => {
    const rows = base((i) => (i <= mi(2026, 12) ? [bal(i, 'svg', 10000)] : []))
    const feb = read(rows.filter((r) => mi(r.year, r.month) <= mi(2027, 2)), { y: 2027, m: 2 })
    expect(feb.cushion.cash).toMatchObject({ cash: 1200000, estimated: true,
      carried: [{ key: 'svg', name: 'Savings', v: 1000000, from: { y: 2026, m: 12 }, savings: true }], missing: [] })
    const mar = read(rows)
    expect(mar.cushion.cash).toMatchObject({ cash: 200000, estimated: false, carried: [], missing: [{ key: 'svg', name: 'Savings', last: { y: 2026, m: 12 } }] })
    expect([mar.cushion.months, mar.cushion.verdict]).toEqual([0.7, 'act'])
  })
  it('C4, savings last entered 14 months ago: left out, and the cash chart drops it after two months', () => {
    const H = read(base((i) => (i <= mi(2026, 1) ? [bal(i, 'svg', 10000)] : [])))
    expect(H.cushion.cash).toMatchObject({ cash: 200000, missing: [{ key: 'svg', last: { y: 2026, m: 1 } }] })
    expect(H.cushion.verdict).toBe('act')
    const at = (y, m) => H.cushion.history.find((p) => p.y === y && p.m === m)
    expect([at(2026, 3).estimated, at(2026, 4).estimated]).toEqual([true, false])
    expect(H.cushion.history.slice(-3).map((p) => p.value)).toEqual([0.7, 0.7, 0.7])
  })
  it('B1, the half-entered month: still 4 months, with the carried part stated', () => {
    const H = read(base((i) => (i < mi(2027, 3) ? [bal(i, 'svg', 10000)] : [])))
    expect(H.cushion.cash).toMatchObject({ cash: 1200000, estimated: true, carried: [{ name: 'Savings', v: 1000000, from: { y: 2027, m: 2 } }] })
    expect(H.cushion.months).toBe(4)
  })
  it('a balance typed as $0 counts as $0, neither carried nor missing however old; a $0 still marked estimated is not a reading', () => {
    const H = read(base((i) => (i <= mi(2027, 1) ? [bal(i, 'svg', i === mi(2027, 1) ? 0 : 10000)] : [])))
    expect(H.cushion.cash).toMatchObject({ cash: 200000, estimated: false, carried: [], missing: [] })
    const old = read(base((i) => (i <= mi(2026, 6) ? [bal(i, 'svg', i === mi(2026, 6) ? 0 : 10000)] : [])))
    expect(old.cushion.cash).toMatchObject({ cash: 200000, estimated: false, carried: [], missing: [] })
    expect(old.cushion.ifEntered).toBeNull()
    const est = read(base((i) => (i === mi(2027, 3) ? [bal(i, 'svg', 0, { estimated: true })] : [])))
    expect(est.cushion.cash).toMatchObject({ cash: 200000, carried: [], missing: [] })
  })
})

describe("the reader's second read: the fixed-bill card names what it left out (Q1, Q2)", () => {
  it('Q1, quarterly insurance repriced once: 49% on track, the insurance named, and what counting it would make', () => {
    const rows = range(mi(2025, 3), mi(2027, 2)).flatMap((i) => [income(i, 10000), exp(i, 'rent', 'Housing', 4900),
      exp(i, 'v', 'Food', 1000 + (i % 2) * 300, { name: 'Food' }),
      ...(i % 3 === 0 ? [exp(i, 'ins', 'Insurance', i >= mi(2026, 10) ? 1650 : 1500, { name: 'Insurance' })] : [])])
    const H = healthRead(ledger(rows, { y: 2027, m: 3 }))
    expect([H.fixed.share, H.fixed.verdict]).toEqual([49, 'ok'])
    // the food, 1,000 and 1,300 by turns, changes every time: in the left-out total, not named or weighed
    expect(H.fixed.leftOut.moving).toBe(167500)
    expect(H.fixed.leftOut.bills.map((b) => [b.name, b.perMonth])).toEqual([['Insurance', 52500]])
    expect(H.fixed.ifCounted).toEqual({ each: [{ name: 'Insurance', share: 54, verdict: 'watch' }], all: null })
  })
  it('Q2, a half-yearly premium 3,000 then 3,300: 50% on track; counted, 55% watch', () => {
    const rows = range(mi(2025, 3), mi(2027, 2)).flatMap((i) => [income(i, 10000), exp(i, 'rent', 'Housing', 4950),
      ...(i % 6 === 0 ? [exp(i, 'ins', 'Insurance', i >= mi(2026, 9) ? 3300 : 3000, { name: 'Insurance' })] : [])])
    const H = healthRead(ledger(rows, { y: 2027, m: 3 }))
    expect([H.fixed.share, H.fixed.verdict]).toEqual([50, 'ok'])
    expect(H.fixed.leftOut.bills).toEqual([{ key: 'ins', name: 'Insurance', perMonth: 52500 }])
    expect(H.fixed.ifCounted).toEqual({ each: [{ name: 'Insurance', share: 55, verdict: 'watch' }], all: null })
  })
  // March to August 2026 at a, September and October at b, November to February at c
  const thrice = (i, a, b, c) => (i < mi(2026, 9) ? a : i < mi(2026, 11) ? b : c)
  it('names at most three, largest first, though more were left out', () => {
    // rent 4,000 of 10,000 (40%); four bills each repriced twice (six months, two, four: the middle price
    // too short to be steady, so they move), each alone enough to cross 50%
    const rows = range(mi(2026, 3), mi(2027, 2)).flatMap((i) => [income(i, 10000), exp(i, 'rent', 'Housing', 4000),
      ...[['a', 1400], ['b', 1300], ['c', 1200], ['d', 1100]].map(([k, v]) => exp(i, k, 'Bills', v + thrice(i, 0, 50, 100), { name: k.toUpperCase() }))])
    const H = healthRead(ledger(rows, { y: 2027, m: 3 }))
    expect(H.fixed.leftOut.bills.map((b) => b.name)).toEqual(['A', 'B', 'C', 'D'])
    expect(H.fixed.ifCounted.each.map((x) => x.name)).toEqual(['A', 'B', 'C'])
    // all four together: 4,000 + 5,000 + 4 × 41.67 of 10,000
    expect(H.fixed.ifCounted.all).toEqual({ share: 92, verdict: 'act' })
  })
  it('two repriced bills each in the band alone but over it together: "all of them" only', () => {
    // rent 4,500 of 10,000 (45%); two bills of about $300 each: 48% alone, 51% together
    const rows = range(mi(2026, 3), mi(2027, 2)).flatMap((i) => [income(i, 10000), exp(i, 'rent', 'Housing', 4500),
      exp(i, 'v', 'Food', thrice(i, 280, 300, 320)), exp(i, 'w', 'Fun', thrice(i, 270, 290, 310))])
    const H = healthRead(ledger(rows, { y: 2027, m: 3 }))
    expect([H.fixed.share, H.fixed.verdict]).toEqual([45, 'ok'])
    expect(H.fixed.ifCounted).toEqual({ each: [], all: { share: 51, verdict: 'watch' } })
  })
  it('two repriced left-out bills that together stay in the band: no "all of them"', () => {
    const rows = range(mi(2026, 3), mi(2027, 2)).flatMap((i) => [income(i, 10000), exp(i, 'rent', 'Housing', 2000),
      exp(i, 'v', 'Food', thrice(i, 100, 115, 130)), exp(i, 'w', 'Fun', thrice(i, 200, 220, 240))])
    expect(healthRead(ledger(rows, { y: 2027, m: 3 })).fixed.leftOut.bills.map((b) => b.name)).toEqual(['w', 'v'])
    expect(healthRead(ledger(rows, { y: 2027, m: 3 })).fixed.ifCounted).toEqual({ each: [], all: null })
  })
  it('nothing is said when counting would leave the verdict where it is', () => {
    const rows = range(mi(2026, 3), mi(2027, 2)).flatMap((i) => [income(i, 10000), exp(i, 'rent', 'Housing', 2000),
      exp(i, 'v', 'Food', 100 + (i % 2) * 30)])
    expect(healthRead(ledger(rows, { y: 2027, m: 3 })).fixed.ifCounted).toEqual({ each: [], all: null })
  })
  it('with no income there is no share, and nothing to count', () => {
    const rows = range(mi(2026, 3), mi(2027, 2)).flatMap((i) => [exp(i, 'v', 'Food', 100 + (i % 2) * 30)])
    expect(healthRead(ledger(rows, { y: 2027, m: 3 })).fixed.ifCounted).toEqual({ each: [], all: null })
  })
})

describe("the reader's second read: the rentals headline is the figure its own bars give (V, N1)", () => {
  it('V, Elm owned 4 months at +$500 and Pine all year at -$100: +$67 a month, each rental at its own months', () => {
    const rows = range(mi(2026, 3), mi(2027, 2)).flatMap((i) => [income(i, 5000), exp(i, 'x', 'Food', 1000),
      income(i, 900, 'pr', 'Pine'), exp(i, 'pc', 'Pine', 1000),
      ...(i >= mi(2026, 11) ? [income(i, 1500, 'er', 'Elm'), exp(i, 'ec', 'Elm', 1000)] : [])])
    const H = healthRead(ledger(rows, { y: 2027, m: 3 }, ['Elm', 'Pine']))
    expect(Math.round(H.rentals.perMonth / 100)).toBe(67)
    expect(H.rentals.months).toBe(12)
    expect(H.rentals.each.map((r) => [r.name, r.shown, r.months])).toEqual([['Elm', 500, 4], ['Pine', -100, 12]])
    const bars = H.rentals.history.map((p) => p.value)
    expect(bars.reduce((s, v) => s + v, 0) / bars.length).toBe(H.rentals.perMonth)
    expect(H.rentals.verdict).toBe('watch')
  })
  it('N1, one rental owned four months: +$400 over 4 months; months with no rental have no bar', () => {
    const rows = range(mi(2025, 3), mi(2027, 2)).flatMap((i) => [income(i, 5000), exp(i, 'x', 'Food', 1000),
      ...(i >= mi(2026, 11) ? [income(i, 1000, 'er', 'Elm'), exp(i, 'ec', 'Elm', 600)] : [])])
    const H = healthRead(ledger(rows, { y: 2027, m: 3 }, ['Elm']))
    expect([H.rentals.perMonth, H.rentals.months]).toEqual([40000, 4])
    expect(H.rentals.history.map((p) => p.value)).toEqual([null, null, null, null, null, null, null, null, 40000, 40000, 40000, 40000])
  })
  it('no rental on record: no headline', () => {
    const rows = range(mi(2026, 3), mi(2027, 2)).flatMap((i) => [income(i, 5000)])
    const H = healthRead(ledger(rows, { y: 2027, m: 3 }, ['Elm']))
    expect([H.rentals.perMonth, H.rentals.months]).toEqual([null, 0])
  })
})

describe('a chart ends on its headline when the latest month is empty', () => {
  // January 2025 to February 2027, January 2027 missing; food 4,500 in January 2026, otherwise 3,000; income 5,000.
  const rows = range(mi(2025, 1), mi(2027, 2)).filter((i) => i !== mi(2027, 1)).flatMap((i) =>
    [income(i, 5000), exp(i, 'x', 'Food', i === mi(2026, 1) ? 4500 : 3000), bal(i, 'chk', 3000)])
  const L = ledger(rows, { y: 2027, m: 2 })
  it("the kept chart's last point is the headline, 40¢, at January 2027", () => {
    const H = healthRead(L)
    expect(H.kept.cents).toBe(40)
    expect(H.kept.history[H.kept.history.length - 1]).toMatchObject({ y: 2027, m: 1, value: 40 })
    expect(H.fixed.history[H.fixed.history.length - 1]).toMatchObject({ y: 2027, m: 1, value: H.fixed.share })
  })
  it("Flow's average line ends on the pace printed, $2,000, with no bar for the empty month", () => {
    const k = keptByMonth(L)
    expect(keptPace(L)).toBe(200000)
    expect(k[k.length - 1]).toMatchObject({ y: 2027, m: 1, kept: null, avg: 200000, avgN: 11 })
    expect(k.filter((p) => p.kept != null)).toHaveLength(11)
  })
  it('with the last month on record nothing is added', () => {
    const full = ledger(rows.concat([income(mi(2027, 1), 5000), exp(mi(2027, 1), 'x', 'Food', 3000)]), { y: 2027, m: 2 })
    expect(keptByMonth(full)).toHaveLength(12)
    expect(healthRead(full).kept.history.at(-1)).toMatchObject({ y: 2027, m: 1 })
  })
})

describe('money is written the way the app writes it', () => {
  it('a group that came to less than nothing the year before reads -$157, never $-157', () => {
    const rows = range(mi(2025, 2), mi(2027, 1)).flatMap((i) => [income(i, 5000), exp(i, 'x', 'Food', 1000),
      i < mi(2026, 2) ? exp(i, 'r', 'Shopping', 157, { isCredit: true }) : exp(i, 's', 'Shopping', 100)])
    const H = healthRead(ledger(rows, { y: 2027, m: 2 }))
    const f = H.findings.find((x) => x.key === 'lever:Shopping')
    expect(f.text).toBe('$100 a month over the last 12 months against -$157 in the 12 before: $3,084 a year more.')
    expect(f.title).toBe('Shopping is up $257 a month')
    for (const x of H.findings) expect(`${x.title} ${x.text}`).not.toMatch(/\$-/)
  })
  it("a lever's month is the difference of the two figures printed beside it", () => {
    // 100.40 against 49.60: printed $100 against $50, so up $50, though the cents differ by 50.80
    const rows = range(mi(2025, 2), mi(2027, 1)).flatMap((i) => [income(i, 5000), exp(i, 's', 'Shopping', i < mi(2026, 2) ? 49.6 : 100.4)])
    const f = healthRead(ledger(rows, { y: 2027, m: 2 })).findings.find((x) => x.key === 'lever:Shopping')
    expect(f).toMatchObject({ perMonth: 50, perYear: 600, title: 'Shopping is up $50 a month' })
    expect(f.text).toBe('$100 a month over the last 12 months against $50 in the 12 before: $600 a year more.')
  })
})

describe('a cushion of exactly three months, with nothing kept, is already there (reader M556)', () => {
  const rows = range(mi(2025, 3), mi(2027, 1)).flatMap((i) => [income(i, 1000), exp(i, 'x', 'Food', 1000), bal(i, 'chk', 3000)])
  it('three months: 0 to go, not "nothing is being kept"', () => {
    const r = cushionReach(ledger(rows, { y: 2027, m: 2 }))
    expect(r.pace).toBe(0)
    expect(r.three).toMatchObject({ target: 300000, gap: 0, monthsToGo: 0, at: null })
    expect(r.six).toMatchObject({ gap: 300000, monthsToGo: null })
  })
})

describe('the typical month says how spending stands against income', () => {
  it('spendTotal is the spending over the window, in cents', () => {
    const rows = range(mi(2026, 2), mi(2027, 1)).flatMap((i) => [income(i, 5000), exp(i, 'x', 'Food', 3000), transfer(i, -400)])
    const tm = typicalMonth(ledger(rows, { y: 2027, m: 2 }))
    expect(tm.spendTotal).toBe(3600000)
    expect(tm.incomeTotal).toBe(6000000)
    expect(tm.parts.find((p) => p.kind === 'savings').total).toBe(-480000)
  })
})

describe('the edges the mutants found', () => {
  it("two savings accounts, one not yet entered: the cushion carries it and is marked; missions read Projections' figure, this month's rows", () => {
    const T2 = [...TEMPLATES, { key: 'svg2', name: 'Savings Two', type: 'Balance', category: 'Balance', accountKind: 'savings' }]
    const rows = range(mi(2026, 3), mi(2027, 3)).flatMap((i) => [income(i, 5000), exp(i, 'x', 'Food', 3000), bal(i, 'svg', 10000),
      ...(i < mi(2027, 3) ? [bal(i, 'chk', 2000), bal(i, 'svg2', 4000, { name: 'Savings Two' })] : [])])
    const L = ledger(rows, { y: 2027, m: 3 }, [], T2)
    expect(missionsRead(L, []).savings).toMatchObject({ y: 2027, m: 3, current: true, savings: 1000000, estimated: false })
    expect(healthRead(L).cushion.cash).toMatchObject({ cash: 1600000, estimated: true })
  })
  it('a bill that came due exactly twice at two amounts is left out as moving', () => {
    const rows = [mi(2026, 11), mi(2026, 12)].flatMap((i) => [income(i, 1000), exp(i, 'gas', 'Bill', i === mi(2026, 11) ? 40 : 60)])
    expect(fixedBills(lastWindow(ledger(rows, { y: 2027, m: 1 })))).toMatchObject({ total: 0, moving: 10000 })
  })
  it("the rentals' total is rounded from their own sum: $1.49 a month prints $1", () => {
    const rows = range(mi(2026, 1), mi(2026, 12)).flatMap((i) => [income(i, 1000), income(i, 1.49, 'er', 'Elm')])
    const H = healthRead(ledger(rows, { y: 2027, m: 1 }, ['Elm']))
    expect(H.rentals.each[0].shown).toBe(1)
  })
  it('what the bills rule left out reads through healthRead, a month; with no months, nothing', () => {
    const rows = range(mi(2026, 1), mi(2026, 12)).flatMap((i) => [income(i, 1000), exp(i, 'stream', 'Fun', 15, { onCard: true }),
      exp(i, 'gas', 'Bill', i < mi(2026, 7) ? 40 : i < mi(2026, 9) ? 70 : 55)]) // 40 six times, 70 twice, 55 four times: $50 a month
    expect(healthRead(ledger(rows, { y: 2027, m: 1 })).fixed.leftOut).toEqual({ card: 1500, moving: 5000, bills: [{ key: 'gas', name: 'gas', perMonth: 5000 }] })
    expect(healthRead(ledger([income(mi(2027, 1), 10)], { y: 2027, m: 1 })).fixed.leftOut).toEqual({ card: 0, moving: 0, bills: [] })
  })
  it('a rental on record one month says "the last month"', () => {
    const rows = range(mi(2026, 1), mi(2026, 12)).flatMap((i) => [income(i, 5000),
      ...(i === mi(2026, 12) ? [exp(i, 'ec', 'Elm', 900)] : [])])
    const f = healthRead(ledger(rows, { y: 2027, m: 1 }, ['Elm'])).findings.find((x) => x.key === 'rental:Elm')
    expect(f.text).toBe('Over the last month its bills came to $900 a month more than its rent, $10,800 a year. No rent came in.')
  })
  it("the point added for an empty last month is that month's", () => {
    const rows = range(mi(2026, 1), mi(2026, 11)).flatMap((i) => [income(i, 5000), exp(i, 'x', 'Food', 3000)])
    const L = ledger(rows, { y: 2027, m: 1 })
    expect(keptByMonth(L).at(-1)).toMatchObject({ y: 2026, m: 12, idx: L.now - 1, kept: null })
  })
})

describe("the reader's third read: a balance's age runs from the last one typed (VERDICT3 1, 2, 4)", () => {
  // Income 5,000, food 3,000 a month, checking 2,000 typed every month; savings as each case says. Today 10 March 2027.
  const base = (svg, chk = (i) => [bal(i, 'chk', 2000)], from = mi(2025, 3), to = mi(2027, 3)) => range(from, to).flatMap((i) =>
    [income(i, 5000), exp(i, 'x', 'Food', 3000), ...chk(i), ...svg(i)])
  const est = { estimated: true }
  const L = (rows, today = { y: 2027, m: 3 }, templates = TEMPLATES) => ledger(rows, today, [], templates)
  it('ssr6: savings typed once in January 2026, then a row stamped estimated every month: left out, $2,000, act, with what would count it', () => {
    const led = L(base((i) => [bal(i, 'svg', 10000, i > mi(2026, 1) ? est : {})]))
    const H = healthRead(led)
    expect(H.cushion.cash).toMatchObject({ cash: 200000, estimated: false, carried: [],
      missing: [{ key: 'svg', name: 'Savings', last: { y: 2026, m: 1 }, v: 1000000, savings: true }] })
    expect([H.cushion.months, H.cushion.verdict]).toEqual([0.7, 'act'])
    expect(H.cushion.ifEntered).toEqual({ add: 1000000, cash: 1200000, months: 4 })
    expect(missionSavings(led)).toMatchObject({ y: 2027, m: 3, current: true, savings: 1000000, estimated: true,
      typed: { y: 2026, m: 1 }, typedSum: 1000000, leftOut: ['Savings'] })
  })
  it('an estimated row is no reading: its own figure is not used; the last typed one is carried', () => {
    const H = healthRead(L(base((i) => [bal(i, 'svg', i <= mi(2027, 1) ? 10000 : 11000, i > mi(2027, 1) ? est : {})])))
    expect(H.cushion.cash).toMatchObject({ cash: 1200000, estimated: true, missing: [],
      carried: [{ key: 'svg', v: 1000000, from: { y: 2027, m: 1 }, savings: true }] })
    expect(H.cushion.months).toBe(4)
  })
  it('the cut-off is exact on estimated rows: typed in January, carried in March; typed in December, left out', () => {
    const at = (last) => healthRead(L(base((i) => [bal(i, 'svg', 10000, i > last ? est : {})]))).cushion
    expect(at(mi(2027, 1)).cash).toMatchObject({ cash: 1200000, missing: [] })
    expect(at(mi(2026, 12)).cash).toMatchObject({ cash: 200000, carried: [], missing: [{ last: { y: 2026, m: 12 } }] })
  })
  it('the usual household, every account typed to February and March still estimated: the full figure, marked, with the carried part stated', () => {
    const H = healthRead(L(base((i) => [bal(i, 'svg', 10000, i === mi(2027, 3) ? est : {})], (i) => [bal(i, 'chk', 2000, i === mi(2027, 3) ? est : {})])))
    expect(H.cushion.cash).toMatchObject({ cash: 1200000, estimated: true, missing: [],
      carried: [{ key: 'chk', v: 200000, from: { y: 2027, m: 2 }, savings: false }, { key: 'svg', v: 1000000, from: { y: 2027, m: 2 }, savings: true }] })
    expect([H.cushion.months, H.cushion.ifEntered, H.cushion.gaps]).toEqual([4, null, []])
  })
  it('every account left out: no cash figure and no verdict (not $0, act), with what entering them would make', () => {
    const H = healthRead(L(base((i) => [bal(i, 'svg', 10000, i > mi(2026, 1) ? est : {})], () => [])))
    expect(H.cushion.cash).toMatchObject({ y: 2027, m: 3, cash: null, estimated: false, missing: [{ key: 'svg' }] })
    expect([H.cushion.months, H.cushion.verdict]).toEqual([null, null])
    expect(H.cushion.ifEntered).toEqual({ add: 1000000, cash: 1000000, months: 3.3 })
  })
  it('an account with rows but nothing ever typed is left out with no month; a switched-off one is neither counted nor named', () => {
    const never = healthRead(L(base((i) => [bal(i, 'svg', 10000, est)]))).cushion
    expect(never.cash).toMatchObject({ cash: 200000, missing: [{ key: 'svg', last: null, v: 1000000 }] })
    const off = [TEMPLATES[0], { ...TEMPLATES[1], active: false }]
    const H = healthRead(L(base((i) => [bal(i, 'svg', 10000, i > mi(2026, 1) ? est : {})]), undefined, off))
    expect(H.cushion.cash).toMatchObject({ cash: 200000, carried: [], missing: [] })
    // a month whose only row is a switched-off account's estimate holds no reading at all
    const only = L(base((i) => [bal(i, 'svg', 10000, i > mi(2026, 1) ? est : {})], () => []), undefined, off)
    expect(only.months.find((r) => r.idx === mi(2027, 3)).cash).toBeNull()
    expect(only.months.find((r) => r.idx === mi(2026, 1)).cash).toBe(1000000)
  })
  for (const [label, svg] of [
    ['no rows', (i) => (i >= mi(2026, 6) && i <= mi(2026, 9) ? [] : [bal(i, 'svg', 10000)])],
    ['rows stamped estimated', (i) => [bal(i, 'svg', 10000, i >= mi(2026, 6) && i <= mi(2026, 9) ? est : {})]],
  ]) {
    it(`M, savings not typed June to September 2026 (${label}), typed again after: no dip; those months carried, marked and named`, () => {
      const led = L(base(svg))
      const y26 = cashSeries(led).filter((p) => p.y === 2026)
      expect(y26.map((p) => p.cash)).toEqual(Array(12).fill(1200000))
      expect(y26.map((p) => p.estimated)).toEqual([false, false, false, false, false, true, true, true, true, false, false, false])
      expect(healthRead(led).cushion.gaps).toEqual([{ key: 'svg', name: 'Savings', from: { y: 2026, m: 5 },
        first: { y: 2026, m: 6, idx: mi(2026, 6) }, last: { y: 2026, m: 9, idx: mi(2026, 9) } }])
    })
  }
  it('a gap of two months is an ordinary carry and is not listed; three is', () => {
    const gap = (to) => longCarries(L(base((i) => (i >= mi(2026, 6) && i <= to ? [] : [bal(i, 'svg', 10000)]))))
    expect(gap(mi(2026, 7))).toEqual([])
    expect(gap(mi(2026, 8)).map((g) => g.last.m)).toEqual([8])
  })
  it('missions say when the figure was typed: an older typed month, an estimate that moved, none typed', () => {
    const older = missionSavings(L(base((i) => (i <= mi(2027, 1) ? [bal(i, 'svg', 10000)] : []))))
    expect(older).toMatchObject({ y: 2027, m: 1, current: false, estimated: false, savings: 1000000, leftOut: [] })
    const moved = missionSavings(L(base((i) => [bal(i, 'svg', i === mi(2027, 3) ? 10400 : 10000, i === mi(2027, 3) ? est : {})])))
    expect(moved).toMatchObject({ current: true, estimated: true, savings: 1040000, typed: { y: 2027, m: 2 }, typedSum: 1000000 })
    const none = missionSavings(L(base((i) => [bal(i, 'svg', 10000, est)])))
    expect(none).toMatchObject({ estimated: true, typed: null, typedSum: 0, leftOut: ['Savings'] })
    // Projections looks back 24 months and no further
    expect(missionSavings(L(base((i) => (i === mi(2025, 3) ? [bal(i, 'svg', 10000)] : [])), { y: 2027, m: 3 }))).toMatchObject({ y: 2025, m: 3 })
    expect(missionSavings(L(base((i) => (i === mi(2025, 2) ? [bal(i, 'svg', 10000)] : []), undefined, mi(2025, 2))))).toBeNull()
  })
})

describe("the reader's third read: only a repriced left-out bill is named or weighed (VERDICT3 3)", () => {
  // rent 4,000 of 10,000; one bill with the amounts given, monthly over the window
  const read = (amounts) => healthRead(ledger(range(mi(2026, 3), mi(2027, 2)).flatMap((i, k) =>
    [income(i, 10000), exp(i, 'rent', 'Housing', 4000), exp(i, 'b', 'Bills', amounts[k], { name: 'Boiler' })]), { y: 2027, m: 3 })).fixed
  it(`up to ${REPRICED_MAX_RUNS} runs at one amount is repriced and named; ${REPRICED_MAX_RUNS + 1} is not`, () => {
    const three = [1000, 1000, 1000, 1000, 1200, 1200, 1200, 1200, 1300, 1300, 1300, 1300] // three runs of four: steady, counted
    expect(read(three).bills.map((b) => b.name)).toContain('Boiler')
    const threeRuns = [1000, 1000, 1200, 1200, 1300, 1300, 1300, 1300, 1300, 1300, 1300, 1300]
    expect(read(threeRuns).leftOut.bills.map((b) => b.name)).toEqual(['Boiler'])
    expect(read(threeRuns).ifCounted.each.map((x) => x.name)).toEqual(['Boiler'])
    const fourRuns = [1000, 1000, 1200, 1200, 1000, 1300, 1300, 1300, 1300, 1300, 1300, 1300]
    expect(read(fourRuns).leftOut).toMatchObject({ bills: [] })
    expect(read(fourRuns).leftOut.moving).toBeGreaterThan(0)
    expect(read(fourRuns).ifCounted).toEqual({ each: [], all: null })
  })
})

describe('covered and already there are judged on the figures printed beside them (lead, 06:03)', () => {
  it('savings of $8,999.60 print $9,000: a $9,000 mission reads covered, with nothing more needed', () => {
    const rows = range(mi(2026, 3), mi(2027, 3)).flatMap((i) => [income(i, 5000), exp(i, 'x', 'Food', 3000), bal(i, 'svg', 8999.6)])
    const m = missionsRead(ledger(rows, { y: 2027, m: 3 }), [{ id: 'r', description: 'Roof', targetAmount: 9000, targetDate: { year: 2027, month: 9 }, status: 'active' }])
    expect(m.rows[0]).toMatchObject({ reached: true, need: 0 })
    const under = missionsRead(ledger(rows, { y: 2027, m: 3 }), [{ id: 'r', description: 'Roof', targetAmount: 9001, targetDate: { year: 2027, month: 9 }, status: 'active' }])
    expect(under.rows[0]).toMatchObject({ reached: false })
    expect(under.rows[0].need).toBeCloseTo(140 / 6, 6)
  })
  it('cash of $5,999.90 prints $6,000, as does three months of $2,000.10: already there', () => {
    const rows = range(mi(2026, 2), mi(2027, 3)).flatMap((i) => [income(i, 3000), exp(i, 'x', 'Food', 2000.1), bal(i, 'chk', 5999.9)])
    const r = cushionReach(ledger(rows, { y: 2027, m: 3 }))
    expect([Math.round(r.three.target), r.cash.cash]).toEqual([600030, 599990])
    expect(r.three.monthsToGo).toBe(0)
    expect(r.six.monthsToGo).toBeGreaterThan(0)
  })
})

describe("the reader's fourth read: typed zeros, nothing counted, drop-outs, the same money (VERDICT4 1 to 4)", () => {
  // Income 5,000, food 3,000 a month; balances as each case says. Today 10 March 2027.
  const base = (bals, from = mi(2025, 3), to = mi(2027, 3)) => range(from, to).flatMap((i) => [income(i, 5000), exp(i, 'x', 'Food', 3000), ...bals(i)])
  const est = { estimated: true }
  const L = (rows, today = { y: 2027, m: 3 }) => ledger(rows, today, [])
  it('Z: savings typed $0 in November 2026, the app\'s $0 since: the cushion neither carries nor misses it; missions name the zero and the month Projections reads', () => {
    const led = L(base((i) => [bal(i, 'chk', 2000), bal(i, 'svg', i <= mi(2026, 10) ? 10000 : 0, i > mi(2026, 11) ? est : {})]))
    const H = healthRead(led)
    expect(H.cushion.cash).toMatchObject({ cash: 200000, estimated: false, savings: 0, carried: [], missing: [] })
    expect([H.cushion.months, H.cushion.verdict, H.cushion.ifEntered, H.cushion.dropped]).toEqual([0.7, 'act', null, []])
    expect(missionSavings(led)).toMatchObject({ y: 2026, m: 10, savings: 1000000, typed: { y: 2026, m: 11 }, zeroed: { y: 2026, m: 11 }, typedSum: 0, leftOut: [] })
    expect(H.cushion.sameMoney).toEqual({ missions: 1000000, at: { y: 2026, m: 10 }, cushion: 0, same: false })
  })
  it('Z2: a $0 typed the month after an estimated chain: zeroed is that month, after the month Projections reads', () => {
    const led = L(base((i) => [bal(i, 'chk', 2000), bal(i, 'svg', i < mi(2027, 2) ? 10000 : 0, i > mi(2026, 10) && i !== mi(2027, 2) ? est : {})], mi(2025, 6)))
    expect(missionSavings(led)).toMatchObject({ y: 2027, m: 1, zeroed: { y: 2027, m: 2 }, typed: { y: 2027, m: 2 } })
  })
  it('a $0 typed before the month Projections reads is not zeroed', () => {
    // typed $0 in January, then typed $500 in February and March
    const led = L(base((i) => [bal(i, 'chk', 2000), bal(i, 'svg', i < mi(2027, 1) ? 10000 : i === mi(2027, 1) ? 0 : 500)]))
    expect(missionSavings(led)).toMatchObject({ y: 2027, m: 3, savings: 50000, zeroed: null })
  })
  it('N: nothing ever typed: no cash figure, no months, no verdict, no chart points; what entering would make', () => {
    const H = healthRead(L(base((i) => [bal(i, 'chk', 4000, est), bal(i, 'svg', 1500, est)])))
    expect(H.cushion.cash).toMatchObject({ y: 2027, m: 3, cash: null, missing: [{ key: 'chk', last: null }, { key: 'svg', last: null }] })
    expect([H.cushion.months, H.cushion.verdict, H.cushion.history]).toEqual([null, null, []])
    expect(H.cushion.ifEntered).toEqual({ add: 550000, cash: 550000, months: 1.8 })
    expect(H.cushion.sameMoney).toEqual({ missions: 150000, at: { y: 2027, m: 3 }, cushion: 0, same: false })
    // what entering would make is the left-out figures alone: $149.99 over $3,000 a month is 0.0 months, not 0.1
    const edge = healthRead(L(base((i) => [bal(i, 'svg', 149.99, est)])))
    expect(edge.cushion.ifEntered).toEqual({ add: 14999, cash: 14999, months: 0 })
    expect(cushionReach(L(base((i) => [bal(i, 'chk', 4000, est), bal(i, 'svg', 1500, est)]))).three).toMatchObject({ target: null, monthsToGo: null })
  })
  it('N2: every account past the limit: the line stops where they drop out, with no point at $0', () => {
    const led = L(base((i) => [bal(i, 'chk', 2000, i > mi(2026, 10) ? est : {}), bal(i, 'svg', 10000, i > mi(2026, 10) ? est : {})]))
    const H = healthRead(led)
    expect(H.cushion.cash).toMatchObject({ cash: null, missing: [{ key: 'chk', last: { y: 2026, m: 10 } }, { key: 'svg', last: { y: 2026, m: 10 } }] })
    expect(cashSeries(led).slice(-1)[0]).toMatchObject({ y: 2026, m: 12, cash: 1200000, estimated: true })
    expect(cashSeries(led).some((p) => p.cash === 0)).toBe(false)
    expect(dropOuts(led).map((d) => [d.key, d.from, d.last])).toEqual([['chk', { y: 2027, m: 1 }, { y: 2026, m: 10 }], ['svg', { y: 2027, m: 1 }, { y: 2026, m: 10 }]])
  })
  it('E: savings typed once in January 2026: every point from April 2026 on is marked as leaving an account out, and the drop-out is dated', () => {
    const led = L(base((i) => [bal(i, 'chk', 2000), bal(i, 'svg', i <= mi(2026, 1) ? 10000 : 10000 + 500 * (i - mi(2026, 1)), i > mi(2026, 1) ? est : {})]))
    const s = cashSeries(led)
    expect(s.filter((p) => p.partial).map((p) => mi(p.y, p.m))).toEqual(range(mi(2026, 4), mi(2027, 3)))
    expect(s.find((p) => p.y === 2026 && p.m === 3)).toMatchObject({ estimated: true, partial: false })
    expect(healthRead(led).cushion.history.filter((p) => p.partial).length).toBe(12)
    expect(dropOuts(led)).toEqual([{ key: 'svg', name: 'Savings', from: { y: 2026, m: 4 }, last: { y: 2026, m: 1 } }])
  })
  it('a month with no balance rows inside a left-out run does not restart it', () => {
    const led = L(base((i) => (i === mi(2026, 8) ? [] : [bal(i, 'chk', 2000), bal(i, 'svg', i <= mi(2026, 1) ? 10000 : 10500, i > mi(2026, 1) ? est : {})])))
    expect(dropOuts(led)).toEqual([{ key: 'svg', name: 'Savings', from: { y: 2026, m: 4 }, last: { y: 2026, m: 1 } }])
  })
  it('a $0 typed in the very month Projections reads is not zeroed', () => {
    const T2 = [...TEMPLATES, { key: 'sv2', name: 'Savings Two', type: 'Balance', category: 'Balance', accountKind: 'savings' }]
    const rows = base((i) => [bal(i, 'chk', 2000), bal(i, 'svg', 5000), row(i, { type: 'Balance', category: 'Balance', amount: i === mi(2027, 3) ? 0 : 3000, key: 'sv2', name: 'Savings Two' })])
    expect(missionSavings(ledger(rows, { y: 2027, m: 3 }, [], T2))).toMatchObject({ y: 2027, m: 3, savings: 500000, zeroed: null })
  })
  it('a drop-out is dated from the start of its latest run, not an earlier one', () => {
    // savings typed in January 2026, left out April to June, typed again in July... then last typed October 2026
    const led = L(base((i) => [bal(i, 'chk', 2000), ...(i === mi(2026, 1) || i === mi(2026, 10) ? [bal(i, 'svg', 10000)] : [bal(i, 'svg', 10000, est)])]))
    expect(dropOuts(led)).toEqual([{ key: 'svg', name: 'Savings', from: { y: 2027, m: 1 }, last: { y: 2026, m: 10 } }])
  })
  it('the same money only when the missions figure and the cushion read the same savings, none left out', () => {
    const same = healthRead(L(base((i) => [bal(i, 'chk', 2000), bal(i, 'svg', 10000)]))).cushion.sameMoney
    expect(same).toEqual({ missions: 1000000, at: { y: 2027, m: 3 }, cushion: 1000000, same: true })
    // estimated above its last typed figure: Projections reads 11,000, the cushion carries 10,000
    const est2 = healthRead(L(base((i) => [bal(i, 'chk', 2000), bal(i, 'svg', i <= mi(2026, 12) ? 10000 : 10000 + 500 * (i - mi(2026, 12)), i > mi(2026, 12) ? est : {})], mi(2025, 6), mi(2027, 2)), { y: 2027, m: 2 })).cushion.sameMoney
    expect(est2).toEqual({ missions: 1100000, at: { y: 2027, m: 2 }, cushion: 1000000, same: false })
    // a left-out checking account does not make the savings differ
    const chk = healthRead(L(base((i) => [bal(i, 'chk', 2000, i > mi(2026, 10) ? est : {}), bal(i, 'svg', 10000)]))).cushion.sameMoney
    expect(chk.same).toBe(true)
    // no savings row at all: nothing to compare
    expect(healthRead(L(base((i) => [bal(i, 'chk', 2000)]))).cushion.sameMoney).toBeNull()
    // a switched-off savings account with only the app's rows: Projections reads it, the cushion has no balance on record
    const off = healthRead(ledger(base((i) => [bal(i, 'svg', 10000, est)]), { y: 2027, m: 3 }, [], [TEMPLATES[0], { ...TEMPLATES[1], active: false }])).cushion
    expect([off.cash, off.sameMoney]).toEqual([null, null])
  })
  it('equal amounts with a savings account left out are not the same money', () => {
    // Savings typed 10,000 to February, the app's 5,000 in March (carried at 10,000); Savings Two never
    // typed, the app's 5,000 (left out). Projections reads 5,000 + 5,000 = 10,000; the cushion counts 10,000.
    const T2 = [...TEMPLATES, { key: 'sv2', name: 'Savings Two', type: 'Balance', category: 'Balance', accountKind: 'savings' }]
    const rows = base((i) => [bal(i, 'chk', 2000), bal(i, 'svg', i < mi(2027, 3) ? 10000 : 5000, i < mi(2027, 3) ? {} : est),
      row(i, { type: 'Balance', category: 'Balance', amount: 5000, key: 'sv2', name: 'Savings Two', estimated: true })])
    const H = healthRead(ledger(rows, { y: 2027, m: 3 }, [], T2))
    expect(H.cushion.cash.missing.map((x) => x.key)).toEqual(['sv2'])
    expect(H.cushion.sameMoney).toEqual({ missions: 1000000, at: { y: 2027, m: 3 }, cushion: 1000000, same: false })
  })
  it('the missions left-out list holds savings accounts only: a left-out checking account is not named (reader mutant)', () => {
    const led = L(base((i) => [bal(i, 'chk', 2000, i > mi(2026, 10) ? est : {}), bal(i, 'svg', 10000)]))
    expect(healthRead(led).cushion.cash.missing.map((x) => x.name)).toEqual(['Checking'])
    expect(missionSavings(led).leftOut).toEqual([])
  })
})
