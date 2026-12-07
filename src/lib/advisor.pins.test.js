// lib/advisor's figures pinned exactly on tiny ledgers worked by hand: every
// edge of every rule, so a figure that moves by a cent or a band says so.
// Made-up rows only.
import { describe, it, expect } from 'vitest'
import {
  buildLedger, totals, lastWindow, healthRead, typicalMonth, levers, missionsRead, cushionReach, yearsRead, seasonsRead,
  cashSeries, latestCash, fixedBills, fixedShare, yearOnYear, rentalsOver, rentalBusiness, roundToTotal, keptCents,
  keptVerdict, cushionVerdict, growthVerdict, fixedVerdict, rentalsVerdict, monthShort, spanName, GROUP_COLORS, OTHER,
} from './advisor'
import { addMonths } from './dates'

const TODAY = { y: 2027, m: 1, day: 10 }
const SAV = [{ key: 'sav', name: 'Larkspur Savings Balance', type: 'Balance', accountKind: 'savings' }]
let seq = 0
// One row k months before January 2027 (k = 0 is January 2027 itself).
const row = (k, type, category, amount, more = {}) => {
  const { y, m } = addMonths(TODAY.y, TODAY.m, -k)
  return { id: `r${seq++}`, templateKey: `${category}:${type}`, name: category, type, category, year: y, month: m, amount, ...more }
}
const inc = (k, a, more) => row(k, 'Income', 'Income', a, more)
const exp = (k, cat, a, more) => row(k, 'Expense', cat, -Math.abs(a), more)
const bal = (k, a, more = {}) => row(k, 'Balance', 'Balance', a, { templateKey: 'chk', name: 'Cedar Checking Balance', ...more })
const led = (rows, rentals = ['Harbor Flat']) => buildLedger({ instances: rows, templates: SAV, rentalGroups: rentals, today: TODAY })
const month = (L, k) => { const { y, m } = addMonths(TODAY.y, TODAY.m, -k); return L.months.find((r) => r.y === y && r.m === m) }
// n complete months of the same income and spending, most recent last.
const steady = (n, income, spend, extra = () => []) => Array.from({ length: n }, (_, i) => n - i)
  .flatMap((k) => [inc(k, income), exp(k, 'Food', spend), ...extra(k)])

describe('a month, edge by edge', () => {
  it('an income of nothing adds nothing; amounts go to the nearest cent', () => {
    const L = led([inc(1, 0), exp(1, 'Bill', 1.15), exp(1, 'Bill', 0.29)])
    expect(month(L, 1).income).toBe(0)
    expect(month(L, 1).spend).toBe(115 + 29)
  })
  it('balances read as typed are not estimates; a month with none has no cash and no estimate', () => {
    const L = led([inc(2, 10), bal(1, 500), bal(1, 300, { templateKey: 'sav', name: 'Larkspur Savings Balance' }), inc(1, 10)])
    expect(month(L, 1)).toMatchObject({ cash: 80000, cashEst: false, savings: 30000, savingsEst: false })
    expect(month(L, 2)).toMatchObject({ cash: null, cashEst: false, savings: null, savingsEst: false })
  })
  it('a balance entered as $0 reads $0; a $0 still marked estimated, or a row with no figure, is no reading', () => {
    expect(month(led([bal(1, 0), inc(1, 5)]), 1)).toMatchObject({ cash: 0, cashEst: false })
    expect(month(led([bal(1, 0, { estimated: true }), inc(1, 5)]), 1).cash).toBeNull()
    expect(month(led([bal(1, null), inc(1, 5)]), 1).cash).toBeNull()
    expect(month(led([bal(1, ''), inc(1, 5)]), 1).cash).toBeNull()
  })
  it('a transfer filed as an expense is moved money, not spending; a row of any other type counts nowhere', () => {
    const f = month(led([row(1, 'Expense', 'Transfer', -200), row(1, 'Note', 'Food', -40), inc(1, 1000)]), 1)
    expect(f.toSavings).toBe(20000)
    expect(f.spend).toBe(0)
    expect([...f.groups.keys()]).toEqual([])
  })
  it('months come out oldest first however the rows arrive', () => {
    const L = led([inc(1, 1), inc(5, 1), inc(3, 1), inc(2, 1)])
    expect(L.months.map((r) => r.idx)).toEqual([...L.months.map((r) => r.idx)].sort((a, b) => a - b))
    expect(L.months.map((r) => r.m)).toEqual([8, 10, 11, 12])
  })
})

