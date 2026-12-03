import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import {
  median, isEpisodic, accountKindOf, balanceAt, completeMonths, basisWindow,
  billerBaseline, rentalBaseline, baselines, burnRate, minObservedBurn,
  derivedRates, missionMath, projectionSeries, dotLabels, monthsUntil, midx,
  buildProjection, MIN_MONTHS,
} from './projections.js'
import { configureCategories } from './status.js'

// ---------------------------------------------------------------- fixtures

const here = dirname(fileURLToPath(import.meta.url))
const liveDir = resolve(here, '../../live')
const hasLive = existsSync(resolve(liveDir, 'instances.json'))
const live = (f) => JSON.parse(readFileSync(resolve(liveDir, f), 'utf8'))

// The figures these tests check against are one household's real totals, so
// they are not written here. They sit beside the snapshot in the gitignored
// live/expectations.json (shape in README.md), and the tests that need them
// skip themselves when it is missing -- exactly as they do without a snapshot.
const want = hasLive && existsSync(resolve(liveDir, 'expectations.json')) ? live('expectations.json') : null

// Jan 2025 - Jun 2026, the window the spec's validation table is drawn from.
const REF_MONTHS = []
for (let i = midx(2025, 1); i <= midx(2026, 6); i++) {
  REF_MONTHS.push({ y: Math.floor(i / 12), m: (i % 12) + 1 })
}
const win = (months, excludeEpisodic = false) => ({ months, excludeEpisodic })
const near = (actual, expected, pct = 0.01) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) * pct)

// Synthetic ledger helpers -----------------------------------------------------

let seq = 0
const inst = (key, y, m, type, amount, extra = {}) => ({
  id: `${key}_${y}-${String(m).padStart(2, '0')}_${seq++}`,
  templateKey: key, year: y, month: m, type, amount, paid: true, ...extra,
})
const tpl = (key, type, extra = {}) => ({
  key, name: key.toUpperCase(), type, active: true, category: 'Bill',
  frequency: 'monthly', amount: 0, ...extra,
})

// ------------------------------------------------------------------- primitives

describe('primitives', () => {
  it('median ignores an outlier a mean would chase', () => {
    expect(median([100, 100, 100, 100, 5000])).toBe(100)
    expect(median([1, 2, 3, 4])).toBe(2.5)
  })

  it('median of nothing is null, not zero', () => {
    expect(median([])).toBeNull()
    expect(median(null)).toBeNull()
  })

  it('classifies episodic billers', () => {
    expect(isEpisodic(tpl('a', 'Expense', { episodic: true }))).toBe(true)
    expect(isEpisodic(tpl('b', 'Expense', { frequency: 'oneoff' }))).toBe(true)
    expect(isEpisodic(tpl('c', 'Expense', { frequency: 'manual' }))).toBe(true)
    expect(isEpisodic(tpl('d', 'Expense', { frequency: 'annual' }))).toBe(false) // amortized instead
    expect(isEpisodic(tpl('e', 'Expense'))).toBe(false)
  })

  it('infers accountKind from the name only when the field is absent', () => {
    expect(accountKindOf({ name: 'MAIN CHECKING BALANCE' })).toBe('checking')
    expect(accountKindOf({ name: 'RAINY DAY SAVINGS' })).toBe('savings')
    expect(accountKindOf({ name: 'RAINY DAY SAVINGS', accountKind: 'checking' })).toBe('checking')
  })
})

// ------------------------------------------------------- §3.3 validation targets

