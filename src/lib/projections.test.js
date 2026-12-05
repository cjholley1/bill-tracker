import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import {
  median, isEpisodic, accountKindOf, balanceAt, balanceOfKeys, completeMonths, basisWindow,
  billerBaseline, rentalBaseline, baselines, burnRate, minObservedBurn,
  derivedRates, missionMath, projectionSeries, dotLabels, monthsUntil, midx,
  buildProjection, buildHistory, applyMissions, planFigures, committedFrom, isRental, MIN_MONTHS,
  currentValueUse, savingsReading,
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

  // The spec's table pairs n months of flows with the balance change across
  // n-1 intervals. burnRate now sums the flows of the first n-1 months, so the
  // table is rebuilt by adding the last month's flows back in: its totals must
  // still come out where the spec says, and its balances are untouched.
  const lastMonthFlows = (months) => {
    const k = months.at(-1)
    let income = 0, bills = 0
    for (const i of instances) {
      if (i.year !== k.y || i.month !== k.m) continue
      if (i.type === 'Income') income += Math.abs(i.amount || 0)
      else if (i.type === 'Expense') bills += i.isCredit ? Math.abs(i.amount || 0) : -Math.abs(i.amount || 0)
    }
    return { income, bills }
  }
  const specTable = (months) => {
    const r = burnRate(instances, templates, win(months))
    const last = lastMonthFlows(months)
    const n = r.months + 1
    const untracked = r.untracked + last.income + last.bills
    return { r, n, income: r.income + last.income, bills: r.bills + last.bills, untracked, rate: untracked / n }
  }

  it('reproduces the 18-month window totals', () => {
    const t = specTable(REF_MONTHS)
    expect(t.r.ok).toBe(true)
    expect(t.r.months).toBe(17)                     // 18 balances bound 17 months of flows
    near(t.income, want.burn.income)
    near(t.bills, want.burn.bills)
    near(t.r.balanceStart, want.burn.balanceStart)
    near(t.r.balanceEnd, want.burn.balanceEnd)
    near(t.untracked, want.burn.untracked)
    near(t.rate, want.burn.rate18)
  })

  it('reproduces the trailing 6- and 12-month burn rates', () => {
    near(specTable(REF_MONTHS.slice(-6)).rate, want.burn.rate6)
    near(specTable(REF_MONTHS.slice(-12)).rate, want.burn.rate12)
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
    near(specTable(REF_MONTHS).untracked, want.burn.untracked)   // default keeps them in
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

// ------------------------------------------------- the current value you entered

describe('a current value entered on a bill is the amount of one payment', () => {
  const bill = (o) => ({ key: 'cover', name: 'Cover', type: 'Expense', category: 'Bill', active: true, ...o })
  const months = [{ y: 2026, m: 10 }, { y: 2026, m: 11 }]
  it('a monthly bill, or one with no frequency stored, counts it as typed', () => {
    expect(billerBaseline(bill({ currentOverride: 120 }), [], months).value).toBe(120)
    expect(billerBaseline(bill({ frequency: 'monthly', currentOverride: 120 }), [], months).value).toBe(120)
  })
  it('a six-month premium counts a sixth of itself a month, an annual one a twelfth', () => {
    const half = billerBaseline(bill({ frequency: 'semiannual', currentOverride: 900 }), [], months)
    expect(half.value).toBe(150)
    expect(half.method).toBe('override')
    expect(billerBaseline(bill({ frequency: 'annual', currentOverride: 600 }), [], months).value).toBe(50)
    expect(billerBaseline(bill({ frequency: 'quarterly', currentOverride: 300 }), [], months).value).toBe(100)
  })
  it('pay every two weeks counts 26 packets a year, twice a month counts two', () => {
    expect(billerBaseline(bill({ type: 'Income', frequency: 'biweekly', currentOverride: 1200 }), [], months).value).toBe(2600)
    expect(billerBaseline(bill({ frequency: 'semimonthly', currentOverride: 75 }), [], months).value).toBe(150)
  })
  it('a negative figure, a zero and a schedule with no rate are handled as before', () => {
    expect(billerBaseline(bill({ frequency: 'semiannual', currentOverride: -900 }), [], months).value).toBe(150)
    expect(billerBaseline(bill({ frequency: 'annual', currentOverride: 0 }), [], months).value).toBe(0)
    expect(billerBaseline(bill({ frequency: 'manual', currentOverride: 80 }), [], months).value).toBe(80)
    expect(billerBaseline(bill({ frequency: 'annual', currentOverride: null }), [], months).method).not.toBe('override')
  })
})

describe('what the bill sheet says about the current value is what the maths does with it', () => {
  // Every kind of bill: type x rental or not x schedule x One-off x usual amount.
  const RATE = { monthly: 1, biweekly: 26 / 12, semimonthly: 2, quarterly: 1 / 3, semiannual: 1 / 6, annual: 1 / 12 }
  const months = [6, 7, 8, 9, 10, 11].map((m) => ({ y: 2026, m }))
  const cases = []
  // A bill or a transfer filed under a rental property is not rent: only Income there is.
  for (const [type, category] of [['Expense', 'Bill'], ['Income', 'Income'], ['Income', 'Elm Street'], ['Transfer', 'Transfer'],
    ['Expense', 'Elm Street'], ['Transfer', 'Elm Street']])
    for (const frequency of [undefined, 'monthly', 'biweekly', 'semimonthly', 'quarterly', 'semiannual', 'annual', 'manual', 'oneoff', 'weekly'])
    for (const savingsContribution of type === 'Transfer' ? [true, false] : [undefined])
      for (const episodic of [false, true, undefined])
        for (const amount of [0, -200, 200, null, undefined])
          cases.push({ key: 'k', name: 'K', active: true, type, category, frequency, episodic, amount, savingsContribution })
  // Two ledgers: nothing recorded yet, and six months of this bill paid at 100. A rule that only
  // shows once a bill has history (or only without it) has to hold on both.
  const history = (t) => months.map(({ y, m }) => ({ id: `k_${y}-${m}`, templateKey: 'k', name: 'K', year: y, month: m,
    type: t.type, category: t.category, amount: t.type === 'Income' ? 100 : -100, paid: true, dueDay: 5 }))
  const ledgers = (t) => [[], history(t)]
  // What the forecast counts for the bill: its recurring income or bills figure, or its committed transfer.
  const counted = (t, rows) => (t.type === 'Transfer'
    ? committedFrom([t], rows, months).value
    : Math.abs(baselines([t], rows, months, months)[t.type === 'Income' ? 'income' : 'bills'])) ?? 0
  beforeAll(() => configureCategories({ config: { groups: [{ name: 'Elm Street', rental: true }] } }))
  afterAll(() => configureCategories({}))

  it('for every kind of bill, the answer the sheet words itself from matches the effect of typing a value', () => {
    for (const t of cases) for (const rows of ledgers(t)) for (const typed of [900, 0]) {
      const use = currentValueUse(t)
      const without = counted(t, rows), withValue = counted({ ...t, currentOverride: typed }, rows)
      const tag = JSON.stringify({ ...t, typed, history: rows.length })
      if (use === 'oneoff' || use === 'amount' || use === 'unmarked') expect(withValue, tag).toBe(without) // "not used" is true
      else if (use === 'month') expect(withValue, tag).toBe(typed)                                  // counted as typed, a typed 0 included
      else expect(withValue, tag).toBeCloseTo(typed * RATE[t.frequency], 2)                         // turned monthly by the schedule
      if (use === 'payment') expect(RATE[t.frequency] ?? 1, tag).not.toBe(1)
    }
  })
  it('and the reason it gives is the branch the maths took, read from the maths itself', () => {
    for (const t of cases) for (const rows of ledgers(t)) {
      const v = { ...t, currentOverride: 900 }
      const tag = JSON.stringify({ ...t, history: rows.length })
      // Which branch the forecast takes for this bill, without asking currentValueUse.
      let branch
      if (t.type === 'Transfer') {
        const c = committedFrom([v], rows, months)
        if (!c.rows.length) branch = 'unmarked'
        else if (/^stated on the biller/.test(c.rows[0].how)) {
          branch = 'amount'
          expect(c.value, tag).toBeCloseTo(-t.amount * (RATE[t.frequency] ?? 1), 2)   // a minus stored is money into savings
        } else branch = c.value === 900 ? 'month' : 'payment'
      } else {
        const b = baselines([v], rows, months, months).rows[0]
        branch = b.method === 'episodic' ? 'oneoff' : b.method === 'override' ? (b.value === 900 ? 'month' : 'payment') : b.method
      }
      expect(currentValueUse(t), tag).toBe(branch)
    }
  })
  it('rent is always the monthly rent, a one-off is left out, and only the marked transfer commits', () => {
    const rent = { type: 'Income', category: 'Elm Street', frequency: 'quarterly' }
    expect(currentValueUse(rent)).toBe('month')
    expect(currentValueUse({ ...rent, episodic: true })).toBe('month')           // One-off does not reach rent
    expect(currentValueUse({ type: 'Expense', category: 'Bill', frequency: 'annual' })).toBe('payment')
    expect(currentValueUse({ type: 'Expense', category: 'Bill', frequency: 'annual', episodic: true })).toBe('oneoff')
    const marked = { type: 'Transfer', category: 'Transfer', savingsContribution: true }
    expect(currentValueUse({ ...marked, amount: -200 })).toBe('amount')
    expect(currentValueUse({ ...marked, amount: -200, episodic: true })).toBe('amount')
    expect(currentValueUse({ ...marked, amount: 0, frequency: 'biweekly' })).toBe('payment')
    expect(currentValueUse({ ...marked, amount: 0 })).toBe('month')
    expect(currentValueUse({ type: 'Transfer', category: 'Transfer', amount: -200 })).toBe('unmarked')
    expect(currentValueUse({ type: 'Transfer', category: 'Transfer', amount: 0 })).toBe('unmarked')
  })
  it('a one-off stays out of the forecast even with a current value typed on it', () => {
    const r = billerBaseline({ key: 'refund', name: 'Refund', type: 'Income', category: 'Income', active: true, episodic: true, currentOverride: 900 }, [], months)
    expect(r.value).toBeNull()
    expect(r.method).toBe('episodic')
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
      ...mk('power', Array(12).fill(-120)),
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
    // Six balances bound five months: 5 × (4000 − 2500) = 7500 of flow, balance
    // up 500 ⇒ 7000 untracked, 1400 a month.
    expect(r.months).toBe(5)
    expect(r.untracked).toBe(7000)
    near(r.value, 1400)
  })

  it('shrinks inward to months that actually carry a balance', () => {
    const months = REF_MONTHS.slice(0, 6)
    const rows = ledger(months).filter((i) =>
      !(i.type === 'Balance' && (midx(i.year, i.month) === midx(months[0].y, months[0].m) ||
                                 midx(i.year, i.month) === midx(months[5].y, months[5].m))))
    const r = burnRate(rows, templates, win(months))
    expect(r.ok).toBe(true)
    expect(r.months).toBe(3)                      // both ends dropped: four balances, three months of flow
    expect(r.from).toEqual(months[1])
    expect(r.flowTo).toEqual(months[3])
    expect(r.to).toEqual(months[4])
  })

  it('handles a window with holes in the middle without inventing months', () => {
    const months = REF_MONTHS.slice(0, 6)
    const rows = ledger(months).filter((i) => midx(i.year, i.month) !== midx(months[2].y, months[2].m))
    const r = burnRate(rows, templates, win(months))
    expect(r.ok).toBe(true)
    expect(r.months).toBe(5)                      // six balances, five months of flow
    expect(r.income).toBe(4000 * 4)               // and the hole carried none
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

// ------------------------------------------- one convention for the plug (S15)

describe('burn rate: flows and balances cover the same months', () => {
  // Balances are where the money stood at the start of each month, so n of them
  // bound n-1 months of flow. Summing n months of flow against that change
  // charged every window one extra month's saving to "everyday spending".
  const templates = [tpl('pay', 'Income'), tpl('rentx', 'Expense'), tpl('bal', 'Balance')]
  const ledger = (months, climb, lastIncome = 4000) => months.flatMap((m, k) => [
    inst('pay', m.y, m.m, 'Income', k === months.length - 1 ? lastIncome : 4000),
    inst('rentx', m.y, m.m, 'Expense', -2000),
    inst('bal', m.y, m.m, 'Balance', 1000 + k * climb),
  ])

  it('a household that spends nothing beyond its bills reads as zero on 3, 6 and 12 months', () => {
    for (const n of [3, 6, 12]) {
      const months = REF_MONTHS.slice(-n)
      const r = burnRate(ledger(months, 2000), templates, win(months))
      expect(r.months).toBe(n - 1)
      expect(r.untracked).toBe(0)
      expect(r.value).toBe(0)
    }
  })

  it('steady everyday spending reads the same whichever basis is chosen', () => {
    for (const n of [3, 6, 12, 18]) {
      const months = REF_MONTHS.slice(-n)
      // 4000 in, 2000 out, balance up 1000 a month ⇒ 1000 a month untracked.
      expect(burnRate(ledger(months, 1000), templates, win(months)).value).toBe(1000)
    }
  })

  it("the last month's flows are outside the balances' span and do not move the figure", () => {
    const months = REF_MONTHS.slice(-6)
    const a = burnRate(ledger(months, 1000), templates, win(months))
    const b = burnRate(ledger(months, 1000, 99000), templates, win(months))
    expect(b.value).toBe(a.value)
  })

  it('a rolling stretch of six months of spending needs seven balances', () => {
    const months = REF_MONTHS.slice(0, 7)
    const r = minObservedBurn(ledger(months, 1000), templates, { y: 2026, m: 7, day: 1 })
    expect(r.n).toBe(1)
    expect(r.value).toBe(1000)
    // Six months of history is only five intervals: not a stretch yet.
    const short = REF_MONTHS.slice(0, 6)
    expect(minObservedBurn(ledger(short, 1000), templates, { y: 2026, m: 7, day: 1 }).value).toBeNull()
  })
})

// ------------------------------- saving into an account opened mid-window (S22)

describe('burn rate: contributions into a savings account that is left out', () => {
  const templates = [
    tpl('pay', 'Income'), tpl('rentx', 'Expense'), tpl('bal', 'Balance'),
    tpl('save', 'Transfer'), tpl('sav', 'Balance', { accountKind: 'savings' }),
  ]
  const OPEN = 6                       // savings first appears at month index 6
  // True everyday spending is 1500 a month. Checking takes the contribution too.
  const build = ({ contribute = (k) => k >= OPEN, grow = 1000, savingsKind = 'savings', months = REF_MONTHS.slice(0, 12) } = {}) => {
    const rows = []
    let checking = 20000, savings = 1000
    months.forEach((m, k) => {
      rows.push(inst('pay', m.y, m.m, 'Income', 4000), inst('rentx', m.y, m.m, 'Expense', -2000),
        inst('bal', m.y, m.m, 'Balance', checking))
      if (k >= OPEN) rows.push(inst('sav', m.y, m.m, 'Balance', savings))
      const sent = contribute(k) ? 1000 : 0
      if (sent) rows.push(inst('save', m.y, m.m, 'Transfer', -sent))
      checking += 4000 - 2000 - 1500 - sent
      if (k >= OPEN) savings += k >= OPEN ? grow : 0
    })
    const tpls = templates.map((t) => (t.key === 'sav' ? { ...t, accountKind: savingsKind } : t))
    return { rows, tpls, months }
  }

  it('saving $1,000 a month into a new account does not read as everyday spending', () => {
    const { rows, tpls, months } = build()
    const r = burnRate(rows, tpls, win(months))
    expect(r.skippedAccounts).toContain('SAV')
    expect(r.movedToNewAccounts).toBe(5000)            // months 6..10; month 11 is outside the span
    expect(r.value).toBe(1500)
  })

  it('transfers made well before the account existed are not taken out', () => {
    const { rows, tpls, months } = build({ contribute: () => true })
    const r = burnRate(rows, tpls, win(months))
    // The month before it appears holds its opening deposit (1000, now taken out)
    // and the five earlier ones went somewhere else, so they stay in the plug.
    expect(r.movedToNewAccounts).toBe(6000)
    expect(r.untracked).toBe(16500 + 5000)             // 11 × 1500 spending + 5 earlier transfers
  })

  it('never takes out more than the account has actually gained', () => {
    const { rows, tpls, months } = build({ grow: 400 })   // 5 × 400 = 2000 gained, 5000 transferred
    const r = burnRate(rows, tpls, win(months))
    expect(r.movedToNewAccounts).toBe(2000)
  })

  describe('the opening deposit (S22)', () => {
    // True spend is 1500 a month. 5000 is transferred in July, so the savings
    // account's first balance, on 1 Aug, already holds it: 5000, then 500 a month.
    const tpls = [
      tpl('pay', 'Income'), tpl('rentx', 'Expense'), tpl('bal', 'Balance'),
      tpl('save', 'Transfer'), tpl('sav', 'Balance', { accountKind: 'savings' }),
    ]
    const OPEN = 7                                  // Aug 2025 (REF_MONTHS index)
    const build2 = ({ firstBalance = 5000, deposit = 5000 } = {}) => {
      const months = REF_MONTHS.slice(0, 12)
      const rows = []
      let checking = 40000, savings = firstBalance
      months.forEach((m, k) => {
        rows.push(inst('pay', m.y, m.m, 'Income', 4000), inst('rentx', m.y, m.m, 'Expense', -2000),
          inst('bal', m.y, m.m, 'Balance', checking))
        if (k >= OPEN) rows.push(inst('sav', m.y, m.m, 'Balance', savings))
        const sent = k === OPEN - 1 ? deposit : k >= OPEN ? 500 : 0
        if (sent) rows.push(inst('save', m.y, m.m, 'Transfer', -sent))
        checking += 4000 - 2000 - 1500 - sent
        if (k >= OPEN) savings += 500
      })
      return { rows, months }
    }

    it('does not leave the opening deposit in everyday spending, on a 12m window', () => {
      const { rows, months } = build2()
      const r = burnRate(rows, tpls, win(months))
      expect(r.skippedAccounts).toContain('SAV')
      expect(r.movedToNewAccounts).toBe(5000 + 4 * 500)
      expect(r.value).toBe(1500)
    })

    it('nor on a 6m window that starts before the account does', () => {
      const { rows, months } = build2()
      const r = burnRate(rows, tpls, win(months.slice(-6)))
      expect(r.value).toBe(1500)
    })

    // Transfers read in their direction (a negative stored figure is money INTO
    // savings), and a stretch that took out more than it put in moved nothing in.
    // `moves[k]` are the stored transfer rows of month k; `bal[k - OPEN]` the
    // savings balance as month k begins. Nothing else changes between the cases.
    const build3 = (moves, bal) => {
      const months = REF_MONTHS.slice(0, 12)
      const rows = []
      let checking = 40000
      months.forEach((m, k) => {
        rows.push(inst('pay', m.y, m.m, 'Income', 4000), inst('rentx', m.y, m.m, 'Expense', -2000),
          inst('bal', m.y, m.m, 'Balance', checking))
        if (k >= OPEN) rows.push(inst('sav', m.y, m.m, 'Balance', bal[k - OPEN]))
        ;(moves[k] || []).forEach((a, j) => rows.push(inst('save', m.y, m.m, 'Transfer', a, { id: `save-${k}-${j}` })))
        checking += 4000 - 2000 - 1500 + (moves[k] || []).reduce((s, a) => s + a, 0)
      })
      return burnRate(rows, tpls, win(months))
    }
    const flat = (v) => Array(5).fill(v)

    it('the opening month counts what went in less what came back out', () => {
      // 5000 in and 2000 back out the month before the account appears: 3000 moved
      // in, under its 8000 opening balance. Read by size it would be 7000.
      const r = build3({ [OPEN - 1]: [-5000, 2000] }, flat(8000))
      expect(r.movedToNewAccounts).toBe(3000)
    })

    it('an opening month that only took money out moved nothing in', () => {
      // Read without the floor this would be -2000, and by size +2000; either
      // would move everyday spending by money that never went into savings.
      const r = build3({ [OPEN - 1]: [2000] }, flat(8000))
      expect(r.movedToNewAccounts).toBe(0)
      // so everyday spending is read from the balances alone, as with no transfer at all
      const none = build3({}, flat(8000))
      near(r.untracked, none.untracked - 2000)        // the 2000 came back into checking
    })

    it('months after it appears that took out more than they put in moved nothing in', () => {
      // 1000 in, then 3000 out; the account still ends 3000 up (from elsewhere).
      // In direction: -2000, floored to 0. Unfloored: -2000. By size: 4000, capped at 3000.
      const r = build3({ [OPEN]: [-1000], [OPEN + 1]: [3000] }, [8000, 9000, 6000, 11000, 11000])
      expect(r.movedToNewAccounts).toBe(0)
    })

    it('nor when the first row is $0, so the account first shows a month later', () => {
      // An account opened empty: Aug holds a $0 row (not a recorded balance), Aug's
      // 500 lands on 1 Sep, so Sep's 500 is the first balance and holds it.
      const { rows, months } = build2({ firstBalance: 0, deposit: 0 })
      const r = burnRate(rows, tpls, win(months))
      expect(r.movedToNewAccounts).toBe(500 + 3 * 500)
      expect(r.value).toBe(1500)
    })
  })

  it('only a savings account is treated as the destination of a contribution', () => {
    const { rows, tpls, months } = build({ savingsKind: 'checking' })
    const r = burnRate(rows, tpls, win(months))
    expect(r.movedToNewAccounts).toBe(0)
    near(r.value, (11 * 1500 + 5000) / 11)             // nothing says where the money went
  })

  it('an account recorded at both ends needs no adjustment, as before', () => {
    const { rows, tpls, months } = build()
    const late = months.slice(OPEN)
    const r = burnRate(rows, tpls, win(late))          // inside the window both accounts are there
    expect(r.skippedAccounts).toHaveLength(0)
    expect(r.movedToNewAccounts).toBe(0)
    expect(r.value).toBe(1500)
  })
})

// ------------------------- sparse bills counted by how often they show up (D1/S71)

describe('baselines: a monthly bill is counted by how often it appears', () => {
  const months = REF_MONTHS.slice(-12)
  // Every app-created bill has a row in every month since it was made, with $0
  // where nothing was recorded. A steady bill makes every month "recorded".
  const slot = (key, amounts, type = 'Expense', from = 0) =>
    amounts.map((a, k) => inst(key, months[from + k].y, months[from + k].m, type, a))
  const steady = slot('rentx', Array(12).fill(-1500))
  const sparse = (at, amount, type = 'Expense') =>
    slot('x', months.map((_, k) => (at.includes(k) ? amount : 0)), type)

  it('a $900 premium seen once in twelve months counts as $75 a month, not $900', () => {
    const r = billerBaseline(tpl('insure', 'Expense', { key: 'x' }), [...steady, ...sparse([4], -900)], months)
    expect(r.value).toBe(75)
    expect([r.appeared, r.of]).toEqual([1, 12])
    expect(r.confidence).toBe('low')
    expect(r.detail).toMatch(/1 of 12 months/)
  })

  it('a refund that lands in four of twelve months counts a third of its usual amount', () => {
    const r = billerBaseline(tpl('refund', 'Income', { key: 'x' }), [...steady, ...sparse([1, 5, 8, 10], 1600, 'Income')], months)
    expect(r.method).toBe('average')
    near(r.value, 1600 / 3)
    expect(r.confidence).toBe('low')
  })

  describe('a sparse line is forecast at what it actually averaged (S71)', () => {
    const refund = tpl('refund', 'Income', { key: 'x' })
    // A row (the app's $0 placeholder) in every month, real amounts in some.
    const ledger = (at) => months.map((m, k) =>
      inst('x', m.y, m.m, 'Income', k in at ? at[k] : 0))
    const base = (at, order = (x) => x) => billerBaseline(refund, [...steady, ...order(ledger(at))], months)

    it('19,000 then 500 and 500 then 19,000 both average 1,625 over 12 months', () => {
      const a = base({ 2: 19000, 8: 500 })
      const b = base({ 2: 500, 8: 19000 })
      const c = base({ 2: 19000, 8: 500 }, (rows) => [...rows].reverse())   // listed newest first
      expect([a.value, b.value, c.value]).toEqual([1625, 1625, 1625])
      expect(a.method).toBe('average')
      expect([a.appeared, a.of]).toEqual([2, 12])
    })

    it('three or more uneven amounts are summed, not replaced by their median', () => {
      // 100, 100, 100 and 4000 in four of twelve months: 4300 / 12, not 100 x 1/3.
      const r = base({ 1: 100, 4: 100, 7: 100, 10: 4000 })
      near(r.value, 4300 / 12)
      expect(r.method).toBe('average')
    })

    it('the boundary: under half the eligible months is sparse, half or more keeps its usual amount', () => {
      // 5 of 12 months: sparse, so the lump counts in full.
      const five = base({ 0: 100, 2: 100, 4: 100, 6: 100, 8: 2000 })
      expect(five.method).toBe('average')
      near(five.value, 2400 / 12)
      // 6 of 12 months: regular enough to have a usual amount, as before.
      const six = base({ 0: 100, 2: 100, 4: 100, 6: 100, 8: 100, 10: 2000 })
      expect(six.method).toBe('median')
      near(six.value, 100 * 6 / 12)
    })

    it('a regular line with under three amounts takes its most recent month, whatever order the rows come in', () => {
      const bill = tpl('gas', 'Expense', { key: 'x' })
      const early = inst('x', months[10].y, months[10].m, 'Expense', -100)
      const late = inst('x', months[11].y, months[11].m, 'Expense', -120)
      const rentx = months.slice(10).map((m) => inst('rentx', m.y, m.m, 'Expense', -1500))
      expect(billerBaseline(bill, [...rentx, early, late], months).value).toBe(120)
      expect(billerBaseline(bill, [...rentx, late, early], months).value).toBe(120)
    })
  })

  it('a bill present every month is exactly what it was', () => {
    const r = billerBaseline(tpl('gas', 'Expense', { key: 'x' }), [...steady, ...slot('x', Array(12).fill(-100))], months)
    expect(r.value).toBe(100)
    expect(r.confidence).toBe('ok')
  })

  it('a bill that missed a month is a little below its usual amount, not equal to it', () => {
    const amounts = Array(12).fill(-100); amounts[7] = 0
    const r = billerBaseline(tpl('gas', 'Expense', { key: 'x' }), [...steady, ...slot('x', amounts)], months)
    near(r.value, 100 * 11 / 12)
  })

  it('a bill created part-way through is not diluted by the months before it existed', () => {
    const r = billerBaseline(tpl('new', 'Expense', { key: 'x' }), [...steady, ...slot('x', [-50, -50, -50, -50], 'Expense', 8)], months)
    expect(r.value).toBe(50)
  })

  it('months in which nothing at all was recorded do not count against a bill', () => {
    const first8 = months.slice(0, 8)
    const rows = [
      ...first8.map((m) => inst('rentx', m.y, m.m, 'Expense', -1500)),
      ...first8.map((m) => inst('x', m.y, m.m, 'Expense', -100)),
      ...months.slice(8).map((m) => inst('x', m.y, m.m, 'Expense', 0)),      // placeholders only
    ]
    expect(billerBaseline(tpl('gas', 'Expense', { key: 'x' }), rows, months).value).toBe(100)
  })

  it('a declared interval is spread by its rate and not scaled a second time', () => {
    const t = tpl('water', 'Expense', { key: 'x', frequency: 'quarterly' })
    const r = billerBaseline(t, [...steady, ...sparse([1, 4, 7, 10], -300)], months)
    expect(r.value).toBe(100)
    expect(r.share).toBe(1)
  })

  it('a marked contribution with no usual amount commits $0, whatever went through: history never sets it', () => {
    const t = tpl('save', 'Transfer', { key: 'x', savingsContribution: true })
    const rows = [...steady, ...sparse([9, 10, 11], -500, 'Transfer')]
    const c = committedFrom([t], rows, months)
    expect(c.value).toBe(0)
    expect(c.rows[0].how).toMatch(/no usual amount/)
  })

  it('flows into capacity: a lone refund no longer swamps the forecast', () => {
    const templates = [tpl('rentx', 'Expense'), tpl('refund', 'Income', { key: 'x' })]
    const b = baselines(templates, [...steady, ...sparse([3], 19000, 'Income')], months, months)
    near(b.income, 19000 / 12)           // was 19000 a month
  })
})

// --------------------------------------- a stated contribution's rate (S28)

describe('committed: a stated amount follows the biller frequency', () => {
  it('a biweekly $250 contribution is 26/12 × $250 a month', () => {
    const t = tpl('save', 'Transfer', { amount: -250, frequency: 'biweekly', savingsContribution: true })
    near(committedFrom([t], [], []).value, 250 * 26 / 12, 0.0001)
  })

  it('a twice-a-month and a quarterly contribution too, and monthly is untouched', () => {
    const rows = [
      tpl('a', 'Transfer', { amount: -100, frequency: 'semimonthly', savingsContribution: true }),
      tpl('b', 'Transfer', { amount: -300, frequency: 'quarterly', savingsContribution: true }),
      tpl('c', 'Transfer', { amount: -50, savingsContribution: true }),
    ]
    expect(committedFrom(rows, [], []).value).toBe(200 + 100 + 50)
  })
})

// ------------------------------- "at your leanest" windows are real calendar spans (S32)

describe('minObservedBurn: a stretch is consecutive calendar months', () => {
  const templates = [tpl('pay', 'Income'), tpl('rentx', 'Expense'), tpl('bal', 'Balance')]
  const rows = (months) => months.flatMap((m, k) => [
    inst('pay', m.y, m.m, 'Income', 4000), inst('rentx', m.y, m.m, 'Expense', -2000),
    inst('bal', m.y, m.m, 'Balance', 1000 + k * 1000),
  ])
  const span = (from, to) => {
    const out = []
    for (let i = midx(...from); i <= midx(...to); i++) out.push({ y: Math.floor(i / 12), m: (i % 12) + 1 })
    return out
  }

  it('does not score a stretch that spans a gap in the ledger', () => {
    // Four months, then nothing for a year, then four more: eight months of
    // data, but no seven of them are consecutive.
    const months = [...span([2024, 1], [2024, 4]), ...span([2025, 6], [2025, 9])]
    const r = minObservedBurn(rows(months), templates, { y: 2026, m: 1, day: 1 })
    expect(r.value).toBeNull()
  })

  it('scores the stretches either side of a gap and none across it', () => {
    const months = [...span([2023, 1], [2023, 8]), ...span([2024, 3], [2024, 9])]
    const r = minObservedBurn(rows(months), templates, { y: 2026, m: 1, day: 1 })
    expect(r.n).toBe(2 + 1)              // 2023: 8 months → 2 stretches; 2024: 7 months → 1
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
    // Whether a savings account exists is the household's business; what must
    // hold either way is that the screen says so instead of showing a zero.
    const hasSavings = live('templates.json').some((t) => t.type === 'Balance' && accountKindOf(t) === 'savings')
    expect(r.hasSavingsAccount).toBe(hasSavings)
    if (!r.hasSavingsAccount) {
      expect(r.savings).toBeNull()
      expect(r.series).toBeNull()
    }
    expect(r.missions.headline).toBeNull()     // no missions were passed in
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

  it('an overdrawn account counts against the balance total', () => {
    const over = [
      { type: 'Balance', templateKey: 'chk', year: 2026, month: 5, amount: -250 },
      { type: 'Balance', templateKey: 'sav', year: 2026, month: 5, amount: 1000 },
    ]
    expect(balanceAt(over, 2026, 5)).toBe(750)
    expect(balanceAt(over, 2026, 5, 'checking', new Map([['chk', 'checking'], ['sav', 'savings']]))).toBe(-250)
    expect(balanceOfKeys(over, 2026, 5, new Set(['chk', 'sav']))).toBe(750)
  })

  it('balanceAt returns null for a month with nothing recorded', () => {
    expect(balanceAt(rows, 2026, 3)).toBeNull()
  })
})

// -------------------------- rental income reflects what happened (S23, S26, S18)

// n consecutive months from y-m.
const span = (y, m, n) => Array.from({ length: n }, (_, k) => {
  const x = midx(y, m) + k
  return { y: Math.floor(x / 12), m: (x % 12) + 1 }
})
const round = (n) => Math.round(n * 100) / 100

describe('rental occupancy: a month with no row is an empty month', () => {
  // Synthetic unit. The spreadsheet import skipped zero and blank cells, so the
  // vacancies before the app have no rows at all.
  const unit = tpl('unit-a', 'Income', { category: 'UNIT-A' })
  const rent = (months, amt = 1000, extra = {}) => months.map(({ y, m }) => inst('unit-a', y, m, 'Income', amt, extra))

  it('counts the calendar months, not the rows that happen to exist', () => {
    const all = span(2023, 1, 36)            // Jan 2023 .. Dec 2025
    // Let all of 2025 and the first 8 months of 2023; vacant (no row) the rest.
    const rows = rent([...span(2023, 1, 8), ...span(2025, 1, 12)])
    const r = rentalBaseline(unit, rows, all.slice(-12), all)
    expect(r.letMonths).toBe(20)
    expect(r.occMonths).toBe(36)
    expect(r.value).toBe(round(1000 * 20 / 36))
  })

  it('does not count months before the unit has any record', () => {
    const all = span(2023, 1, 36)
    const rows = rent(span(2024, 7, 18))      // first row Jul 2024
    const r = rentalBaseline(unit, rows, all.slice(-12), all)
    expect(r.occMonths).toBe(18)
    expect(r.value).toBe(1000)
  })

  it('a month nothing at all was recorded in is a hole in the data, not a vacancy', () => {
    const all = span(2024, 1, 12).filter((x) => x.m !== 5)   // no instances anywhere in May
    const r = rentalBaseline(unit, rent(all), all.slice(-6), all)
    expect(r.occMonths).toBe(11)
    expect(r.occupancy).toBe(1)
  })

  it('the old row count would have read this unit as fully let', () => {
    // 6 let rows and nothing else, over a 12 month history: half the time let.
    const all = span(2025, 1, 12)
    const r = rentalBaseline(unit, rent(span(2025, 1, 6)), all, all)
    expect(r.occupancy).toBe(0.5)
    expect(r.value).toBe(500)
  })
})

describe('rental ratchet: the last three payments, whatever the basis', () => {
  const unit = tpl('unit-b', 'Income', { category: 'UNIT-B' })
  const all = span(2025, 1, 18)               // Jan 2025 .. Jun 2026
  // Let at 900 then 1000 through Dec 2025; empty (recorded $0) since.
  const rows = [
    ...span(2025, 1, 6).map(({ y, m }) => inst('unit-b', y, m, 'Income', 900)),
    ...span(2025, 7, 6).map(({ y, m }) => inst('unit-b', y, m, 'Income', 1000)),
    ...span(2026, 1, 6).map(({ y, m }) => inst('unit-b', y, m, 'Income', 0)),
  ]

  it('a unit empty for the whole of a 3m or 6m basis still has a rent', () => {
    for (const n of [3, 6]) {
      const r = rentalBaseline(unit, rows, all.slice(-n), all)
      expect(r.method).toBe('ratchet')
      expect(r.currentRent).toBe(1000)
      expect(r.value).toBe(round(1000 * 12 / 18))
    }
  })

  it('gives the same rent and occupancy on every basis', () => {
    const vals = [3, 6, 12, 18].map((n) => rentalBaseline(unit, rows, all.slice(-n), all).value)
    expect(new Set(vals).size).toBe(1)
  })

  it('says when the last rent is older than the basis', () => {
    const r = rentalBaseline(unit, rows, all.slice(-3), all)
    expect(r.detail).toContain('last rent received 2025-12')
  })

  it('is not left out of income or listed as unresolved', () => {
    configureCategories({ config: { groups: [{ name: 'UNIT-B', rental: true }] } })
    try {
      const b = baselines([unit], rows, all.slice(-3), all)
      expect(b.unresolved).toEqual([])
      expect(b.income).toBeCloseTo(round(1000 * 12 / 18), 2)
    } finally { configureCategories({}) }
  })

  it('a rent filled in for a month still to come is not a payment', () => {
    // A forecast row for a month beyond the closed ones, at a much higher rent.
    const withFuture = [...rows, inst('unit-b', 2026, 8, 'Income', 5000, { paid: false })]
    expect(rentalBaseline(unit, withFuture, all.slice(-3), all).currentRent).toBe(1000)
  })

  it('a rent ticked received for the current or a coming month still does not count as a let month', () => {
    // Today is July 2026: 'all' stops at June. Jul and Sep rows are ticked and
    // at a much higher rent. Only closed months feed the ratchet and occupancy,
    // so neither the rent nor the let-months count may move.
    const plain = rentalBaseline(unit, rows, all, all)
    const ticked = [...rows,
      inst('unit-b', 2026, 7, 'Income', 5000, { paid: true }),
      inst('unit-b', 2026, 9, 'Income', 5000, { paid: true })]
    const r = rentalBaseline(unit, ticked, all, all)
    expect(r.currentRent).toBe(plain.currentRent)
    expect(r.letMonths).toBe(plain.letMonths)
    expect(r.occMonths).toBe(plain.occMonths)
    expect(r.occupancy).toBeLessThanOrEqual(1)
    expect(r.value).toBe(plain.value)
  })

  it('a unit with no rent on record at all is unresolved, not zero', () => {
    const none = span(2025, 1, 12).map(({ y, m }) => inst('unit-b', y, m, 'Income', 0))
    const r = rentalBaseline(unit, none, all.slice(-6), all)
    expect(r.value).toBeNull()
    expect(r.reason).toBeTruthy()
  })
})

describe('rental income: rent that was never ticked received did not arrive', () => {
  const unit = tpl('unit-c', 'Income', { category: 'UNIT-C' })
  const all = span(2025, 1, 12)
  // 12 months filled in at 1500; only the first 6 ticked received.
  const rows = all.map(({ y, m }, k) => inst('unit-c', y, m, 'Income', 1500, { paid: k < 6 }))

  it('occupancy counts only the ticked months, and says how many it set aside', () => {
    const r = rentalBaseline(unit, rows, all, all)
    expect(r.letMonths).toBe(6)
    expect(r.occMonths).toBe(12)
    expect(r.unreceivedMonths).toBe(6)
    expect(r.value).toBe(750)
    expect(r.detail).toContain('6 mo entered but not ticked received')
  })

  it('a month that also took a rent is let, so it is not "counted as empty"', () => {
    // March holds a ticked 1500 and a duplicate, unticked 1500.
    const dup = [...rows, inst('unit-c', 2025, 3, 'Income', 1500, { paid: false })]
    const r = rentalBaseline(unit, dup, all, all)
    expect(r.letMonths).toBe(6)
    expect(r.unreceivedMonths).toBe(6)               // Jul..Dec only, not March too
    expect(r.detail).toContain('6 mo entered but not ticked received')
  })

  it('the old reading (an amount means received) would have said full occupancy', () => {
    const allTicked = all.map(({ y, m }) => inst('unit-c', y, m, 'Income', 1500))
    expect(rentalBaseline(unit, allTicked, all, all).value).toBe(1500)
  })

  it('the ratchet only takes rent that was received', () => {
    // Filled in at 1500 for the last three months, never ticked; 1200 was paid before.
    const r = rentalBaseline(unit, [
      ...span(2025, 1, 9).map(({ y, m }) => inst('unit-c', y, m, 'Income', 1200)),
      ...span(2025, 10, 3).map(({ y, m }) => inst('unit-c', y, m, 'Income', 1500, { paid: false })),
    ], all, all)
    expect(r.currentRent).toBe(1200)
  })

  describe('the everyday-spending plug', () => {
    const templates = [
      unit, tpl('pay', 'Income'), tpl('bills', 'Expense'), tpl('bal', 'Balance'),
    ]
    const months = span(2025, 1, 7)           // 7 balances = 6 months of flow
    const ledger = (rentPaid) => months.flatMap(({ y, m }, k) => [
      inst('unit-c', y, m, 'Income', 1500, { paid: rentPaid }),
      // The paycheck is also unticked, and stays counted: only rent is gated here.
      inst('pay', y, m, 'Income', 3000, { paid: false }),
      inst('bills', y, m, 'Expense', -2000),
      inst('bal', y, m, 'Balance', 1000 + k * 2500),   // the money that actually came in less bills
    ])
    beforeAll(() => configureCategories({ config: { groups: [{ name: 'UNIT-C', rental: true }] } }))
    afterAll(() => configureCategories({}))

    it('rent that did arrive and was ticked is income', () => {
      const r = burnRate(ledger(true), templates, win(months))
      expect(r.income).toBe(6 * 4500)
      expect(r.value).toBe(0)
    })

    it('rent that arrived but was never ticked is counted, exactly as an unticked paycheck is', () => {
      // The money did arrive (balances rose 2500 a month) and nobody ticked it.
      // Leaving it out would read the 1500 as never there, and so as 1500 less
      // spent: everyday spending 0 where the household spent 0, not -1500 or 1500.
      const r = burnRate(ledger(false), templates, win(months))
      expect(r.income).toBe(6 * 4500)
      expect(r.value).toBe(0)
      expect(r.unreceivedRent).toBeUndefined()
    })

    it('rent and pay are one rule: ticking neither changes nothing in the plug', () => {
      const ticked = burnRate(ledger(true), templates, win(months))
      const unticked = burnRate(ledger(false), templates, win(months))
      expect(unticked.value).toBe(ticked.value)
      expect(unticked.income).toBe(ticked.income)
    })
  })
})

describe.skipIf(!hasLive)('rental baselines on the live ledger', () => {
  const instances = hasLive ? live('instances.json') : []
  const templates = hasLive ? live('templates.json') : []
  const complete = hasLive ? completeMonths(instances, { y: 2026, m: 12, day: 3 }) : []
  beforeAll(() => configureCategories({ config: hasLive ? live('settings.json').categories : {} }))
  afterAll(() => configureCategories({}))

  it('every rental has an occupancy that is a share of the complete months, on every basis', () => {
    const rentals = templates.filter((t) => t.active && isRental(t))
    for (const n of [3, 6, 12, complete.length]) {
      for (const t of rentals) {
        const r = rentalBaseline(t, instances, complete.slice(-n), complete)
        if (r.method !== 'ratchet') continue
        expect(r.occMonths).toBeLessThanOrEqual(complete.length)
        expect(r.letMonths).toBeLessThanOrEqual(r.occMonths)
        expect(r.occupancy).toBeGreaterThan(0)
        expect(r.occupancy).toBeLessThanOrEqual(1)
        expect(r.value).toBeLessThanOrEqual(r.currentRent)
      }
    }
  })

  it('the rent and occupancy of a rental do not depend on the basis chosen', () => {
    for (const t of templates.filter((t) => t.active && isRental(t))) {
      const values = [3, 6, 12, complete.length].map((n) => rentalBaseline(t, instances, complete.slice(-n), complete).value)
      expect(new Set(values).size).toBe(1)
    }
  })
})

// ------------------- Saved, headline and Plan agree with each other (S24 S54 S55 S61 S46)

describe('Saved: what landed in savings, from recorded balances (S24)', () => {
  const today = { y: 2026, m: 12, day: 2 }
  const templates = [
    tpl('pay', 'Income'), tpl('bill', 'Expense'),
    tpl('chk', 'Balance', { name: 'MAIN CHECKING BALANCE' }),
    tpl('sav', 'Balance', { name: 'RAINY DAY SAVINGS', accountKind: 'savings' }),
    tpl('contrib', 'Transfer', { amount: -500, savingsContribution: true }),
  ]
  const flows = span(2026, 1, 11).flatMap(({ y, m }) => [
    inst('pay', y, m, 'Income', 4000), inst('bill', y, m, 'Expense', -1500),
    inst('chk', y, m, 'Balance', 3000 + m * 10),
  ])
  // balances: [month, amount, estimated?]
  const run = (balances, missions = []) => buildProjection({
    templates, missions, today,
    instances: [...flows, ...balances.map(([m, v, est]) => inst('sav', 2026, m, 'Balance', v, { estimated: !!est }))],
  })

  it('is the next month\'s balance minus this one\'s, labelled with the month it landed in', () => {
    // Oct 10,000 -> Nov 10,500 -> Dec 10,600. What landed in November is 100
    // (Dec - Nov). The old figure was Nov - Oct = 500, October's, labelled NOV.
    const r = run([[10, 10000], [11, 10500], [12, 10600]])
    expect(r.saved).toBe(100)
    expect(r.savedMonth).toEqual({ y: 2026, m: 11 })
    expect(r.savedBlocked).toBeNull()
  })

  it('does not use a balance the app filled in: it falls back to a recorded pair and says why', () => {
    const r = run([[10, 10000], [11, 10500], [12, 10600, true]])
    expect(r.saved).toBe(500)                        // Nov - Oct, both recorded
    expect(r.savedMonth).toEqual({ y: 2026, m: 10 })
    expect(r.savedBlocked).toMatchObject({ why: 'estimated', month: { y: 2026, m: 12 }, landed: { y: 2026, m: 11 }, guess: 100 })
  })

  it('does not let an estimated balance make Saved echo the commitment', () => {
    // Nov and Dec are the app's own carry-forward plus the 500 ticked paid, so
    // Dec - Nov is exactly the commitment whatever really happened.
    const r = run([[9, 9500], [10, 10000], [11, 10500, true], [12, 11000, true]])
    expect(r.rates.committed).toBe(500)
    expect(r.savedBlocked.guess).toBe(500)           // what the old maths would have shown
    expect(r.savedMonth).toEqual({ y: 2026, m: 9 })  // Oct - Sep, the newest recorded pair
    expect(r.saved).toBe(500)
    expect(r.savingsEstimated).toBe(true)            // and the headline is told to say so
  })

  it('shows nothing, not a guess, when no recorded pair exists', () => {
    const r = run([[10, 10000, true], [11, 10500, true], [12, 11000, true]])
    expect(r.saved).toBeNull()
    expect(r.savedBlocked).toMatchObject({ why: 'estimated', guess: 500 })
  })

  it('says the balance is missing when the new month has none yet', () => {
    const r = run([[9, 9500], [10, 10000], [11, 10500]])
    expect(r.saved).toBe(500)                        // Oct landed: Nov - Oct
    expect(r.savedMonth).toEqual({ y: 2026, m: 10 })
    expect(r.savedBlocked).toMatchObject({ why: 'missing', month: { y: 2026, m: 12 } })
    expect(r.savingsAt).toEqual({ y: 2026, m: 11 })  // the origin is the last one recorded
    expect(r.savingsEstimated).toBe(false)
  })
})

describe('Saved: mission money leaving in the month is not a shortfall (S54)', () => {
  const today = { y: 2026, m: 12, day: 2 }
  const templates = [
    tpl('pay', 'Income'), tpl('bill', 'Expense'),
    tpl('chk', 'Balance', { name: 'MAIN CHECKING BALANCE' }),
    tpl('sav', 'Balance', { name: 'RAINY DAY SAVINGS', accountKind: 'savings' }),
    tpl('contrib', 'Transfer', { amount: -500, savingsContribution: true }),
  ]
  const flows = span(2026, 1, 11).flatMap(({ y, m }) => [
    inst('pay', y, m, 'Income', 4000), inst('bill', y, m, 'Expense', -1500), inst('chk', y, m, 'Balance', 3000),
  ])
  const run = (decemberBalance, missions, tpls = templates) => buildProjection({
    templates: tpls, missions, today,
    instances: [...flows, inst('sav', 2026, 10, 'Balance', 20000), inst('sav', 2026, 11, 'Balance', 20000),
      inst('sav', 2026, 12, 'Balance', decemberBalance)],
  })
  const noCommitment = templates.filter((t) => t.key !== 'contrib')
  const zeroCommitment = templates.map((t) => (t.key === 'contrib' ? { ...t, amount: 0 } : t))
  const trip = (extra = {}) => ({ id: 't', description: 'Elm Street trip', targetAmount: 12000,
    targetDate: { year: 2026, month: 11 }, checked: false, status: 'achieved', ...extra })

  it('names the mission and what Saved would be if it was spent', () => {
    // 20,000 -> 8,500: down 11,500 in November, with 12,000 due that month.
    const r = run(8500, [trip()])
    expect(r.saved).toBe(-11500)
    expect(r.savedMissions.items).toEqual([{ description: 'Elm Street trip', amount: 12000 }])
    expect(r.savedMissions.ifSpent).toBe(500)
  })

  it('counts a ticked mission still waiting to settle, but not a lapsed, dropped or unticked one', () => {
    expect(run(8500, [trip({ status: 'active', checked: true })]).savedMissions.total).toBe(12000)
    for (const extra of [{ status: 'lapsed' }, { status: 'abandoned' }, { status: 'active', checked: false }]) {
      expect(run(8500, [trip(extra)]).savedMissions).toBeNull()
    }
  })

  it('a real shortfall is still flagged: the gap is judged on what went in if the mission money was spent', () => {
    // Committed 500, a 12,000 mission achieved in November.
    const a = run(8000, [trip()])                    // Saved -12,000: 0 went in
    expect(a.saved).toBe(-12000)
    expect(a.savedMissions.ifSpent).toBe(0)
    expect(a.savedMissions.short).toBe(500)
    const b = run(5000, [trip()])                    // Saved -15,000: 3,000 more left than the mission
    expect(b.savedMissions.ifSpent).toBe(-3000)
    expect(b.savedMissions.short).toBe(3500)
  })

  it('no shortfall is flagged when the commitment went in even after the mission', () => {
    expect(run(8500, [trip()]).savedMissions.short).toBeNull()      // 500 went in
    expect(run(9500, [trip()]).savedMissions.short).toBeNull()      // 1,500 went in
  })

  it('gives both readings whenever Saved is short in a mission month, with no cliff at zero', () => {
    // Committed 500, a 12,000 mission due. The ledger cannot tell whether the
    // mission money came out of savings, so neither reading is picked.
    const cases = [[19999, -1], [20000, 0], [20200, 200], [20499, 499]]
    for (const [balance, saved] of cases) {
      const r = run(balance, [trip()])
      expect(r.saved).toBe(saved)
      expect(r.savedMissions.ifSpent).toBe(saved + 12000)     // from savings: the commitment is covered
      expect(r.savedMissions.short).toBeNull()                // so it is not a shortfall either way
      expect(r.savedMissions.shortIfNot).toBe(500 - saved)    // from elsewhere: short by this much
    }
  })

  it('no commitment is judged like a commitment of nothing: savings should not fall', () => {
    for (const tpls of [noCommitment, zeroCommitment]) {
      // Down 15,000 with a 12,000 mission due: a 3,000 fall on both readings.
      const both = run(5000, [trip()], tpls)
      expect(both.rates.committed ?? 0).toBe(0)
      expect(both.savedMissions.ifSpent).toBe(-3000)
      expect(both.savedMissions.short).toBe(3000)
      expect(both.savedMissions.shortIfNot).toBeNull()
      // Down 11,500: a fall only if the mission was paid from elsewhere.
      const one = run(8500, [trip()], tpls)
      expect(one.savedMissions.short).toBeNull()
      expect(one.savedMissions.shortIfNot).toBe(11500)
      // Held or rose: nothing to explain.
      expect(run(20000, [trip()], tpls).savedMissions).toBeNull()
      expect(run(20300, [trip()], tpls).savedMissions).toBeNull()
    }
  })

  it('under a dollar short is not short: the screen shows whole dollars', () => {
    expect(run(20499.5, [trip()]).savedMissions).toBeNull()               // 50 cents under the commitment
    const r = run(8499.6, [trip()])                                       // 499.60 went in if spent
    expect(r.savedMissions.short).toBeNull()
    expect(r.savedMissions.shortIfNot).toBe(12000)                     // in the dollars the screen prints
    expect(r.savedMissions.ifSpent).toBe(500)
  })

  it('verdicts are taken on the dollars the screen prints, so the same figures never read differently', () => {
    // With nothing committed: -0.60 prints as -$1 and is treated as -1; -0.40 prints as $0 and is nothing.
    expect(run(19999.4, [trip()], noCommitment).savedMissions.shortIfNot).toBe(1)
    expect(run(19999.6, [trip()], noCommitment).savedMissions).toBeNull()
    // Committed 500: 499.40 went in if spent, which prints as $499, so it is $1 short either way, not covered.
    const near = run(8499.4, [trip()])
    expect(near.savedMissions.short).toBe(1)
    expect(near.savedMissions.shortIfNot).toBeNull()
    // 499.60 prints as $500: covered.
    expect(run(8499.6, [trip()]).savedMissions.short).toBeNull()
  })

  it('what went in is the printed Saved plus the printed mission amounts, so the sum adds up on screen', () => {
    const two = (amount) => [trip({ id: 'a', description: 'A', targetAmount: amount }), trip({ id: 'b', description: 'B', targetAmount: amount })]
    // Saved prints -$102 both times, and each mission prints $51 both times: the same screen, the same verdict.
    const cents = run(19898.4, two(50.5), noCommitment)       // -101.60, two of 50.50
    const whole = run(19898, two(51), noCommitment)           // -102.00, two of 51.00
    for (const r of [cents, whole]) {
      expect(r.savedMissions.ifSpent).toBe(0)
      expect(r.savedMissions.short).toBeNull()
      expect(r.savedMissions.shortIfNot).toBe(102)
    }
  })

  it('a commitment that prints as $0 is worded and judged as none', () => {
    const tiny = templates.map((t) => (t.key === 'contrib' ? { ...t, amount: -0.4 } : t))
    const r = run(19900, [trip()], tiny)
    expect(r.savedMissions.committed).toBe(0)
    expect(r.savedMissions.shortIfNot).toBe(100)
    expect(run(19900, [trip()], noCommitment).savedMissions).toEqual(r.savedMissions)
  })

  it('short on both readings: only the both-ways shortfall is reported', () => {
    const r = run(8000, [trip()])                             // Saved -12,000: 0 went in even if spent
    expect(r.savedMissions.short).toBe(500)
    expect(r.savedMissions.shortIfNot).toBeNull()
  })

  it('says nothing when the balance did not fall short, or the mission is due another month', () => {
    expect(run(20500, [trip()]).savedMissions).toBeNull()                       // 500 went in: nothing to explain
    expect(run(8500, [trip({ targetDate: { year: 2026, month: 12 } })]).savedMissions).toBeNull()
  })
})

describe('headline: Individual does not pass for the monthly need (S55)', () => {
  const today = { y: 2026, m: 8, day: 4 }
  const rates = { capacity: 2000, maxPossible: 1500, committed: 500 }
  const g = (id, amt) => ({ id, description: id, targetAmount: amt, targetDate: { year: 2027, month: 8 }, checked: true, status: 'active' })
  const two = [g('a', 12000), g('b', 12000)]

  it('reports what all of them need together in either mode', () => {
    const ind = missionMath(two, 0, rates, 'individual', today)
    const cum = missionMath(two, 0, rates, 'cumulative', today)
    expect(ind.headline).toBe(1000)               // the largest single mission
    expect(ind.together).toBe(2000)               // 24,000 over 12 months
    expect(cum.headline).toBe(2000)
    expect(cum.together).toBe(2000)
  })

  it('flags "possible alone, not together" in Individual mode too', () => {
    // 1,000 each is within the 1,500 leanest figure; 2,000 together is not.
    expect(missionMath(two, 0, rates, 'individual', today).overCapacity).toBe(true)
    expect(missionMath(two, 0, { ...rates, maxPossible: 2500 }, 'individual', today).overCapacity).toBe(false)
  })

  it('has no together figure with nothing ticked', () => {
    expect(missionMath([], 0, rates, 'individual', today).together).toBeNull()
    expect(missionMath(two, null, rates, 'individual', today).together).toBeNull()
  })
})

describe('history and missions are separate steps (S61)', () => {
  const today = { y: 2026, m: 12, day: 2 }
  const templates = [tpl('pay', 'Income'), tpl('bill', 'Expense'),
    tpl('chk', 'Balance', { name: 'MAIN CHECKING BALANCE' }),
    tpl('sav', 'Balance', { name: 'RAINY DAY SAVINGS', accountKind: 'savings' })]
  const instances = [...span(2026, 1, 11).flatMap(({ y, m }) => [
    inst('pay', y, m, 'Income', 4000), inst('bill', y, m, 'Expense', -1500),
    inst('chk', y, m, 'Balance', 3000), inst('sav', y, m, 'Balance', 1000 * m)]),
  inst('sav', 2026, 12, 'Balance', 12000)]
  const mission = { id: 'm', description: 'Roof', targetAmount: 14000, targetDate: { year: 2027, month: 12 }, checked: true, status: 'active' }

  it('gives the same answer as the one-call form', () => {
    const args = { templates, instances, missions: [mission], today, mode: 'individual', horizonMonths: 36 }
    expect(applyMissions(buildHistory(args), args)).toEqual(buildProjection(args))
  })

  it('a different set of missions re-uses the history untouched', () => {
    const h = buildHistory({ templates, instances, today })
    const none = applyMissions(h, { missions: [], today })
    const one = applyMissions(h, { missions: [mission], today })
    expect(none.missions.headline).toBeNull()
    expect(one.missions.headline).toBeGreaterThan(0)
    // The history figures are the very same objects, not recomputed copies.
    expect(one.baselines).toBe(h.baselines)
    expect(one.burn).toBe(h.burn)
    expect(one.observedMinBurn).toBe(h.observedMinBurn)
  })

  it('hands back a history that is not ok as it is', () => {
    const h = buildHistory({ templates, instances: [], today })
    expect(h.ok).toBe(false)
    expect(applyMissions(h, { missions: [mission], today })).toBe(h)
  })
})

describe('Plan starts from the same recurring figures as Projections (S46)', () => {
  const today = { y: 2026, m: 12, day: 2 }
  const templates = [
    tpl('pay', 'Income', { frequency: 'monthly' }),
    tpl('refund', 'Income', { episodic: true }),
    tpl('rent', 'Expense'),
    tpl('visa', 'Expense', { category: 'Credit Card' }),
  ]
  const instances = span(2026, 1, 11).flatMap(({ y, m }) => [
    inst('pay', y, m, 'Income', 5000), inst('rent', y, m, 'Expense', -1800), inst('visa', y, m, 'Expense', -700),
    ...(m === 4 ? [inst('refund', y, m, 'Income', 11000)] : []),
  ])
  const h = buildHistory({ templates, instances, today })

  it('leaves one-offs out and shows card payments as their own figure', () => {
    const f = planFigures(h)
    expect(f.income).toBe(5000)
    expect(f.bills).toBe(-2500)
    expect(f.remainder).toBe(2500)
    expect(f.cardPayments).toBe(700)
    // The old Plan averaged every row: the 11,000 refund made the typical
    // month's income 6,000 and its remainder 3,500.
    expect(f.remainder).toBe(h.rates.income + h.rates.bills)
  })

  it('carries Projections\' own measured spending and capacity, so the tabs can be compared', () => {
    const f = planFigures(h)
    expect(f.everyday).toBe(h.burn.ok ? h.burn.value : null)
    expect(f.capacity).toBe(h.rates.capacity)
  })

  it('has no figures when there is too little history', () => {
    expect(planFigures(buildHistory({ templates, instances: [], today }))).toBeNull()
  })
})

describe('a savings account that is overdrawn in a month', () => {
  const kinds = new Map([['sv', 'savings'], ['ck', 'checking']])
  const row = (month, amount, more = {}) => ({ type: 'Balance', templateKey: 'sv', year: 2026, month, amount, ...more })
  it('reads below zero, the same way the balance beside it does', () => {
    expect(savingsReading([row(10, -100)], 2026, 10, kinds)).toEqual({ value: -100, estimated: false })
    expect(balanceAt([row(10, -100)], 2026, 10, 'savings', kinds)).toBe(-100)
  })
  it('counts against the other savings accounts of that month', () => {
    const rows = [row(10, -100), { ...row(10, 250, { estimated: true }), templateKey: 'sv2' }]
    expect(savingsReading(rows, 2026, 10, new Map([...kinds, ['sv2', 'savings']]))).toEqual({ value: 150, estimated: true })
  })
})