describe('totals', () => {
  it('moved to savings sums exactly; a month counts as rent in only when rent came in', () => {
    const rows = [row(1, 'Transfer', 'Transfer', -300), row(2, 'Transfer', 'Transfer', -150),
      row(1, 'Income', 'Harbor Flat', 0.01), exp(1, 'Harbor Flat', 50), exp(2, 'Harbor Flat', 50), inc(1, 1), inc(2, 1)]
    const t = totals(lastWindow(led(rows)))
    expect(t.toSavings).toBe(45000)
    expect(t.rentals.get('Harbor Flat')).toEqual({ rent: 1, cost: 10000, monthsIn: 1, months: 2 })
  })
})

describe('names', () => {
  it('a month short and a span of one month', () => {
    expect(monthShort({ y: 2026, m: 3 })).toBe('Mar 26')
    expect(spanName([{ y: 2026, m: 3, idx: 5 }])).toBe('March 2026')
    expect(spanName([{ y: 2026, m: 3, idx: 5 }, { y: 2026, m: 5, idx: 7 }])).toBe('March to May 2026')
  })
})

describe('roundToTotal', () => {
  it('gives the spare unit to the largest remainder, the first on a tie', () => {
    expect(roundToTotal([0.4, 0.6], 1)).toEqual([0, 1])
    expect(roundToTotal([0.5, 0.5], 1)).toEqual([1, 0])
    expect(roundToTotal([1.6, 1.6], 3)).toEqual([2, 1])
    expect(roundToTotal([0.2, 0.3, 0.5], 1)).toEqual([0, 0, 1])
    expect(roundToTotal([0.6, 0.7, 0.8], 2)).toEqual([0, 1, 1])
  })
  it('takes a unit back from the smallest remainder, then the next', () => {
    expect(roundToTotal([1.2, 1.7], 1)).toEqual([0, 1])
    expect(roundToTotal([1.1, 1.2, 1.3], 1)).toEqual([0, 0, 1])
  })
  it('floors negative parts down', () => {
    expect(roundToTotal([-0.5, 1.5], 1)).toEqual([0, 1])
    expect(roundToTotal([-1.25, 3.25], 2)).toEqual([-1, 3])
  })
})

describe('the yardsticks at their exact edges', () => {
  it('a missing figure has no verdict', () => {
    expect(fixedVerdict(null)).toBeNull()
    expect(cushionVerdict(null)).toBeNull()
    expect(keptVerdict(undefined)).toBeNull()
  })
  it('growth is judged on the gap as shown to one place: 5.06 points shows as 5.1, act', () => {
    expect(growthVerdict(5.06, 0)).toBe('act')
    expect(growthVerdict(5.04, 0)).toBe('watch')
    expect(growthVerdict(0.04, 0)).toBe('ok')
  })
  it('rentals that sum to exactly nothing with one below zero are watch, not act', () => {
    expect(rentalsVerdict([10, -10])).toBe('watch')
    expect(rentalsVerdict([10, -11])).toBe('act')
  })
  it('cents kept of each dollar, exactly', () => {
    expect(keptCents({ income: 10000, kept: 10000 })).toBe(100)
    expect(keptCents({ income: 10000, kept: 1450 })).toBe(15) // 14.5 rounds up
    expect(keptCents({ income: 1, kept: 1 })).toBe(100)
    expect(keptCents({ income: 0, kept: 0 })).toBeNull()
  })
})

describe('bills that do not move', () => {
  const mo = (rows) => lastWindow(led(rows))
  it('two bills of one name on different templates are judged apart; a row with no template goes by its name', () => {
    const rows = [1, 2].flatMap((k) => [inc(k, 2000),
      exp(k, 'Bill', 100, { templateKey: 'water-a', name: 'Water' }), exp(k, 'Bill', 50, { templateKey: 'water-b', name: 'Water' }),
      exp(k, 'Bill', 30, { templateKey: undefined, name: 'Trash' }), exp(k, 'Bill', 12, { templateKey: undefined, name: 'Paper' })])
    const fb = fixedBills(mo(rows))
    expect(fb.bills.map((b) => [b.key, b.total])).toEqual([['water-a', 20000], ['water-b', 10000], ['name:Trash', 6000], ['name:Paper', 2400]])
    // largest first whatever order they came in
    const mixed = [1, 2].flatMap((k) => [inc(k, 2000), exp(k, 'Bill', 30, { templateKey: 't' }), exp(k, 'Bill', 100, { templateKey: 'a' }),
      exp(k, 'Bill', 12, { templateKey: 'p' }), exp(k, 'Bill', 50, { templateKey: 'b' })])
    expect(fixedBills(mo(mixed)).bills.map((b) => b.key)).toEqual(['a', 'b', 't', 'p'])
  })
  it('the share of income, exactly', () => {
    const rows = [1, 2].flatMap((k) => [inc(k, 2000), exp(k, 'Home', 1000, { templateKey: 'mortgage' })])
    expect(fixedShare(mo(rows))).toBe(50)
    const tiny = [inc(1, 0.01), exp(1, 'Bill', 0.01, { templateKey: 'b' }), exp(2, 'Bill', 0.01, { templateKey: 'b' })]
    expect(fixedShare(mo(tiny))).toBe(200)
  })
})