describe.skipIf(!want)('§3.3 discretionary burn — validation targets', () => {
  const instances = hasLive ? live('instances.json') : []
  const templates = hasLive ? live('templates.json') : []

  it('reproduces the 18-month window totals', () => {
    const r = burnRate(instances, templates, win(REF_MONTHS))
    expect(r.ok).toBe(true)
    expect(r.months).toBe(18)
    near(r.income, want.burn.income)
    near(r.bills, want.burn.bills)
    near(r.balanceStart, want.burn.balanceStart)
    near(r.balanceEnd, want.burn.balanceEnd)
    near(r.untracked, want.burn.untracked)
    near(r.value, want.burn.rate18)
  })

  it('reproduces the trailing 6- and 12-month burn rates', () => {
    near(burnRate(instances, templates, win(REF_MONTHS.slice(-6))).value, want.burn.rate6)
    near(burnRate(instances, templates, win(REF_MONTHS.slice(-12))).value, want.burn.rate12)
  })

  it('computes the plug once across the window, not per month averaged', () => {
    // Per-month plugs swing wildly on this data (bills are logged before the
    // cash leaves), so the two methods must NOT agree -- if they ever did, the
    // whole-window rule would have been quietly lost.
    const perMonth = REF_MONTHS.map((m) => burnRate(instances, templates, win([m])))
    expect(perMonth.every((r) => r.ok === false)).toBe(true) // single months are refused outright
  })

  it('reports episodic totals separately without dropping them from the plug', () => {
    const withFlags = templates.map((t) =>
      new RegExp(want.episodicKeyPattern).test(t.key) ? { ...t, episodic: true } : t)
    const all = burnRate(instances, withFlags, win(REF_MONTHS))
    const minus = burnRate(instances, withFlags, win(REF_MONTHS, true))

    expect(all.episodicIncome).toBeGreaterThan(0)
    near(all.untracked, want.burn.untracked)          // default keeps them in
    expect(minus.untracked).not.toBeCloseTo(all.untracked, 0)
    // Removing episodic income lowers the plug; removing episodic bills raises it.
    near(minus.untracked, all.untracked - all.episodicIncome + Math.abs(all.episodicBills), 0.001)
  })
})

// ---------------------------------------------------- §3.2 ratchet × occupancy

describe.skipIf(!want)('§3.2 rental income — ratchet × occupancy', () => {
  const instances = hasLive ? live('instances.json') : []
  const templates = hasLive ? live('templates.json') : []
  const byCat = (c) => templates.find((t) => t.category === c && t.type === 'Income')

  // { '<rental group>': { rent, value, let } } -- which groups are rentals is
  // household data too, so the test tells the category module, as the app does.
  const expected = want ? want.rentals : {}
  beforeAll(() => {
    configureCategories({ config: { groups: Object.keys(expected).map((name) => ({ name, rental: true })) } })
  })
  afterAll(() => { configureCategories({}) })

  for (const [cat, want] of Object.entries(expected)) {
    it(`${cat}: ratchet $${want.rent} × ${want.let}/18`, () => {
      const r = rentalBaseline(byCat(cat), instances, REF_MONTHS, REF_MONTHS)
      expect(r.currentRent).toBe(want.rent)
      expect(r.letMonths).toBe(want.let)
      expect(r.occMonths).toBe(18)
      near(r.value, want.value)
    })
  }

  it('beats a naive mean, which understates the portfolio', () => {
    const mean = (t) => {
      const rows = instances.filter((i) =>
        i.templateKey === t.key && midx(i.year, i.month) >= midx(2025, 1) && midx(i.year, i.month) <= midx(2026, 6))
      return rows.reduce((s, i) => s + Math.abs(i.amount || 0), 0) / 18
    }
    const cats = Object.keys(expected)
    const naive = cats.reduce((s, c) => s + mean(byCat(c)), 0)
    const ratchet = cats.reduce((s, c) => s + rentalBaseline(byCat(c), instances, REF_MONTHS, REF_MONTHS).value, 0)
    expect(ratchet - naive).toBeGreaterThan(want.naiveGapMin)
  })

  it('a currentOverride beats the historical inference outright', () => {
    const t = { ...byCat(Object.keys(expected)[0]), currentOverride: 1234 }
    const r = rentalBaseline(t, instances, REF_MONTHS, REF_MONTHS)
    expect(r.method).toBe('override')
    expect(r.value).toBe(1234)
  })
})

// ------------------------------------------------------------------- baselines

