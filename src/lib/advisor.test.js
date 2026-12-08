// The Trends read of the household (lib/advisor): its definitions, its yardsticks
// at their edges, and the identities that make the views agree with each other.
// Made-up household and figures only.
import { describe, it, expect } from 'vitest'
import {
  buildLedger, monthFigures, totals, lastWindow, priorWindow, healthRead, typicalMonth, keptByMonth, keptPace,
  yearsRead, seasonsRead, cashSeries, latestCash, fixedBills, fixedShare, yearOnYear, levers, missionsRead,
  cushionReach, rentalBusiness, findings, roundToTotal, niceStep, keptVerdict, cushionVerdict, growthVerdict,
  fixedVerdict, rentalsVerdict, dollars, spanName, monthName, YARDSTICKS, GROUP_COLORS, OTHER, RENTALS,
} from './advisor'
import { monthTotals } from './calc'
import { addMonths } from './dates'
import { midx } from './projections'

const TODAY = { y: 2027, m: 1, day: 10 }
const RENTAL = ['Harbor Flat', 'Elm Street']

// A made-up household: rows for every month from `from` to TODAY (inclusive).
// opts: { months: how many months back, noBalances, rentBreak: idx set with no Harbor rent, extra(y, m) => rows }
function household({ months = 36, noBalances = false, vacant = new Set(), extra = () => [], scale = (y) => 1 } = {}) {
  const rows = []
  for (let k = months; k >= 0; k--) {
    const { y, m } = addMonths(TODAY.y, TODAY.m, -k)
    const ix = midx(y, m)
    const s = scale(y, m)
    const r = (key, category, type, amount, more = {}) =>
      rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount, paid: true, ...more })
    r('pay', 'Income', 'Income', 6000 * s)
    r('mortgage', 'Home', 'Expense', -1700)
    r('phone', 'Bill', 'Expense', -85)
    r('electric', 'Bill', 'Expense', -(120 + (m % 4) * 15))
    r('visa', 'Credit Card', 'Expense', -(400 + (m % 3) * 50) * s)
    r('stream', 'Subscription', 'Expense', -15, { onCard: true })
    r('groceries', 'Food', 'Expense', -(900 + (m % 2) * 60) * s)
    if (!vacant.has(ix)) r('harbor-rent', 'Harbor Flat', 'Income', 1450)
    r('harbor-mortgage', 'Harbor Flat', 'Expense', -980)
    r('harbor-hoa', 'Harbor Flat', 'Expense', -210)
    r('elm-rent', 'Elm Street', 'Income', 1800)
    r('elm-mortgage', 'Elm Street', 'Expense', -1150)
    r('to-savings', 'Transfer', 'Transfer', -400)
    if (!noBalances) {
      r('chk', 'Balance', 'Balance', 4000 + (ix % 5) * 100, { estimated: k === 0 })
      r('sav', 'Balance', 'Balance', 8000 + (months - k) * 400, { estimated: k === 0 })
    }
    rows.push(...extra(y, m, ix))
  }
  return rows
}
const TEMPLATES = [
  { key: 'chk', name: 'Cedar Checking Balance', type: 'Balance' },
  { key: 'sav', name: 'Larkspur Savings Balance', type: 'Balance', accountKind: 'savings' },
]
const L = (rows, today = TODAY) => buildLedger({ instances: rows, templates: TEMPLATES, rentalGroups: RENTAL, today })
const noNaN = (x) => expect(JSON.stringify(x, (k, v) => (v instanceof Map ? [...v] : v))).not.toMatch(/NaN|Infinity|null,"verdict":"/)

describe('a month, as Trends reads it', () => {
  const kindOf = (i) => (i.templateKey === 'sav' ? 'savings' : 'checking')
  const rows = [
    { category: 'Income', type: 'Income', amount: 3000 },
    { category: 'Bill', type: 'Expense', amount: -100.5 },
    { category: 'Bill', type: 'Expense', amount: 20.25, isCredit: true }, // a refund
    { category: 'Subscription', type: 'Expense', amount: -15, onCard: true }, // inside the card payment
    { category: 'Credit Card', type: 'Expense', amount: -300 },
    { category: 'Harbor Flat', type: 'Income', amount: 1450 },
    { category: 'Harbor Flat', type: 'Expense', amount: -210, onCard: true },
    { category: 'Harbor Flat', type: 'Expense', amount: -980 },
    { category: 'Transfer', type: 'Transfer', amount: -400 }, // into savings
    { category: 'Transfer', type: 'Transfer', amount: 50 }, // back out of savings
    { templateKey: 'chk', type: 'Balance', category: 'Balance', amount: 4100.1 },
    { templateKey: 'sav', type: 'Balance', category: 'Balance', amount: 9000, estimated: true },
    { templateKey: 'chk2', type: 'Balance', category: 'Balance', amount: 0 }, // no reading
  ]
  const f = monthFigures(rows, new Set(['Harbor Flat']), kindOf)
  it('income, spending and kept are what monthTotals makes of the cash-flow rows', () => {
    const t = monthTotals(rows.filter((i) => i.category !== 'Transfer' && i.type !== 'Balance'))
    expect(f.income).toBe(Math.round(t.income * 100))
    expect(f.spend).toBe(Math.round(-t.expense * 100))
    expect(f.kept).toBe(Math.round(t.net * 100))
    expect(f.kept).toBe(f.income - f.spend)
  })
  it('the groups sum to the spending: a bill on a card is in its own group and comes off Credit Card', () => {
    expect([...f.groups.values()].reduce((s, v) => s + v, 0)).toBe(f.spend)
    expect(f.groups.get('Subscription')).toBe(1500)
    expect(f.groups.get('Credit Card')).toBe(30000 - 1500 - 21000)
    expect(f.groups.get(RENTALS)).toBe(21000 + 98000)
    expect(f.groups.get('Bill')).toBe(10050 - 2025)
  })
  it('a rental counts its own rows, card or not; transfers move savings in their direction; cash is every balance row', () => {
    expect(f.rentals.get('Harbor Flat')).toEqual({ rent: 145000, cost: 119000 })
    expect(f.toSavings).toBe(40000 - 5000)
    expect(f.cash).toBe(410010 + 900000)
    expect(f.cashEst).toBe(true)
    expect(f.savings).toBe(900000)
  })
  it('a month with no balance row has no cash, not $0', () => {
    expect(monthFigures([{ category: 'Income', type: 'Income', amount: 10 }], new Set(), kindOf).cash).toBeNull()
  })
})

describe('the identities that make the views agree', () => {
  const led = L(household({ months: 40, vacant: new Set([midx(2026, 4), midx(2026, 5)]) }))
  const H = healthRead(led)
  it('kept is income less spending in every month, every year and every window', () => {
    for (const r of led.months) expect(r.kept).toBe(r.income - r.spend)
    for (const y of yearsRead(led)) expect(y.kept).toBe(y.income - y.spend)
    const t = totals(lastWindow(led))
    expect(t.kept).toBe(t.income - t.spend)
  })
  it('the flow parts sum to income: in cents, in the dollars shown, and in the shares shown', () => {
    const tm = typicalMonth(led)
    expect(tm.parts.reduce((s, p) => s + p.total, 0)).toBe(tm.incomeTotal)
    expect(tm.parts.reduce((s, p) => s + p.shown, 0)).toBe(Math.round(tm.income / 100))
    expect(tm.parts.reduce((s, p) => s + p.pct, 0)).toBe(100)
    expect(Math.abs(tm.parts.reduce((s, p) => s + p.cents, 0) - tm.income)).toBeLessThan(1e-6)
    const savings = tm.parts.find((p) => p.kind === 'savings'), left = tm.parts.find((p) => p.kind === 'left')
    expect(savings.total + left.total).toBe(totals(lastWindow(led)).kept)
  })
  it("a year's squares sum to that year's bar", () => {
    const seasons = seasonsRead(led)
    for (const y of yearsRead(led)) {
      const row = seasons.rows.find((r) => r.y === y.y)
      expect(row.cells.filter((c) => c.kept != null).reduce((s, c) => s + c.kept, 0)).toBe(y.kept)
      expect(row.cells.filter((c) => c.kept != null)).toHaveLength(y.n)
    }
  })
  it('the cushion is the last point of the cash chart over average spending, and its chart ends on it', () => {
    const cs = cashSeries(led)
    const last = cs[cs.length - 1]
    expect(last.cash).toBe(latestCash(led).cash)
    expect(last.avgSpend).toBe(H.cushion.avgSpend)
    expect(H.cushion.months).toBe(Math.round((last.cash / H.cushion.avgSpend) * 10) / 10)
    expect(H.cushion.history[H.cushion.history.length - 1].value).toBe(H.cushion.months)
    expect(cushionReach(led).avgSpend).toBe(H.cushion.avgSpend)
  })
  it('the kept and fixed charts end on the figures their cards show; the kept line ends on the pace', () => {
    const lastComplete = (h) => h.filter((p) => p.value != null).pop().value
    expect(lastComplete(H.kept.history)).toBe(H.kept.cents)
    expect(lastComplete(H.fixed.history)).toBe(H.fixed.share)
    const km = keptByMonth(led)
    expect(km[km.length - 1].avg).toBe(keptPace(led))
    expect(km.map((x) => x.kept)).toEqual(lastWindow(led).map((r) => r.kept))
  })
  it('the rentals card sums its rentals; the rental chart sums to the same', () => {
    const sum = H.rentals.each.reduce((s, r) => s + r.net, 0)
    expect(H.rentals.perMonth).toBe(sum / H.rentals.n)
    expect(H.rentals.history.reduce((s, p) => s + p.value, 0)).toBe(sum)
    for (const r of rentalBusiness(led)) expect(r.history.reduce((s, p) => s + (p.net || 0), 0)).toBe(r.net)
  })
  it('no figure is NaN or infinite', () => {
    noNaN(H); noNaN(typicalMonth(led)); noNaN(seasonsRead(led)); noNaN(cushionReach(led))
  })
})

describe('complete months only', () => {
  const base = household({ months: 30 })
  // the current month holds a huge bill and no income yet; a month ahead holds forecasts
  const now = [...base, { id: 'x', templateKey: 'roof', name: 'Roof', category: 'Home', type: 'Expense', year: TODAY.y, month: TODAY.m, amount: -50000 },
    { id: 'f', templateKey: 'pay', name: 'pay', category: 'Income', type: 'Income', year: 2027, month: 3, amount: 99999 }]
  it('the current month never moves an average or a verdict', () => {
    const a = healthRead(L(base)), b = healthRead(L(now))
    for (const k of ['kept', 'fixed', 'growth']) expect(JSON.stringify(b[k])).toBe(JSON.stringify(a[k]))
    expect(b.cushion.avgSpend).toBe(a.cushion.avgSpend)
    expect(typicalMonth(L(now)).parts.map((p) => p.total)).toEqual(typicalMonth(L(base)).parts.map((p) => p.total))
  })
  it('months after today are left out altogether', () => {
    expect(L(now).months.every((r) => midx(r.y, r.m) <= midx(TODAY.y, TODAY.m))).toBe(true)
    expect(L(now).months.filter((r) => !r.complete)).toHaveLength(1)
  })
  it('the windows are the 12 complete months before this one, and the 12 before those', () => {
    const led = L(base)
    expect(spanName(lastWindow(led))).toBe('January to December 2026')
    expect(spanName(priorWindow(led))).toBe('January to December 2025')
  })
})

describe('the yardsticks, at their edges, judged on the figure as shown', () => {
  it('kept: 15¢ or more on track, 10 to 15 watch, under 10 act', () => {
    expect([16, 15, 14, 10, 9, -3].map(keptVerdict)).toEqual(['ok', 'ok', 'watch', 'watch', 'act', 'act'])
    expect(keptVerdict(null)).toBeNull()
  })
  it('cushion: 6 months or more on track, 3 to 6 watch, under 3 act', () => {
    expect([6.1, 6, 5.9, 3, 2.9, -1].map(cushionVerdict)).toEqual(['ok', 'ok', 'watch', 'watch', 'act', 'act'])
  })
  it('spending growth: at or under income growth on track, above it watch, more than 5 points above act', () => {
    expect(growthVerdict(2.5, 2.5)).toBe('ok')
    expect(growthVerdict(-4.1, 2.5)).toBe('ok')
    expect(growthVerdict(2.6, 2.5)).toBe('watch')
    expect(growthVerdict(7.5, 2.5)).toBe('watch')
    expect(growthVerdict(7.6, 2.5)).toBe('act')
    expect(growthVerdict(0.3, 0.1)).toBe('watch') // floating 0.3 - 0.1 is 0.19999…, judged as shown: 0.2
    expect(growthVerdict(5.1, 0.1)).toBe('watch') // 4.999…, shown as 5.0: not more than 5 above
    expect(growthVerdict(5.2, 0.1)).toBe('act')
    expect(growthVerdict(null, 2)).toBeNull()
  })
  it('fixed bills: 50% or less on track, 50 to 65 watch, above 65 act', () => {
    expect([49, 50, 51, 65, 66].map(fixedVerdict)).toEqual(['ok', 'ok', 'watch', 'watch', 'act'])
  })
  it('rentals: every one at zero or better on track, one negative watch, negative together act', () => {
    expect(rentalsVerdict([10, 0])).toBe('ok')
    expect(rentalsVerdict([10, -5])).toBe('watch')
    expect(rentalsVerdict([10, -15])).toBe('act')
    expect(rentalsVerdict([])).toBeNull()
  })
  it('the values are the ones the brief fixed', () => {
    expect(YARDSTICKS).toEqual({ kept: { onTrack: 15, watch: 10 }, cushion: { onTrack: 6, watch: 3 }, growth: { act: 5 }, fixed: { onTrack: 50, watch: 65 }, debt: { onTrack: 36, watch: 43 } })
    expect(GROUP_COLORS).toEqual(['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#9887ef'])
  })
})

describe('bills that do not move', () => {
  const month = (ix, list) => ({ idx: ix, rows: list.map((i) => ({ type: 'Expense', category: 'Bill', ...i })),
    ...monthFigures([{ type: 'Income', category: 'Income', amount: 1000 }, ...list.map((i) => ({ type: 'Expense', category: 'Bill', ...i }))], new Set(), () => 'checking') })
  it('the same amount every time it came due, at least twice, counts; once, or moving more than 1%, does not', () => {
    const rows = [
      month(1, [{ templateKey: 'a', name: 'Same', amount: -100 }, { templateKey: 'b', name: 'Edge', amount: -100 }, { templateKey: 'c', name: 'Moves', amount: -100 }, { templateKey: 'd', name: 'Once', amount: -50 }]),
      month(2, [{ templateKey: 'a', name: 'Same', amount: -100 }, { templateKey: 'b', name: 'Edge', amount: -99 }, { templateKey: 'c', name: 'Moves', amount: -98.99 }]),
    ]
    expect(fixedBills(rows).bills.map((b) => b.name)).toEqual(['Same', 'Edge'])
    expect(fixedBills(rows).total).toBe(20000 + 19900)
    expect(fixedShare(rows)).toBe(Math.round((39900 * 100) / 200000))
  })
  it('a bill on a card, a refund and a transfer are not counted', () => {
    const rows = [1, 2].map((ix) => month(ix, [
      { templateKey: 'card', name: 'On card', amount: -30, onCard: true },
      { templateKey: 'ref', name: 'Refund', amount: 30, isCredit: true },
      { templateKey: 'tr', name: 'Move', amount: -30, category: 'Transfer' },
    ]))
    expect(fixedBills(rows).bills).toEqual([])
  })
  it('a quarterly bill of the same amount counts; one paid once in the window does not', () => {
    const led = L(household({ months: 14, extra: (y, m) => (m % 3 === 1 ? [{ id: `w${y}${m}`, templateKey: 'water', name: 'Water', category: 'Bill', type: 'Expense', year: y, month: m, amount: -92 }] : []) }))
    const names = fixedBills(lastWindow(led)).bills.map((b) => b.name)
    expect(names).toContain('Water')
    expect(names).toContain('mortgage')
    expect(names).not.toContain('electric')
    expect(names).not.toContain('visa')
  })
})

describe('spending against the year before', () => {
  it('compares months on record in both years only, totals not averages of months', () => {
    const led = L(household({ months: 30, scale: (y) => (y === 2026 ? 1.1 : 1) }))
    const g = yearOnYear(led)
    expect(g.pairs).toBe(12)
    expect(g.incomePct).toBe(6.5) // pay up 10%, rents flat: 600 on 9,250
    expect(g.incomePct).toBe(Math.round(((g.incomeNow - g.incomeThen) / g.incomeThen) * 1000) / 10)
    expect(g.spendPct).toBe(Math.round(((g.spendNow - g.spendThen) / g.spendThen) * 1000) / 10)
    expect(g.months).toHaveLength(12)
  })
  it('with under three months to pair, it says nothing', () => {
    const g = yearOnYear(L(household({ months: 14 })))
    expect(g.pairs).toBe(2) // November and December 2025 against 2026
    expect(g.enough).toBe(false)
    expect(g.spendPct).toBeNull()
    expect(healthRead(L(household({ months: 14 }))).growth.verdict).toBeNull()
  })
})

describe('three months of history', () => {
  const led = L(household({ months: 3 }))
  const H = healthRead(led)
  it('reads what it has, says nothing it lacks, and is never NaN', () => {
    expect(H.kept.n).toBe(3)
    expect(H.kept.priorN).toBe(0)
    expect(H.kept.prior).toBeNull()
    expect(H.growth.enough).toBe(false)
    expect(levers(led)).toEqual([])
    expect(yearsRead(led).map((y) => y.n)).toEqual([3])
    noNaN(H); noNaN(typicalMonth(led)); noNaN(missionsRead(led, [])); noNaN(seasonsRead(led))
  })
  it('a rolling point needs three months: the history has one', () => {
    expect(H.kept.history.filter((p) => p.value != null)).toHaveLength(1)
  })
})

describe('no complete month at all', () => {
  const led = L(household({ months: 0 }))
  it('every read is empty, not zero and not NaN', () => {
    const H = healthRead(led)
    expect(H.kept.cents).toBeNull()
    expect(H.cushion.months).toBeNull()
    expect(H.fixed.share).toBeNull()
    expect(H.rentals.verdict).toBeNull()
    expect(typicalMonth(led)).toEqual({ n: 0, income: 0, parts: [] })
    expect(keptPace(led)).toBeNull()
    expect(findings(led, { T: H.totals, ...H })).toEqual([])
    noNaN(H)
  })
})

describe('no balance rows', () => {
  const led = L(household({ months: 20, noBalances: true }))
  it('no cash, no cushion and no savings to measure missions against; the rest still reads', () => {
    const H = healthRead(led)
    expect(latestCash(led)).toBeNull()
    expect(cashSeries(led)).toEqual([])
    expect(H.cushion.months).toBeNull()
    expect(H.cushion.verdict).toBeNull()
    expect(H.kept.cents).not.toBeNull()
    const m = missionsRead(led, [{ id: 'roof', description: 'New roof', targetAmount: 12000, targetDate: { year: 2027, month: 12 }, status: 'active', checked: true }])
    expect(m.savings).toBeNull()
    expect(m.rows[0].need).toBeNull()
    const reach = cushionReach(led)
    expect(reach.three.monthsToGo).toBeNull()
    expect(reach.six.target).toBeNull()
    noNaN(H); noNaN(reach)
  })
})

describe('missions, against the savings balance now', () => {
  const led = L(household({ months: 20 }))
  // the figure Projections reads: this month's own savings row, the app's estimate, not the cushion's carried figure
  const sav = Math.round(led.months[led.months.length - 1].projSavings.value * 100)
  it("missions read Projections' figure, the current month's estimated row, and say when it was last typed", () => {
    expect(sav).toBe(1600000)
    expect(missionsRead(led, []).savings).toMatchObject({ y: 2027, m: 1, current: true, estimated: true, typed: { y: 2026, m: 12 }, typedSum: 1560000, leftOut: [] })
  })
  const missions = [
    { id: 'car', description: 'Car', targetAmount: 30000, targetDate: { year: 2028, month: 1 }, status: 'active', checked: true },
    { id: 'roof', description: 'Roof', targetAmount: 12000, targetDate: { year: 2027, month: 7 }, status: 'active', checked: false },
    { id: 'done', description: 'Done', targetAmount: 100, targetDate: { year: 2026, month: 1 }, status: 'achieved' },
    { id: 'tiny', description: 'Tiny', targetAmount: 1000, targetDate: { year: 2027, month: 6 }, status: 'active' },
  ]
  const m = missionsRead(led, missions)
  it('each active mission, soonest first, with the pace a month it needs from the balance now', () => {
    expect(m.savings.savings).toBe(sav)
    expect(m.rows.map((r) => r.id)).toEqual(['tiny', 'roof', 'car'])
    const car = m.rows.find((r) => r.id === 'car')
    expect(car.months).toBe(12)
    expect(car.need).toBe((3000000 - sav) / 12)
    expect(m.rows.find((r) => r.id === 'tiny')).toMatchObject({ reached: true, need: 0 })
    expect(m.pace).toBe(keptPace(led))
  })
  it('a mission due this month needs the rest this month; one whose month has gone by is said to have passed, with no pace', () => {
    const due = missionsRead(led, [{ id: 'd', description: 'Due', targetAmount: 900000, targetDate: { year: 2027, month: 1 }, status: 'active' }])
    expect(due.rows[0]).toMatchObject({ passed: false, months: 0, need: 90000000 - sav })
    const p = missionsRead(led, [{ id: 'p', description: 'Late', targetAmount: 900000, targetDate: { year: 2026, month: 12 }, status: 'active' }])
    expect(p.rows[0]).toMatchObject({ passed: true, need: null })
  })
  it('the cushion is reached in the months the gap takes at the pace kept', () => {
    const r = cushionReach(led)
    for (const c of [r.three, r.six]) {
      if (c.gap > 0) expect(c.monthsToGo).toBe(Math.ceil(c.gap / r.pace))
      else expect(c.monthsToGo).toBe(0)
    }
    expect(r.six.target).toBe(6 * r.avgSpend)
  })
})

describe('the typical month', () => {
  it('past six groups the rest fold into Other; colours go in their fixed order and never repeat', () => {
    const extra = (y, m) => ['Pets', 'Kids', 'Travel', 'Gifts', 'Car'].map((g, k) => ({ id: `${g}${y}${m}`, templateKey: g, name: g, category: g, type: 'Expense', year: y, month: m, amount: -(10 + k) }))
    const tm = typicalMonth(L(household({ months: 14, extra })))
    const groups = tm.parts.filter((p) => p.kind === 'group')
    expect(groups).toHaveLength(6)
    expect(groups[5].label).toBe(OTHER)
    expect(groups.map((p) => p.color)).toEqual(GROUP_COLORS)
    expect(tm.parts.reduce((s, p) => s + p.total, 0)).toBe(tm.incomeTotal)
  })
  it('rental groups fold into one; a group that comes to less than nothing goes into Other', () => {
    const extra = (y, m) => [{ id: `c${y}${m}`, templateKey: 'cardbill', name: 'Gym', category: 'Fitness', type: 'Expense', year: y, month: m, amount: -2000, onCard: true }]
    const tm = typicalMonth(L(household({ months: 14, extra })))
    const labels = tm.parts.map((p) => p.label)
    expect(labels).toContain(RENTALS)
    expect(labels).not.toContain('Harbor Flat')
    expect(labels).not.toContain('Credit Card') // card payments less the bills on them: below nothing here
    expect(labels).toContain(OTHER)
    expect(tm.parts.filter((p) => p.color).map((p) => p.color)).toEqual(GROUP_COLORS.slice(0, tm.parts.filter((p) => p.color).length))
    expect(tm.parts.reduce((s, p) => s + p.total, 0)).toBe(tm.incomeTotal)
  })
  it('spending more than came in leaves a negative part, and the parts still sum to income', () => {
    const extra = (y, m) => [{ id: `r${y}${m}`, templateKey: 'repair', name: 'Repair', category: 'Home', type: 'Expense', year: y, month: m, amount: -9000 }]
    const tm = typicalMonth(L(household({ months: 14, extra })))
    expect(tm.parts.find((p) => p.kind === 'left').total).toBeLessThan(0)
    expect(tm.parts.reduce((s, p) => s + p.total, 0)).toBe(tm.incomeTotal)
    expect(tm.parts.reduce((s, p) => s + p.pct, 0)).toBe(100)
  })
})

describe('levers and findings', () => {
  const led = L(household({ months: 30, extra: (y, m) => (y === 2026 ? [{ id: `i${m}`, templateKey: 'ins', name: 'Insurance', category: 'Insurance', type: 'Expense', year: y, month: m, amount: -94 }] : []) }))
  it('the groups whose monthly spend moved most, largest move first, with what each window averaged', () => {
    const l = levers(led)
    expect(l[0]).toMatchObject({ group: 'Insurance', now: 9400, then: 0, delta: 9400, n: 12, priorN: 12 })
    expect(l.every((x) => Math.abs(x.delta) >= 500)).toBe(true)
  })
  it('up to three findings, largest a year first, each a year of twelve months or marked about', () => {
    const H = healthRead(led)
    expect(H.findings.length).toBeGreaterThan(0)
    expect(H.findings.length).toBeLessThanOrEqual(3)
    for (const f of H.findings) {
      expect(f.about).toBe(f.perYear !== f.perMonth * 12)
      if (f.about) expect(f.text).toContain(`about $${f.perMonth.toLocaleString()}`)
      expect(f.text).toContain(`$${f.perMonth.toLocaleString()}`)
      expect(f.text).toContain(`$${f.perYear.toLocaleString()}`)
      expect(f.rule).toMatch(/^Shown /)
    }
    const years = H.findings.map((f) => f.perYear)
    expect([...years].sort((a, b) => b - a)).toEqual(years)
    expect(H.findings.some((f) => f.key === 'lever:Insurance' && f.perMonth === 94)).toBe(true)
  })
  it('a rental whose bills beat its rent is a finding, with the months rent came in', () => {
    const vac = new Set(Array.from({ length: 6 }, (_, k) => midx(2026, k + 1)))
    const H = healthRead(L(household({ months: 30, vacant: vac })))
    const f = H.findings.find((x) => x.key === 'rental:Harbor Flat')
    const harbor = H.rentals.each.find((r) => r.name === 'Harbor Flat')
    expect(harbor.monthsIn).toBe(6)
    expect(f.perMonth).toBe(dollars(-harbor.net / 12))
    expect(f.text).toContain('Rent came in 6 of the 12 months.')
    expect(H.rentals.verdict).toBe('watch')
  })
  it('a finding worth under $20 a month is not shown', () => {
    const small = L(household({ months: 30, extra: (y, m) => (y === 2026 ? [{ id: `s${m}`, templateKey: 's', name: 's', category: 'Small', type: 'Expense', year: y, month: m, amount: -12 }] : []) }))
    expect(healthRead(small).findings.some((f) => f.key === 'lever:Small')).toBe(false)
  })
})

describe('seasons', () => {
  it('one row per year on record, twelve squares each; a month with nothing on record is empty, not 0', () => {
    const s = seasonsRead(L(household({ months: 14 })))
    expect(s.rows.map((r) => r.y)).toEqual([2025, 2026])
    expect(s.rows[0].cells[0].kept).toBeNull()
    expect(s.rows[0].cells[0].band).toBe(0)
    expect(s.rows[0].cells[11].kept).not.toBeNull()
    expect(s.rows.every((r) => r.cells.length === 12)).toBe(true)
  })
  it('bands are a round step apart; short months are below 0', () => {
    expect(niceStep(0)).toBe(10000)
    expect(niceStep(31000)).toBe(20000)
    expect(niceStep(35000)).toBe(50000)
    expect(niceStep(149999)).toBe(100000)
    expect(niceStep(150000)).toBe(200000)
    expect(niceStep(750000)).toBe(1000000)
    const extra = (y, m) => (m === 12 ? [{ id: `d${y}`, templateKey: 'gifts', name: 'Gifts', category: 'Gifts', type: 'Expense', year: y, month: m, amount: -8000 }] : [])
    const s = seasonsRead(L(household({ months: 14, extra })))
    const dec = s.rows[1].cells[11]
    expect(dec.kept).toBeLessThan(0)
    expect(dec.band).toBeLessThan(0)
    for (const r of s.rows) for (const c of r.cells) if (c.kept != null) expect(Math.sign(c.band)).toBe(c.kept < 0 ? -1 : 1)
  })
})

describe('small helpers', () => {
  it('roundToTotal keeps the sum, each part within one of its own rounding', () => {
    const v = [33.4, 33.3, 33.3]
    expect(roundToTotal(v, 100)).toEqual([34, 33, 33])
    expect(roundToTotal([10.5, -2.5, 2], 10).reduce((s, x) => s + x, 0)).toBe(10)
    expect(roundToTotal([1.2, 1.2, 1.2], 3)).toEqual([1, 1, 1])
  })
  it('roundToTotal breaks a tie in the remainders by order: the earlier part takes the extra, and gives one back last', () => {
    expect(roundToTotal([0.5, 0.5, 0.5, 0.5, 0.5], 2)).toEqual([1, 1, 0, 0, 0])
    expect(roundToTotal([1.5, 1.5, 1.5, 1.5, 1.5], 3)).toEqual([1, 1, 1, 0, 0])
  })
  it('dollars rounds half away from zero; names are said in full', () => {
    expect(dollars(150)).toBe(2)
    expect(dollars(-150)).toBe(-2)
    expect(dollars(null)).toBeNull()
    expect(monthName({ y: 2026, m: 3 })).toBe('March 2026')
    expect(spanName([{ y: 2025, m: 2, idx: 1 }, { y: 2026, m: 1, idx: 2 }])).toBe('February 2025 to January 2026')
  })
})