describe('spending against the year before', () => {
  // October to December 2026 against October to December 2025, and January 2026 with nothing spent a year before.
  const rows = [
    ...[[3, 100, 110], [2, 200, 220], [1, 300, 330]].flatMap(([k, then, now]) => [inc(k + 12, 1000), exp(k + 12, 'Food', then), inc(k, 1000), exp(k, 'Food', now)]),
    inc(24, 1000), inc(12, 1000), exp(12, 'Food', 50),
  ]
  it('totals over the months on record in both years, exactly; three pairs is enough', () => {
    const g = yearOnYear(led(rows))
    expect(g.pairs).toBe(4)
    expect(g.enough).toBe(true)
    expect(g.spendNow).toBe(71000)
    expect(g.spendThen).toBe(60000)
    expect(g.spendPct).toBe(18.3)
    expect(g.incomePct).toBe(0)
    expect(g.months.map((x) => x.pct)).toEqual([null, 10, 10, 10])
  })
  it('exactly three pairs is enough', () => {
    expect(yearOnYear(led(rows.filter((r) => !(r.year === 2026 && r.month === 1) && !(r.year === 2025 && r.month === 1)))).enough).toBe(true)
  })
})

describe('rentals', () => {
  const rows = [1, 2, 3].flatMap((k) => [inc(k, 100), row(k, 'Income', 'Harbor Flat', 1450), exp(k, 'Harbor Flat', 1200)])
  it('rent, costs, net a month and spending as a share of rent, exactly', () => {
    const [h] = rentalsOver(lastWindow(led(rows)), ['Harbor Flat'])
    expect(h).toMatchObject({ rent: 435000, cost: 360000, net: 75000, monthsIn: 3, n: 3, perMonth: 25000, costShare: 83 })
  })
  it('no rent at all leaves the share empty, not 0 or infinite', () => {
    const [h] = rentalsOver(lastWindow(led([inc(1, 5), exp(1, 'Harbor Flat', 80)])), ['Harbor Flat'])
    expect(h.costShare).toBeNull()
  })
  it("each month says whether rent came in; a month without the rental's rows has no net", () => {
    const r = rentalBusiness(led([inc(1, 5), exp(1, 'Harbor Flat', 80), inc(2, 5), inc(3, 5), row(3, 'Income', 'Harbor Flat', 900)]))[0]
    expect(r.history.map((p) => [p.net, p.rentIn])).toEqual([[90000, true], [null, false], [-8000, false]])
  })
  it('with no rentals on record, the rentals card has no figure', () => {
    expect(healthRead(led(steady(3, 100, 50))).rentals.perMonth).toBeNull()
  })
})

describe('cash and the cushion', () => {
  it('the only balance on record may be the first month', () => {
    const L = led([bal(3, 700), inc(3, 1), inc(2, 1), inc(1, 1)])
    expect(latestCash(L)).toMatchObject({ cash: 70000, m: 10 })
  })
  it('the cushion is rounded to one place, not cut', () => {
    const rows = [...steady(2, 200, 100), bal(1, 296)]
    expect(healthRead(led(rows)).cushion.months).toBe(3) // 2.96
  })
  it('each point reads the spending of the 12 months to it; the latest reads the last 12 complete months', () => {
    const rows = [inc(3, 9000), exp(3, 'Food', 1000), bal(3, 5000), inc(2, 9000), exp(2, 'Food', 2000), bal(2, 6000), inc(1, 9000), exp(1, 'Food', 3000)]
    const cs = cashSeries(led(rows))
    expect(cs.map((p) => p.avgSpend)).toEqual([100000, 200000])
    expect(cs.map((p) => p.months)).toEqual([5, 3])
  })
  it('with no spending there is no average to measure against', () => {
    const H = healthRead(led([inc(1, 100), bal(1, 50)]))
    expect(H.cushion.avgSpend).toBeNull()
    expect(H.cushion.months).toBeNull()
  })
})