describe('§3.1 baselines', () => {
  const months = REF_MONTHS.slice(-12)
  const mk = (key, amounts, extra = {}) =>
    amounts.map((a, k) => inst(key, months[k].y, months[k].m, extra.type || 'Expense', a))

  it('uses the median, so one anomalous month does not move it', () => {
    const t = tpl('gas', 'Expense')
    const r = billerBaseline(t, mk('gas', [-100, -100, -100, -100, -100, -4000]), months)
    expect(r.method).toBe('median')
    expect(r.value).toBe(100)
  })

  it('falls back to the latest value under 3 observations, flagged low', () => {
    const t = tpl('new', 'Expense')
    const r = billerBaseline(t, mk('new', [-80, -95]), months)
    expect(r.method).toBe('latest')
    expect(r.confidence).toBe('low')
    expect(r.value).toBe(95)
  })

  it('amortizes an interval bill instead of counting it as monthly', () => {
    const t = tpl('umbrella', 'Expense', { frequency: 'annual' })
    const r = billerBaseline(t, mk('umbrella', [-1200, -1200, -1200]), months)
    expect(r.per).toBe(1200)
    expect(r.value).toBe(100)          // 1200 / 12
  })

  it('scales biweekly pay to 26/12 packets a month', () => {
    const t = tpl('paycheck', 'Income', { frequency: 'biweekly' })
    const r = billerBaseline(t, mk('paycheck', [2000.5, 2000.5, 2000.5], { type: 'Income' }), months)
    expect(r.per).toBe(2000.5)
    near(r.value, 2000.5 * 26 / 12)
  })

  it('says insufficient data rather than zero', () => {
    const r = billerBaseline(tpl('ghost', 'Expense'), [], months)
    expect(r.value).toBeNull()
    expect(r.reason).toMatch(/No recorded amounts/)
  })

  it('excludes episodic billers from the monthly baseline', () => {
    const t = tpl('bonus', 'Income', { episodic: true })
    const r = billerBaseline(t, mk('bonus', [5000, 5000, 5000], { type: 'Income' }), months)
    expect(r.value).toBeNull()
    expect(r.method).toBe('episodic')
  })

  it('ignores one-off extras and refunds when reading the recurring figure', () => {
    const t = tpl('power', 'Expense')
    const rows = [
      ...mk('power', [-120, -120, -120]),
      inst('power', months[3].y, months[3].m, 'Expense', -900, { adhoc: true }),
      inst('power', months[4].y, months[4].m, 'Expense', 300, { isCredit: true }),
    ]
    expect(billerBaseline(t, rows, months).value).toBe(120)
  })

  it('leaves transfers out of both income and bills', () => {
    const templates = [tpl('pay', 'Income'), tpl('rentx', 'Expense'), tpl('save', 'Transfer')]
    const rows = [
      ...mk('pay', [3000, 3000, 3000], { type: 'Income' }),
      ...mk('rentx', [-1000, -1000, -1000]),
      ...months.slice(0, 3).map((m) => inst('save', m.y, m.m, 'Transfer', -500)),
    ]
    const b = baselines(templates, rows, months, months)
    expect(b.income).toBe(3000)
    expect(b.bills).toBe(-1000)
  })
})

// ------------------------------------------------------------------ burn guards