describe('findings, priced exactly', () => {
  it('kept under 15¢: the gap to 15¢ a month, in words that say how many months', () => {
    const H = healthRead(led(steady(12, 10000, 8600)))
    expect(H.findings).toEqual([expect.objectContaining({ key: 'kept', perMonth: 100, perYear: 1200,
      text: 'Over the last 12 months you kept 14¢ of each dollar. Keeping 15¢ means $100 more a month, $1,200 a year.' })])
    const five = healthRead(led(steady(5, 10000, 10400)))
    expect(five.findings[0].text).toBe('Over the last 5 months spending ran 4¢ ahead of each dollar that came in. Keeping 15¢ means $1,900 more a month, $22,800 a year.')
  })
  it('kept at exactly 15¢ is no finding', () => {
    expect(healthRead(led(steady(12, 10000, 8500))).findings).toEqual([])
  })
  it('the cushion: under 3 months aims at 3, from 3 up to 6 aims at 6, at 6 there is nothing', () => {
    const at = (cash) => healthRead(led([...steady(12, 10000, 8500), bal(0, cash)])).findings
    expect(at(51000)).toEqual([])
    expect(at(25500)).toEqual([expect.objectContaining({ key: 'cushion', perMonth: 2125, title: 'Build the cushion to 6 months' })])
    // the year is the gap between the two printed figures, $850; twelve of $71 is $852, so the month says about
    expect(at(24650)[0]).toMatchObject({ perMonth: 71, perYear: 850, about: true, title: 'Build the cushion to 3 months',
      text: 'Checking and savings hold $24,650, 2.9 months of spending. 3 months is $25,500: about $71 a month for a year, $850, would close it.' })
    expect(at(25500 - 1200)[0]).toMatchObject({ perMonth: 100, perYear: 1200, about: false })
  })
  it('spending growing faster than income: what it is above where income growth would have put it', () => {
    const rows = Array.from({ length: 24 }, (_, i) => 24 - i).flatMap((k) => k > 12
      ? [inc(k, 10000), exp(k, 'Food', 8000)] : [inc(k, 10500), exp(k, 'Food', 8800)])
    const H = healthRead(led(rows))
    expect(H.growth).toMatchObject({ spendPct: 10, incomePct: 5, verdict: 'watch' })
    const g = H.findings.find((f) => f.key === 'growth')
    expect(g).toMatchObject({ perMonth: 400, perYear: 4800 })
    expect(g.text).toBe("Spending changed +10% on the same months a year before; income +5%. Spending is $400 a month above where income's growth would have put it, $4,800 a year.")
    expect(H.findings.map((f) => f.key)).toEqual(['lever:Food', 'growth'])
  })
  it('the signs of a fall and of no change', () => {
    const rows = Array.from({ length: 24 }, (_, i) => 24 - i).flatMap((k) => k > 12
      ? [inc(k, 10000), exp(k, 'Food', 5000)] : [inc(k, 9200), exp(k, 'Food', 4900)])
    expect(healthRead(led(rows)).findings.find((f) => f.key === 'growth').text).toMatch(/^Spending changed −2% on the same months a year before; income −8%\./)
    const flat = Array.from({ length: 24 }, (_, i) => 24 - i).flatMap((k) => k > 12
      ? [inc(k, 10000), exp(k, 'Food', 5000)] : [inc(k, 10000), exp(k, 'Food', 5400)])
    expect(healthRead(led(flat)).findings.find((f) => f.key === 'growth').text).toMatch(/^Spending changed \+8% on the same months a year before; income 0%\./)
  })
  it('a rental at exactly break-even is no finding; one below is priced at its shortfall a month', () => {
    const at = (cost) => healthRead(led(steady(12, 10000, 8000, (k) => [row(k, 'Income', 'Harbor Flat', 1000), exp(k, 'Harbor Flat', cost)])))
      .findings.filter((f) => f.key.startsWith('rental'))
    expect(at(1000)).toEqual([])
    expect(at(1030)).toEqual([expect.objectContaining({ key: 'rental:Harbor Flat', perMonth: 30, perYear: 360,
      text: 'Over the last 12 months its bills came to $30 a month more than its rent, $360 a year.' })])
  })
  it('levers: two at most; one of exactly $20 a month is shown; equal prices go by name; three at most in all', () => {
    // Food falls by what the rest rose, so spending is level: no kept or growth finding, only the levers and the rental.
    const rows = Array.from({ length: 24 }, (_, i) => 24 - i).flatMap((k) => [inc(k, 10000), row(k, 'Income', 'Harbor Flat', 1000),
      ...(k <= 12 ? [exp(k, 'Food', 7895), exp(k, 'Gifts', 20), exp(k, 'Pets', 25), exp(k, 'Garden', 30), exp(k, 'Harbor Flat', 1030)] : [exp(k, 'Food', 8000), exp(k, 'Harbor Flat', 1000)])])
    const H = healthRead(led(rows))
    expect(H.growth.spendPct).toBe(0)
    // Rentals rose $30 too (folded into one lever): Garden and Rentals tie at $30, by name; the rental's own shortfall is $30.
    expect(H.findings.map((f) => f.key)).toEqual(['lever:Garden', 'lever:Rentals', 'rental:Harbor Flat'])
    const fewer = healthRead(led(Array.from({ length: 24 }, (_, i) => 24 - i).flatMap((k) => [inc(k, 10000), ...(k <= 12 ? [exp(k, 'Food', 8480), exp(k, 'Gifts', 20)] : [exp(k, 'Food', 8500)])])))
    expect(fewer.findings).toEqual([expect.objectContaining({ key: 'lever:Gifts', perMonth: 20 })])
    const under = healthRead(led(Array.from({ length: 24 }, (_, i) => 24 - i).flatMap((k) => [inc(k, 10000), ...(k <= 12 ? [exp(k, 'Food', 8480.51), exp(k, 'Gifts', 19.49)] : [exp(k, 'Food', 8500)])])))
    expect(under.findings).toEqual([])
  })
})