describe('burn rate guards', () => {
  const templates = [tpl('pay', 'Income'), tpl('rentx', 'Expense'), tpl('bal', 'Balance')]
  const ledger = (months) => months.flatMap((m, k) => [
    inst('pay', m.y, m.m, 'Income', 4000),
    inst('rentx', m.y, m.m, 'Expense', -2500),
    inst('bal', m.y, m.m, 'Balance', 1000 + k * 100),
  ])

  it('refuses an empty window', () => {
    expect(burnRate([], templates, win([])).ok).toBe(false)
  })

  it('refuses a single month — there is no delta to take', () => {
    const months = REF_MONTHS.slice(0, 1)
    const r = burnRate(ledger(months), templates, win(months))
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/two complete months/)
  })

  it('never divides by zero months', () => {
    const months = REF_MONTHS.slice(0, 6)
    const r = burnRate(ledger(months), templates, win(months))
    expect(Number.isFinite(r.value)).toBe(true)
    expect(r.months).toBe(6)
    // 6 × (4000 − 2500) = 9000 of flow, balance up 500 ⇒ 8500 untracked
    expect(r.untracked).toBe(8500)
    near(r.value, 8500 / 6)
  })

  it('shrinks inward to months that actually carry a balance', () => {
    const months = REF_MONTHS.slice(0, 6)
    const rows = ledger(months).filter((i) =>
      !(i.type === 'Balance' && (midx(i.year, i.month) === midx(months[0].y, months[0].m) ||
                                 midx(i.year, i.month) === midx(months[5].y, months[5].m))))
    const r = burnRate(rows, templates, win(months))
    expect(r.ok).toBe(true)
    expect(r.months).toBe(4)                      // both ends dropped
    expect(r.from).toEqual(months[1])
    expect(r.to).toEqual(months[4])
  })

  it('handles a window with holes in the middle without inventing months', () => {
    const months = REF_MONTHS.slice(0, 6)
    const rows = ledger(months).filter((i) => midx(i.year, i.month) !== midx(months[2].y, months[2].m))
    const r = burnRate(rows, templates, win(months))
    expect(r.ok).toBe(true)
    expect(r.months).toBe(6)                      // the window is still 6 months long
    expect(r.income).toBe(4000 * 5)               // but only 5 carried any flow
  })

  it('opening a new account mid-window does not read as un-spending', () => {
    // The exact case that happens the first month a savings account is created.
    const months = REF_MONTHS.slice(0, 8)
    const base = ledger(months)
    const before = burnRate(base, templates, win(months))

    const withSavings = [...base, ...months.slice(5).map((m, k) =>
      inst('sav', m.y, m.m, 'Balance', 8000 + k * 100))]
    const after = burnRate(withSavings,
      [...templates, tpl('sav', 'Balance', { accountKind: 'savings' })], win(months))

    // $8,000 appearing at the far end must not move the plug at all.
    expect(after.untracked).toBe(before.untracked)
    expect(after.value).toBe(before.value)
    expect(after.skippedAccounts).toContain('SAV')
    expect(after.accounts).toBe(1)
  })

  it('counts a savings account once it is present at both ends', () => {
    const months = REF_MONTHS.slice(0, 8)
    const tpls = [...templates, tpl('sav', 'Balance', { accountKind: 'savings' })]
    const rows = [...ledger(months), ...months.map((m, k) => inst('sav', m.y, m.m, 'Balance', 8000 + k * 100))]
    const r = burnRate(rows, tpls, win(months))
    expect(r.accounts).toBe(2)
    expect(r.skippedAccounts).toHaveLength(0)
    // Savings climbed $700 alongside checking's $700, so $1,400 less is untracked.
    expect(r.balanceEnd - r.balanceStart).toBe(1400)
  })

  it('a window with no episodic billers is unchanged by the All− basis', () => {
    const months = REF_MONTHS.slice(0, 6)
    const rows = ledger(months)
    const a = burnRate(rows, templates, win(months))
    const b = burnRate(rows, templates, win(months, true))
    expect(b.untracked).toBe(a.untracked)
    expect(b.episodicIncome).toBe(0)
    expect(b.episodicBills).toBe(0)
  })

  it('minObservedBurn rejects windows whose plug is zero or negative', () => {
    const months = REF_MONTHS.slice(0, 8)
    // Balance climbing faster than the flow ⇒ an impossible negative plug.
    const rows = months.flatMap((m, k) => [
      inst('pay', m.y, m.m, 'Income', 1000),
      inst('bal', m.y, m.m, 'Balance', 1000 + k * 5000),
    ])
    const r = minObservedBurn(rows, templates, { y: 2026, m: 7, day: 1 })
    expect(r.value).toBeNull()
    expect(r.reason).toMatch(/No clean six-month window/)
  })
})

// -------------------------------------------------------------- derived rates