describe('levers', () => {
  const both = (n, extra) => Array.from({ length: 2 * n }, (_, i) => 2 * n - i).map((k) => (k > n ? k + 12 - n : k))
    .flatMap((k) => [inc(k, 1000), ...extra(k)])
  it('three months in each window is enough; a group gone from the last months is at nothing now', () => {
    const l = levers(led(both(3, (k) => (k > 12 ? [exp(k, 'Gym', 40)] : []))))
    expect(l).toEqual([expect.objectContaining({ group: 'Gym', now: 0, then: 4000, delta: -4000, n: 3, priorN: 3 })])
  })
  it('a move of exactly $5 a month counts; under it does not; equal moves go by name', () => {
    const l = levers(led(both(3, (k) => (k <= 12 ? [exp(k, 'Pets', 5), exp(k, 'Books', 5), exp(k, 'Toys', 4.99)] : []))))
    expect(l.map((x) => x.group)).toEqual(['Books', 'Pets'])
  })
})

describe('the typical month', () => {
  it('each part exactly: dollars a month and shares, summing to income', () => {
    const tm = typicalMonth(led([inc(1, 1000), exp(1, 'Food', 300), exp(1, 'Home', 200), row(1, 'Transfer', 'Transfer', -100)]))
    expect(tm.parts.map((p) => [p.label, p.shown, p.pct])).toEqual([['Food', 300, 30], ['Home', 200, 20], ['Moved to savings', 100, 10], ['Left in the account', 400, 40]])
    const big = typicalMonth(led([inc(1, 1000), exp(1, 'Home', 300), exp(1, 'Food', 200)]))
    expect(big.parts.map((p) => p.label).slice(0, 2)).toEqual(['Home', 'Food']) // largest first, not by name
    const shares = typicalMonth(led([inc(1, 1000), exp(1, 'Food', 604)]))
    expect(shares.parts.map((p) => p.pct)).toEqual([60, 0, 40])
  })
  it('equal groups go by name', () => {
    const tm = typicalMonth(led([inc(1, 1000), exp(1, 'Food', 300), exp(1, 'Bill', 300)]))
    expect(tm.parts.slice(0, 2).map((p) => p.label)).toEqual(['Bill', 'Food'])
  })
  it('exactly six groups take the six colours and no Other; a group at exactly nothing is left out', () => {
    const six = ['A', 'B', 'C', 'D', 'E', 'F']
    const rows = [inc(1, 5000), ...six.map((g, i) => exp(1, g, 100 * (6 - i))), exp(1, 'Zero', 50), row(1, 'Expense', 'Zero', 50, { isCredit: true })]
    const groups = typicalMonth(led(rows)).parts.filter((p) => p.kind === 'group')
    expect(groups.map((p) => p.label)).toEqual(six)
    expect(groups.map((p) => p.color)).toEqual(GROUP_COLORS)
    expect(groups.map((p) => p.label)).not.toContain(OTHER)
  })
  it('dollars are whole dollars of the month, with income itself rounded', () => {
    const tm = typicalMonth(led([inc(1, 1000.6), exp(1, 'Food', 300.4), inc(2, 1000.6), exp(2, 'Food', 300.4)]))
    expect(tm.parts.map((p) => p.shown)).toEqual([301, 0, 700]) // the spare dollar to the largest remainder: Food's .40
    expect(tm.parts.reduce((s, p) => s + p.shown, 0)).toBe(1001)
    expect(tm.parts.map((p) => p.pct)).toEqual([30, 0, 70])
  })
})