describe('derived rates', () => {
  it('capacity and maxPossible', () => {
    const r = derivedRates({ income: 10000, bills: -6000, burn: 2000, committed: 500, minBurn: 1200 })
    expect(r.capacity).toBe(2000)
    expect(r.maxPossible).toBe(2800)
  })

  it('propagates unknowns rather than filling them with zero', () => {
    const r = derivedRates({ income: null, bills: -6000, burn: 2000, committed: 500, minBurn: 1000 })
    expect(r.capacity).toBeNull()
    expect(r.maxPossible).toBeNull()
  })

  it('never lets capacity beat maxPossible', () => {
    // Today's spending is already leaner than anything in the old history.
    const r = derivedRates({ income: 9000, bills: -5000, burn: 1500, committed: 600, minBurn: 1800 })
    expect(r.leanClamped).toBe(true)
    expect(r.lean).toBe(1500)
    expect(r.maxPossible).toBeGreaterThanOrEqual(r.capacity)
  })

  it('leaves the lean figure alone when history really is leaner', () => {
    const r = derivedRates({ income: 10000, bills: -6000, burn: 2000, committed: 500, minBurn: 1200 })
    expect(r.leanClamped).toBe(false)
    expect(r.lean).toBe(1200)
    expect(r.maxPossible).toBeGreaterThan(r.capacity)
  })
})

// ------------------------------------------------------------------- missions

describe('§5 missions', () => {
  const today = { y: 2026, m: 8, day: 4 }
  const rates = { capacity: 2000, maxPossible: 2853, committed: 500 }
  const g = (id, desc, amt, y, m, extra = {}) => ({
    id, description: desc, targetAmount: amt, targetDate: { year: y, month: m },
    checked: true, status: 'active', ...extra,
  })

  it('required per month is (need − savings) / months', () => {
    const r = missionMath([g('a', 'New roof', 12000, 2027, 8)], 4000, rates, 'individual', today)
    expect(r.rows[0].months).toBe(12)
    expect(r.rows[0].required).toBe(round(8000 / 12))
    expect(r.headline).toBe(round(8000 / 12))
  })

  it('cumulative mode makes a later mission carry the earlier one', () => {
    const ms = [g('a', 'Trip', 6000, 2027, 2), g('b', 'Roof', 12000, 2027, 8)]
    const ind = missionMath(ms, 2000, rates, 'individual', today)
    const cum = missionMath(ms, 2000, rates, 'cumulative', today)
    expect(cum.rows[1].cumulativeNeed).toBe(18000)
    expect(cum.rows[1].required).toBeGreaterThan(ind.rows[1].required)
  })

  it('the headline is the largest requirement, not the sum', () => {
    const ms = [g('a', 'Trip', 6000, 2027, 2), g('b', 'Roof', 12000, 2027, 8)]
    const r = missionMath(ms, 2000, rates, 'cumulative', today)
    expect(r.headline).toBe(Math.max(...r.plan.map((x) => x.required)))
  })

  it('excludes an unreachable mission from the headline and counts it', () => {
    const ms = [g('a', 'Trip', 6000, 2027, 8), g('fantasy', 'Private island', 900000, 2027, 2)]
    const r = missionMath(ms, 2000, rates, 'cumulative', today)
    expect(r.unreachable).toHaveLength(1)
    expect(r.unreachable[0].id).toBe('fantasy')
    expect(r.plan).toHaveLength(1)
    // The fantasy would have dominated: 900k/6mo = 150k/mo.
    expect(r.headline).toBeLessThan(1000)
  })

  it('flags reachable-alone but not-affordable-together', () => {
    const ms = [g('a', 'One', 8000, 2026, 11), g('b', 'Two', 8000, 2026, 12)]
    const r = missionMath(ms, 0, rates, 'cumulative', today)
    expect(r.plan).toHaveLength(2)
    expect(r.overCapacity).toBe(true)
  })

  it('ignores unchecked and resolved missions', () => {
    const ms = [
      g('a', 'Trip', 6000, 2027, 2, { checked: false }),
      g('b', 'Done', 6000, 2027, 2, { status: 'achieved' }),
    ]
    expect(missionMath(ms, 1000, rates, 'cumulative', today).checked).toBe(0)
  })

  it('says insufficient data when no savings balance exists', () => {
    const r = missionMath([g('a', 'Trip', 6000, 2027, 2)], null, rates, 'cumulative', today)
    expect(r.headline).toBeNull()
    expect(r.reason).toMatch(/No savings balance/)
  })

  it('returns the same shape with or without a balance', () => {
    // A partial object reads fine in the maths and then explodes in the JSX.
    const ms = [g('a', 'Trip', 6000, 2027, 2)]
    const full = missionMath(ms, 4000, rates, 'cumulative', today)
    const empty = missionMath(ms, null, rates, 'cumulative', today)
    for (const k of ['rows', 'plan', 'unreachable']) {
      expect(Array.isArray(empty[k])).toBe(true)
      expect(Array.isArray(full[k])).toBe(true)
    }
    for (const k of Object.keys(full)) expect(empty).toHaveProperty(k)
  })

  it('never divides by zero for a mission due this month or already past', () => {
    const r = missionMath([g('a', 'Now', 5000, 2026, 8), g('b', 'Past', 5000, 2026, 5)], 1000, rates, 'individual', today)
    expect(r.rows.every((x) => Number.isFinite(x.required))) .toBe(true)
    expect(r.rows.every((x) => x.months >= 1)).toBe(true)
  })

  const round = (n) => Math.round(n * 100) / 100
})