describe('missions and the months to a cushion', () => {
  const rows = [...steady(3, 2000, 1000), bal(0, 5000, { templateKey: 'sav', name: 'Larkspur Savings Balance' })]
  const L = led(rows)
  it('a mission with no target is left out; one at the balance is reached; a cent short prints the same and is reached; a dollar short needs it', () => {
    const ms = missionsRead(L, [
      { id: 'none', description: 'None', targetAmount: 0, targetDate: { year: 2027, month: 6 }, status: 'active' },
      { id: 'at', description: 'At', targetAmount: 5000, targetDate: { year: 2027, month: 6 }, status: 'active', checked: true },
      { id: 'cent', description: 'Cent', targetAmount: 5000.01, targetDate: { year: 2027, month: 2 }, status: 'active' },
      { id: 'dollar', description: 'Dollar', targetAmount: 5001, targetDate: { year: 2027, month: 2 }, status: 'active' },
    ])
    expect(ms.rows.map((r) => r.id)).toEqual(['cent', 'dollar', 'at'])
    expect(ms.rows[2]).toMatchObject({ reached: true, need: 0, short: 0, checked: true })
    // $5,000.01 prints $5,000, as the savings do: covered, as printed
    expect(ms.rows[0]).toMatchObject({ reached: true, need: 0, short: 1, months: 1, checked: false })
    expect(ms.rows[1]).toMatchObject({ reached: false, need: 100, short: 100, months: 1 })
  })
  it('the gap to each cushion, exactly; at the line is already there; nothing kept never reaches it', () => {
    const r = cushionReach(L)
    expect(r.avgSpend).toBe(100000)
    expect(r.three).toMatchObject({ target: 300000, gap: -200000, monthsToGo: 0 })
    expect(r.six).toMatchObject({ target: 600000, gap: 100000, monthsToGo: 1, at: { y: 2027, m: 2 } })
    const atLine = cushionReach(led([...steady(3, 2000, 1000), bal(0, 6000)]))
    expect(atLine.six).toMatchObject({ gap: 0, monthsToGo: 0 })
    const none = cushionReach(led([...steady(3, 1000, 1000), bal(0, 100)]))
    expect(none.pace).toBe(0)
    expect(none.three).toMatchObject({ gap: 290000, monthsToGo: null })
  })
})