// -------------------------------------------------------------------- the chart

describe('§4 chart series', () => {
  const today = { y: 2026, m: 8, day: 4 }
  const g = (id, amt, y, m) => ({ id, description: id, targetAmount: amt, targetDate: { year: y, month: m } })

  it('rays rise from the current balance at committed and maxPossible', () => {
    const s = projectionSeries({ savings: 5000, committed: 500, maxPossible: 2000, plan: [], horizonMonths: 12, today })
    expect(s[0].green).toBe(5000)
    expect(s[0].red).toBe(5000)
    expect(s[12].green).toBe(11000)
    expect(s[12].red).toBe(29000)
  })

  it('the sawtooth steps down as each mission comes due', () => {
    const plan = [g('a', 3000, 2026, 10), g('b', 6000, 2027, 2)]
    const s = projectionSeries({ savings: 5000, committed: 1000, maxPossible: 2000, plan, horizonMonths: 12, today })
    expect(s[1].saw).toBe(6000)          // before the first mission
    expect(s[2].saw).toBe(4000)          // 5000 + 2000 − 3000
    expect(s[6].saw).toBe(2000)          // 5000 + 6000 − 3000 − 6000
    expect(s[2].green).toBe(7000)        // the boundary itself does not step
  })

  it('drains both missions when two share a month, in one step', () => {
    const plan = [g('a', 3000, 2026, 10), g('b', 2000, 2026, 10)]
    const s = projectionSeries({ savings: 5000, committed: 1000, maxPossible: 2000, plan, horizonMonths: 6, today })
    expect(s[1].saw).toBe(6000)
    expect(s[2].saw).toBe(2000)          // 5000 + 2000 − 5000, both taken at t=2
    expect(s[3].saw).toBe(3000)
  })

  it('returns null rather than a flat line when there is no balance', () => {
    expect(projectionSeries({ savings: null, committed: 500, maxPossible: 2000, plan: [], horizonMonths: 12, today })).toBeNull()
  })

  it('labels dots with the first distinguishing words', () => {
    const l = dotLabels([
      { id: 'a', description: 'Family trip abroad' },
      { id: 'b', description: 'New roof' },
    ])
    expect(l.get('a')).toBe('Family')
    expect(l.get('b')).toBe('New')
  })

  it('extends labels only as far as it takes to disambiguate', () => {
    const l = dotLabels([
      { id: 'a', description: 'New roof on the house' },
      { id: 'b', description: 'New truck' },
    ])
    expect(l.get('a')).toBe('New roof')
    expect(l.get('b')).toBe('New truck')
  })

  it('monthsUntil is month granularity and can be negative', () => {
    expect(monthsUntil({ year: 2027, month: 8 }, { y: 2026, m: 8 })).toBe(12)
    expect(monthsUntil({ year: 2026, month: 5 }, { y: 2026, m: 8 })).toBe(-3)
  })
})

// ---------------------------------------------------------------- the whole lot