describe('seasons', () => {
  it('bands at their exact edges, a round step apart', () => {
    // largest month $3,000 a third of which is $1,000: the step
    const kept = [3000, 2000, 1999, 1000, 999, 0, -1, -999, -1000, -1999, -2000]
    const rows = kept.flatMap((v, i) => [inc(i + 1, 5000), exp(i + 1, 'Food', 5000 - v)])
    const s = seasonsRead(led(rows))
    expect(s.step).toBe(100000)
    const cells = s.rows.flatMap((r) => r.cells).filter((c) => c.kept != null).sort((a, b) => b.idx - a.idx)
    expect(cells.map((c) => c.band)).toEqual([3, 3, 2, 2, 1, 1, -1, -1, -2, -2, -3])
  })
  it('empty squares carry their own month, and say whether the month is yet to end', () => {
    const s = seasonsRead(buildLedger({ instances: [inc(2, 1), inc(1, 1)], templates: SAV, rentalGroups: [], today: { y: 2026, m: 12, day: 1 } }))
    const cells = s.rows[0].cells
    expect(cells.map((c) => c.m)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(cells[11]).toMatchObject({ kept: null, pending: true })
    expect(cells[0]).toMatchObject({ kept: null, pending: false })
    expect(cells[10].kept).not.toBeNull()
    expect(cells[9]).toMatchObject({ kept: null, pending: false })
  })
  it('years come out in order', () => {
    expect(yearsRead(led([inc(1, 1), inc(14, 1), inc(30, 1)])).map((y) => y.y)).toEqual([2024, 2025, 2026])
  })
})

describe('the last edges', () => {
  const years = (then, now, more = () => []) => Array.from({ length: 24 }, (_, i) => 24 - i)
    .flatMap((k) => (k > 12 ? [inc(k, 20000), exp(k, 'Food', then)] : [inc(k, 20000), exp(k, 'Food', now)]).concat(more(k)))
  it('kept shown as 15¢ is on track and no finding, even a little under 15 exactly', () => {
    expect(healthRead(led(steady(12, 10000, 8540))).findings).toEqual([]) // 14.6¢, shown as 15¢
  })
  it('kept of exactly nothing reads as kept, not as running ahead', () => {
    expect(healthRead(led(steady(12, 10000, 10000))).findings[0].text).toMatch(/^Over the last 12 months you kept 0¢ of each dollar\./)
  })
  it('with spending and no income there is no kept finding', () => {
    expect(healthRead(led([1, 2, 3].map((k) => exp(k, 'Food', 500)))).findings.filter((f) => f.key === 'kept')).toEqual([])
  })
  it('growth shown as on track is no finding, however large the spending', () => {
    const H = healthRead(led(years(100000, 100040)))
    expect(H.growth).toMatchObject({ spendPct: 0, verdict: 'ok' })
    expect(H.findings.filter((f) => f.key === 'growth')).toEqual([])
  })
  it('growth with too few months paired is no finding', () => {
    const rows = [...[14, 13].flatMap((k) => [inc(k, 1000), exp(k, 'Food', 500)]), ...[2, 1].flatMap((k) => [inc(k, 1000), exp(k, 'Food', 700)])]
    expect(healthRead(led(rows)).findings.filter((f) => f.key === 'growth')).toEqual([])
  })
  it('half a percent of growth carries its sign', () => {
    const g = healthRead(led(years(10000, 10050))).findings.find((f) => f.key === 'growth')
    expect(g.text).toMatch(/^Spending changed \+0\.5% on the same months a year before; income 0%\./)
  })
  it('three levers rising: two findings', () => {
    const rows = Array.from({ length: 24 }, (_, i) => 24 - i).flatMap((k) => [inc(k, 10000),
      ...(k <= 12 ? [exp(k, 'Food', 8425), exp(k, 'Gifts', 20), exp(k, 'Pets', 25), exp(k, 'Garden', 30)] : [exp(k, 'Food', 8500)])])
    expect(healthRead(led(rows)).findings.map((f) => f.key)).toEqual(['lever:Garden', 'lever:Pets'])
  })
  it('levers need three months in both windows', () => {
    const rows = [14, 13, 3, 2, 1].flatMap((k) => [inc(k, 1000), exp(k, 'Gym', k > 12 ? 40 : 0.01)])
    expect(levers(led(rows))).toEqual([])
  })
  it('a group below nothing sends the sixth group into Other', () => {
    const six = ['A', 'B', 'C', 'D', 'E', 'F']
    const rows = [inc(1, 5000), ...six.map((g, i) => exp(1, g, 100 * (6 - i))), row(1, 'Expense', 'Refunds', 30, { isCredit: true })]
    const groups = typicalMonth(led(rows)).parts.filter((p) => p.kind === 'group')
    expect(groups.map((p) => p.label)).toEqual(['A', 'B', 'C', 'D', 'E', OTHER])
    expect(groups.at(-1)).toMatchObject({ total: 10000 - 3000, color: GROUP_COLORS[5] })
  })
  it('with no income the shares are empty, not NaN', () => {
    const tm = typicalMonth(led([inc(1, 0), exp(1, 'Food', 50)]))
    expect(tm.parts.map((p) => p.pct)).toEqual([null, null, null])
    const cent = typicalMonth(led([inc(1, 0.01)]))
    expect(cent.parts.map((p) => p.pct)).toEqual([0, 100])
  })
  it('a cent is a cent: a year-ago month of one cent, rent of one cent, spending of one cent, a pace of one cent', () => {
    const rows = [3, 2, 1].flatMap((k) => [inc(k + 12, 1), exp(k + 12, 'Food', 0.01), inc(k, 1), exp(k, 'Food', 0.02)])
    expect(yearOnYear(led(rows)).months.map((x) => x.pct)).toEqual([100, 100, 100])
    const [h] = rentalsOver(lastWindow(led([inc(1, 1), row(1, 'Income', 'Harbor Flat', 0.01), exp(1, 'Harbor Flat', 0.01)])), ['Harbor Flat'])
    expect(h.costShare).toBe(100)
    expect(rentalBusiness(led([inc(1, 1), row(1, 'Income', 'Harbor Flat', 0.01)]))[0].history[0].rentIn).toBe(true)
    const one = healthRead(led([inc(1, 5), exp(1, 'Food', 0.01), bal(1, 0.03)]))
    expect(one.cushion).toMatchObject({ avgSpend: 1, months: 3 })
    expect(cashSeries(led([inc(1, 5), bal(1, 3)]))[0].avgSpend).toBeNull()
    expect(cushionReach(led([...steady(3, 1000.01, 1000), bal(0, 100)])).three.monthsToGo).toBe(290000)
  })
  it('already there follows the months Health prints: 2.9995 prints 3 and is there (within a rounding when the dollars fall short); 2.9499 prints 2.9 and is a month away', () => {
    expect(cushionReach(led([...steady(3, 2000, 1000), bal(0, 2999.99)])).three).toMatchObject({ gap: 1, monthsToGo: 0, within: false })
    expect(cushionReach(led([...steady(3, 2000, 1000), bal(0, 2999.49)])).three).toMatchObject({ gap: 51, monthsToGo: 0, within: true })
    expect(cushionReach(led([...steady(3, 2000, 1000), bal(0, 2949.99)])).three).toMatchObject({ gap: 5001, monthsToGo: 1 })
  })
  it('the savings balance may be on record only in the first month', () => {
    const ms = missionsRead(led([bal(3, 400, { templateKey: 'sav', name: 'Larkspur Savings Balance' }), inc(3, 1), inc(2, 1), inc(1, 1)]), [])
    expect(ms.savings).toMatchObject({ savings: 40000, m: 10 })
  })
  it('the seasons step reads a third of the largest month', () => {
    const s = seasonsRead(led([inc(1, 5000), exp(1, 'Food', 500)])) // 4,500 kept: a third is 1,500, nearest round step 2,000
    expect(s.step).toBe(200000)
  })
  it('every square carries its own month index; one with data is not pending', () => {
    const L = led([inc(2, 1), inc(1, 1)])
    for (const r of seasonsRead(L).rows) for (const c of r.cells) expect(c.idx).toBe(c.y * 12 + c.m - 1)
    const dec = seasonsRead(L).rows[0].cells[11]
    expect(dec).toMatchObject({ pending: false })
    expect(dec.kept).not.toBeNull()
  })
  it('an earlier cash point measured against a single cent of spending', () => {
    expect(cashSeries(led([inc(2, 5), exp(2, 'Food', 0.01), bal(2, 3), inc(1, 5), bal(1, 4)]))[0]).toMatchObject({ avgSpend: 1, months: 300 })
  })
  it('a cushion shown as 6.0 months is on track and no finding, even at 5.96', () => {
    const H = healthRead(led([...steady(12, 10000, 8500), bal(0, 50660)]))
    expect(H.cushion.months).toBe(6)
    expect(H.findings).toEqual([])
  })
  it('a group of a single cent is a part of its own; a mission of a single cent is a mission', () => {
    expect(typicalMonth(led([inc(1, 10), exp(1, 'Tiny', 0.01)])).parts.map((p) => p.label)).toContain('Tiny')
    const ms = missionsRead(led([inc(1, 1), bal(1, 0.5, { templateKey: 'sav' })]), [{ id: 'c', description: 'Cent', targetAmount: 0.01, targetDate: { year: 2027, month: 6 }, status: 'active' }])
    expect(ms.rows.map((r) => r.id)).toEqual(['c'])
  })
  it('roundToTotal on three-way ties gives the spare units in order', () => {
    expect(roundToTotal([0.5, 0.5, 0.5], 2)).toEqual([1, 1, 0])
    expect(roundToTotal([1.5, 1.5, 1.5], 3)).toEqual([1, 1, 1])
    expect(roundToTotal([1.5, 1.5, 1.5, 1.5], 5)).toEqual([2, 1, 1, 1])
  })
})