describe('buildProjection', () => {
  it('refuses to forecast under six complete months, and says it is unrecoverable', () => {
    const templates = [tpl('pay', 'Income')]
    const rows = REF_MONTHS.slice(0, 3).map((m) => inst('pay', m.y, m.m, 'Income', 4000))
    const r = buildProjection({ templates, instances: rows, missions: [], today: { y: 2025, m: 4, day: 1 } })
    expect(r.ok).toBe(false)
    expect(r.recoverable).toBe(false)
    expect(r.reason).toMatch(new RegExp(`${MIN_MONTHS} complete months`))
  })

  it('marks an empty basis recoverable — the user picked it and must be able to unpick it', () => {
    const templates = [tpl('pay', 'Income')]
    const rows = REF_MONTHS.map((m) => inst('pay', m.y, m.m, 'Income', 4000))
    const today = { y: 2026, m: 8, day: 4 }
    // An anchor with nothing complete after it.
    const r = buildProjection({ templates, instances: rows, missions: [], today,
      basis: 'anchor', anchor: { year: 2026, month: 12 } })
    expect(r.ok).toBe(false)
    expect(r.recoverable).toBe(true)
    expect(r.completeList.length).toBeGreaterThanOrEqual(MIN_MONTHS)  // the way out exists
  })

  it('an anchor basis with no anchor set is recoverable too', () => {
    const templates = [tpl('pay', 'Income')]
    const rows = REF_MONTHS.map((m) => inst('pay', m.y, m.m, 'Income', 4000))
    const r = buildProjection({ templates, instances: rows, missions: [],
      today: { y: 2026, m: 8, day: 4 }, basis: 'anchor' })
    expect(r.ok).toBe(false)
    expect(r.recoverable).toBe(true)
  })

  it.skipIf(!hasLive)('runs end to end on the live ledger', () => {
    const r = buildProjection({
      templates: live('templates.json'), instances: live('instances.json'),
      missions: [], today: { y: 2026, m: 7, day: 1 }, basis: '12m',
    })
    expect(r.ok).toBe(true)
    expect(r.burn.ok).toBe(true)
    expect(r.rates.income).toBeGreaterThan(0)
    expect(r.rates.bills).toBeLessThan(0)
    // No savings account exists in this snapshot: it must say so, not show zero.
    expect(r.hasSavingsAccount).toBe(false)
    expect(r.savings).toBeNull()
    expect(r.missions.headline).toBeNull()
    expect(r.series).toBeNull()
  })
})

// -------------------------------------------------------------- window selection

describe('basis windows', () => {
  const today = { y: 2026, m: 8, day: 4 }
  const rows = REF_MONTHS.map((m) => inst('pay', m.y, m.m, 'Income', 100))
  // plus the current, incomplete month
  rows.push(inst('pay', 2026, 7, 'Income', 100), inst('pay', 2026, 8, 'Income', 100))

  it('excludes the current month — it is still being lived in', () => {
    const all = completeMonths(rows, today)
    expect(all.at(-1)).toEqual({ y: 2026, m: 7 })
  })

  it('12m takes the last twelve complete months', () => {
    const w = basisWindow('12m', rows, today)
    expect(w.months).toHaveLength(12)
    expect(w.months.at(-1)).toEqual({ y: 2026, m: 7 })
  })

  it('All− spans the same months as All but strips episodic from the plug', () => {
    const a = basisWindow('all', rows, today), b = basisWindow('all-', rows, today)
    expect(b.months).toEqual(a.months)
    expect(a.excludeEpisodic).toBe(false)
    expect(b.excludeEpisodic).toBe(true)
  })

  it('an anchor basis starts at the month you set', () => {
    const w = basisWindow('anchor', rows, today, { year: 2026, month: 1 })
    expect(w.months[0]).toEqual({ y: 2026, m: 1 })
  })

  it('an anchor basis with no anchor says so instead of guessing', () => {
    expect(basisWindow('anchor', rows, today).reason).toMatch(/No anchor/)
  })

  it('balanceAt returns null for a month with nothing recorded', () => {
    expect(balanceAt(rows, 2026, 3)).toBeNull()
  })
})
