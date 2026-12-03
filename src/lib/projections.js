// Projections: every number behind the Projections tab.
//
// Governing principle from the spec: LEGIBILITY OVER CLEVERNESS. Each function
// returns not just a figure but how it was reached -- the method, the sample
// size, the confidence -- so the UI can show its working and the assumptions
// drawer can list every input. Nothing here reads the DOM, touches Firestore, or
// mutates its arguments.
//
// When something cannot be computed, these functions return `null` with a
// `reason`. They never substitute a zero: a zero is a claim, and an unfounded
// claim is worse than an admission of ignorance.

import { addMonths, monthKey, trailingMonths } from './dates'
import { PROPERTY_CATEGORIES } from './status'

export const ITEM_NOUN = {
  singular: 'mission', plural: 'missions', Singular: 'Mission', Plural: 'Missions',
}

// Minimum complete months of history before any forecast is offered.
export const MIN_MONTHS = 6

// ---------------------------------------------------------------- primitives

export const midx = (y, m) => y * 12 + (m - 1)
export const unmidx = (i) => ({ y: Math.floor(i / 12), m: (i % 12) + 1 })

export function median(xs) {
  if (!xs || !xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

export const round2 = (n) => Math.round(n * 100) / 100

// ------------------------------------------------------- biller classification

// How many times a year-round schedule fires per month. Interval bills are
// AMORTIZED rather than dropped: a $900 six-month insurance premium is a real
// $150/month of recurring cost, and a biweekly wage is 26/12 = 2.17 pay packets
// a month, not one. Taking a raw median of the per-occurrence amounts (as a
// literal reading of the spec would) understates biweekly pay by more than half.
export const RATE_PER_MONTH = {
  monthly: 1,
  biweekly: 26 / 12,
  semimonthly: 2,
  quarterly: 1 / 3,
  semiannual: 1 / 6,
  annual: 1 / 12,
}

export const freqOf = (t) => t.frequency || 'monthly'

/**
 * Excluded from monthly baselines, still counted in actual history (and so
 * still inside the discretionary-burn plug, which is measured from balances).
 *
 * The explicit `episodic` flag is set by hand. Beyond it, 'one-off' and
 * 'when I say' are episodic by definition -- neither has a rate, so neither can
 * contribute a monthly figure. This is a stated rule shown in the assumptions
 * drawer, not a silent fallback.
 */
export const isEpisodic = (t) =>
  t.episodic === true || !(freqOf(t) in RATE_PER_MONTH)

export const isRental = (t) =>
  t.type === 'Income' && PROPERTY_CATEGORIES.includes(t.category)

// Savings-contribution billers. Typed Transfer, never Expense -- counting a
// transfer to your own account as spending inflates every "out" figure in the app.
export const isContribution = (t) => t.type === 'Transfer'

// Balance billers carry an explicit accountKind. Where it is missing the name
// decides, which is correct for every balance row that predates the field
// (named like "<BANK> CHECKING BALANCE").
export const accountKindOf = (t) =>
  t.accountKind || (/savings/i.test(t.name || '') ? 'savings' : 'checking')

// -------------------------------------------------------------- month helpers

/** Months that hold any instance at all, oldest first. */
export function monthsWithData(instances) {
  const seen = new Set()
  for (const i of instances) seen.add(midx(i.year, i.month))
  return [...seen].sort((a, b) => a - b).map(unmidx)
}

/**
 * Complete months only -- the current month is still being lived in and its
 * bills are half-paid, so including it drags every average down.
 */
export function completeMonths(instances, today) {
  const cutoff = midx(today.y, today.m)
  return monthsWithData(instances).filter(({ y, m }) => midx(y, m) < cutoff)
}

/** Total of every recorded account balance in one month, or null if none was. */
export function balanceAt(instances, y, m, kind = null, kindByKey = null) {
  let sum = 0, any = false
  for (const i of instances) {
    if (i.type !== 'Balance' || i.year !== y || i.month !== m) continue
    if (kind && kindByKey && kindByKey.get(i.templateKey) !== kind) continue
    if (!i.amount) continue
    sum += Math.abs(i.amount)
    any = true
  }
  return any ? round2(sum) : null
}

/** The accounts carrying a recorded balance in one month. */
export function balanceKeysAt(instances, y, m) {
  const s = new Set()
  for (const i of instances) {
    if (i.type === 'Balance' && i.year === y && i.month === m && i.amount) s.add(i.templateKey)
  }
  return s
}

/** Total across a named set of accounts in one month. */
export function balanceOfKeys(instances, y, m, keys) {
  let sum = 0
  for (const i of instances) {
    if (i.type !== 'Balance' || i.year !== y || i.month !== m) continue
    if (!keys.has(i.templateKey)) continue
    sum += Math.abs(i.amount || 0)
  }
  return round2(sum)
}

/** templateKey -> 'checking' | 'savings', for splitting the balance total. */
export function accountKinds(templates) {
  const m = new Map()
  for (const t of templates) if (t.type === 'Balance') m.set(t.key, accountKindOf(t))
  return m
}

// ------------------------------------------------------------------- baselines

export const BASES = [
  { id: 'all', label: 'All', hint: 'Every complete month on record' },
  { id: 'all-', label: 'All−', hint: 'Every complete month, one-off items excluded from the burn plug' },
  { id: '12m', label: '12m', hint: 'Last 12 complete months' },
  { id: '6m', label: '6m', hint: 'Last 6 complete months' },
  { id: '3m', label: '3m', hint: 'Last 3 complete months — expect noise' },
  { id: 'anchor', label: 'Since…', hint: 'From a date you set — the month things changed' },
]

/**
 * The months a basis selects. `all` and `all-` differ only in whether episodic
 * billers are stripped out of the burn plug (see burnRate); they span the same
 * months. That is what the spec's "All−" position means -- it is the one place
 * the episodic flag reaches the plug rather than only the baselines.
 */
export function basisWindow(basisId, instances, today, anchor = null) {
  const all = completeMonths(instances, today)
  if (!all.length) return { months: [], excludeEpisodic: false, id: basisId }
  const excludeEpisodic = basisId === 'all-'

  if (basisId === 'all' || basisId === 'all-') return { months: all, excludeEpisodic, id: basisId }

  if (basisId === 'anchor') {
    if (!anchor) return { months: [], excludeEpisodic, id: basisId, reason: 'No anchor month set' }
    const a = midx(anchor.year, anchor.month)
    return { months: all.filter(({ y, m }) => midx(y, m) >= a), excludeEpisodic, id: basisId }
  }

  const n = parseInt(basisId, 10)
  const want = new Set(trailingMonths(n, today).map(({ y, m }) => midx(y, m)))
  return { months: all.filter(({ y, m }) => want.has(midx(y, m))), excludeEpisodic, id: basisId }
}

const inWindow = (months) => {
  const s = new Set(months.map(({ y, m }) => midx(y, m)))
  return (i) => s.has(midx(i.year, i.month))
}

/**
 * One biller's monthly baseline.
 *
 * Median, not mean: with n around 12 a single anomalous month drags a mean
 * badly and the median ignores it. Fewer than 3 observations falls back to the
 * most recent value, flagged low-confidence. A `currentOverride` beats both --
 * a known present fact beats inference from history.
 */
export function billerBaseline(t, instances, months) {
  if (t.currentOverride != null && t.currentOverride !== '') {
    return {
      value: Math.abs(Number(t.currentOverride)), method: 'override', n: null,
      confidence: 'stated', detail: 'Current value you entered, overriding history',
    }
  }
  if (isEpisodic(t)) {
    return { value: null, method: 'episodic', n: null, confidence: 'n/a',
      reason: 'One-off — excluded from the monthly baseline', detail: 'Counted in history, not in the forecast' }
  }

  const has = inWindow(months)
  const obs = []
  for (const i of instances) {
    if (i.templateKey !== t.key || !has(i)) continue
    if (i.adhoc || i.isCredit) continue     // extras and refunds are not the recurring figure
    if (!i.amount) continue
    obs.push(Math.abs(i.amount))
  }

  const rate = RATE_PER_MONTH[freqOf(t)]
  if (!obs.length) {
    // A stated template amount is still a fact, just an untested one.
    if (t.amount) {
      return { value: round2(Math.abs(t.amount) * rate), method: 'template', n: 0, confidence: 'low',
        rate, per: Math.abs(t.amount), detail: 'No history in this window — using the amount on the bill' }
    }
    return { value: null, method: 'none', n: 0, confidence: 'none',
      reason: 'No recorded amounts in this window' }
  }

  const per = obs.length >= 3 ? median(obs) : obs[obs.length - 1]
  return {
    value: round2(per * rate),
    method: obs.length >= 3 ? 'median' : 'latest',
    n: obs.length, rate, per: round2(per),
    confidence: obs.length >= 3 ? 'ok' : 'low',
    detail: obs.length >= 3
      ? `Median of ${obs.length} amounts${rate !== 1 ? `, × ${round2(rate)}/mo` : ''}`
      : `Only ${obs.length} observation${obs.length === 1 ? '' : 's'} — using the most recent`,
  }
}

/**
 * Rental income: ratchet x occupancy.
 *
 * Rents ratchet up and never down, and vacancies happen. A plain average
 * conflates the two and understates both, by hundreds a month on a small
 * portfolio. So take the current rent as the highest of
 * the last three payments actually received, and scale it by how much of the
 * time the unit has been let.
 *
 * Occupancy is the one figure that genuinely wants years, so it always uses the
 * longest history available regardless of which basis is selected.
 */
export function rentalBaseline(t, instances, months, allMonths) {
  if (t.currentOverride != null && t.currentOverride !== '') {
    return { value: Math.abs(Number(t.currentOverride)), method: 'override', confidence: 'stated',
      detail: 'Current rent you entered, overriding history' }
  }

  const inWin = inWindow(months)
  const rows = instances
    .filter((i) => i.templateKey === t.key && !i.adhoc)
    .sort((a, b) => midx(a.year, a.month) - midx(b.year, b.month))

  const winRows = rows.filter(inWin)
  const paid = winRows.filter((i) => i.amount).map((i) => Math.abs(i.amount))
  if (!paid.length) {
    return { value: null, method: 'none', confidence: 'none', reason: 'No rent recorded in this window' }
  }

  const currentRent = Math.max(...paid.slice(-3))

  // Occupancy over the longest window we have, not the selected one.
  const occWin = allMonths.length ? allMonths : months
  const inOcc = inWindow(occWin)
  const occRows = rows.filter(inOcc)
  const let_ = occRows.filter((i) => i.amount).length
  const occupancy = occRows.length ? let_ / occRows.length : null

  if (occupancy == null) {
    return { value: null, method: 'none', confidence: 'none', reason: 'No occupancy history' }
  }
  return {
    value: round2(currentRent * occupancy),
    method: 'ratchet', confidence: occRows.length >= 12 ? 'ok' : 'low',
    currentRent: round2(currentRent), occupancy, occMonths: occRows.length, letMonths: let_,
    detail: `Ratchet $${Math.round(currentRent)} × occupancy ${let_}/${occRows.length}`,
  }
}

/**
 * Every active biller's monthly baseline, with the reasoning attached.
 * @returns { income, bills, rows, unresolved }
 */
export function baselines(templates, instances, months, allMonths) {
  const rows = []
  let income = 0, bills = 0
  const unresolved = []

  for (const t of templates) {
    if (!t.active) continue
    if (t.type === 'Balance') continue
    const r = isRental(t)
      ? { ...rentalBaseline(t, instances, months, allMonths), rental: true }
      : billerBaseline(t, instances, months)
    const row = { key: t.key, name: t.name, type: t.type, category: t.category,
      episodic: isEpisodic(t), frequency: freqOf(t), ...r }
    rows.push(row)

    if (r.value == null) {
      if (!row.episodic && !isContribution(t)) unresolved.push(row)
      continue
    }
    // billerBaseline reports magnitudes, which is what the UI wants to print.
    // The app's sign convention is applied here instead, so `bills` is negative
    // and capacity is a plain income + bills − burn.
    if (t.type === 'Income') income += r.value
    else if (t.type === 'Expense') bills -= r.value
    // Transfers are neither: a savings contribution is not spending.
  }

  return { income: round2(income), bills: round2(bills), rows, unresolved }
}

/** The committed monthly savings contribution: the Transfer billers, summed. */
export function committedFrom(templates, instances, months) {
  const rows = templates.filter((t) => t.active && isContribution(t))
  if (!rows.length) {
    return { value: null, reason: 'No savings-contribution biller yet', rows: [] }
  }
  let sum = 0
  const detail = []
  for (const t of rows) {
    // A stated amount on the biller is the commitment. Fall back to what has
    // actually been transferred only when nothing is stated.
    let v = t.amount ? Math.abs(t.amount) : null
    let how = 'stated on the biller'
    if (v == null) {
      const b = billerBaseline(t, instances, months)
      v = b.value
      how = b.detail || 'from history'
    }
    if (v != null) sum += v
    detail.push({ name: t.name, value: v, how })
  }
  // Zero here is a real answer -- "you have committed nothing" -- not missing data.
  return { value: round2(sum), rows: detail }
}

// ------------------------------------------------------- discretionary burn

/**
 * The plug: money that left the accounts matching no line item -- groceries,
 * fuel, restaurants, the hardware store. Card *payments* are captured as bills
 * and the cards are cleared monthly, so card spending is already accounted for
 * a month in arrears; this is debit and cash.
 *
 *   untracked = (Σ income − Σ |bills|) − (balanceEnd − balanceStart)
 *   burn      = untracked / months in window
 *
 * Computed ONCE across the whole window, never per-month-then-averaged. Bills
 * are often paid in advance, so the month a row is logged is not the month cash
 * left; per-month figures swing by thousands in both directions on real data and
 * negative spending is impossible. Summing across a window cancels the timing
 * error.
 *
 * Endpoints are the FIRST and LAST months of the window. The spec's prose says
 * balanceEnd should be the month after the window, but its own validation table
 * (which reproduces exactly, to the dollar, on the live data) uses the last
 * month in the window. The two differ by about one month of spending; the
 * table wins because it is the testable contract, and the ambiguity is surfaced
 * in the assumptions drawer rather than buried here.
 *
 * Episodic billers stay IN by default. The plug is derived from balance deltas,
 * and a balance delta contains every dollar that moved. Dropping a $19k tax
 * refund from Σ income while its spending still shows in the balance would push
 * that money into the plug and misreport it as groceries. The "All−" basis
 * exposes the excluded variant deliberately, and the episodic totals are always
 * reported separately.
 */
export function burnRate(instances, templates, window) {
  const months = window.months || []
  if (months.length < 2) {
    return { ok: false, reason: 'Needs at least two complete months' }
  }

  const episodicKeys = new Set(templates.filter(isEpisodic).map((t) => t.key))

  // Shrink inward to months that actually carry a recorded balance -- an
  // endpoint without one would silently read as a zero-dollar account.
  let lo = 0, hi = months.length - 1
  while (lo < hi && balanceAt(instances, months[lo].y, months[lo].m) == null) lo++
  while (hi > lo && balanceAt(instances, months[hi].y, months[hi].m) == null) hi--
  const used = months.slice(lo, hi + 1)
  if (used.length < 2) {
    return { ok: false, reason: 'No recorded balances at both ends of this window' }
  }

  // Compare like with like: only accounts recorded at BOTH ends count toward the
  // delta. Opening a savings account part-way through a window would otherwise
  // land its whole balance in the delta as though that money had appeared from
  // nowhere, and the plug would read it as thousands of dollars of un-spending.
  // The same guard covers an account that gets closed mid-window.
  const first = used[0], last = used[used.length - 1]
  const startKeys = balanceKeysAt(instances, first.y, first.m)
  const endKeys = balanceKeysAt(instances, last.y, last.m)
  const common = new Set([...startKeys].filter((k) => endKeys.has(k)))
  if (!common.size) {
    return { ok: false, reason: 'No account is recorded at both ends of this window' }
  }
  const skippedKeys = [...new Set([...startKeys, ...endKeys])].filter((k) => !common.has(k))

  const balanceStart = balanceOfKeys(instances, first.y, first.m, common)
  const balanceEnd = balanceOfKeys(instances, last.y, last.m, common)
  const has = inWindow(used)

  let income = 0, bills = 0, episodicIncome = 0, episodicBills = 0, estimated = 0
  for (const i of instances) {
    if (!has(i)) continue
    if (i.type === 'Balance') { if (i.estimated) estimated++; continue }
    if (i.type === 'Transfer') continue        // moving your own money is not a flow
    const ep = episodicKeys.has(i.templateKey)
    const a = i.amount || 0
    if (i.type === 'Income') {
      if (ep) episodicIncome += Math.abs(a)
      if (ep && window.excludeEpisodic) continue
      income += Math.abs(a)
    } else if (i.type === 'Expense') {
      const v = i.isCredit ? Math.abs(a) : -Math.abs(a)
      if (ep) episodicBills += v
      if (ep && window.excludeEpisodic) continue
      bills += v
    }
  }

  const untracked = round2((income + bills) - (balanceEnd - balanceStart))
  const n = used.length
  return {
    ok: true, months: n, from: used[0], to: used[n - 1],
    income: round2(income), bills: round2(bills),
    balanceStart, balanceEnd, balanceDelta: round2(balanceEnd - balanceStart),
    episodicIncome: round2(episodicIncome), episodicBills: round2(episodicBills),
    excludedEpisodic: !!window.excludeEpisodic,
    untracked, value: round2(untracked / n),
    estimatedBalances: estimated,
    accounts: common.size,
    skippedAccounts: skippedKeys.map((k) =>
      templates.find((t) => t.key === k)?.name || k),
    confidence: n >= 6 ? 'ok' : 'low',
  }
}

/** Linear-interpolated percentile of a sorted-able list. */
export function percentile(xs, p) {
  if (!xs || !xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  if (s.length === 1) return s[0]
  const i = (s.length - 1) * p
  const lo = Math.floor(i), hi = Math.ceil(i)
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (i - lo)
}

/**
 * What "as frugal as you have ever been" actually costs -- the figure that lets
 * the app declare something impossible. It must rest on lived evidence rather
 * than a guess, and it stays user-editable for the same reason.
 *
 * Every rolling six-month window in history is scored, and the LOWER QUARTILE
 * of those scores is taken rather than the single lowest. The extreme minimum is
 * dominated by timing noise: on real data it lands at a figure no household
 * could live on, which is not a record of frugality but an artefact of a
 * month's bills being logged before the cash left. The lower quartile of the
 * same windows is both credible and close to the figure the spec expected. The absolute
 * minimum is still reported so nothing is hidden.
 *
 * Windows whose plug is zero or negative are dropped outright -- negative
 * spending is impossible.
 */
export function minObservedBurn(instances, templates, today, floor = 1) {
  const all = completeMonths(instances, today)
  if (all.length < MIN_MONTHS) return { value: null, reason: 'Not enough history yet' }
  const windows = []
  let lowest = null
  for (let end = MIN_MONTHS - 1; end < all.length; end++) {
    const w = { months: all.slice(end - MIN_MONTHS + 1, end + 1), excludeEpisodic: false }
    const r = burnRate(instances, templates, w)
    if (!r.ok || r.months < MIN_MONTHS) continue
    windows.push({ to: r.to, from: r.from, value: r.value })
    if (r.value < floor) continue
    if (!lowest || r.value < lowest.value) lowest = { value: r.value, from: r.from, to: r.to }
  }
  const clean = windows.map((w) => w.value).filter((v) => v >= floor)
  if (!clean.length) return { value: null, reason: 'No clean six-month window on record', windows }
  const value = round2(percentile(clean, 0.25))
  // The window that sits closest to the quartile, for "ended <month>" labelling.
  const nearest = windows.filter((w) => w.value >= floor)
    .sort((a, b) => Math.abs(a.value - value) - Math.abs(b.value - value))[0]
  return { value, absoluteMin: lowest?.value ?? null, n: clean.length, from: nearest?.from, to: nearest?.to, windows }
}

// ---------------------------------------------------------------- derived rates

/**
 * capacity    = what you could save at today's spending
 * maxPossible = what you could save if you lived as lean as you ever have
 *
 * The lean figure is clamped to today's spending. The two come from different
 * scopes -- capacity from the selected basis window, the lean figure from the
 * whole of history -- and without the clamp a household that has genuinely got
 * cheaper produces capacity > maxPossible, which is incoherent on its face:
 * you can always at least carry on spending what you are spending now.
 */
export function derivedRates({ income, bills, burn, committed, minBurn }) {
  const out = { income, bills, burn, committed, minBurn }
  const lean = minBurn == null ? burn : burn == null ? minBurn : Math.min(minBurn, burn)
  out.lean = lean
  out.leanClamped = minBurn != null && burn != null && burn < minBurn
  out.capacity = income == null || burn == null ? null : round2(income + bills - burn)
  out.maxPossible = income == null || lean == null ? null : round2(income + bills - lean)
  return out
}

// -------------------------------------------------------------------- missions

export const MISSION_STATUS = ['active', 'achieved', 'lapsed', 'abandoned']

export const monthsUntil = (target, today) =>
  midx(target.year, target.month) - midx(today.y, today.m)

/**
 * Per-mission requirement, reachability, and the headline.
 *
 * Reachability is judged on the mission ALONE -- (target − savings) / months
 * against maxPossible. Judging it on the cumulative figure would be circular
 * (whether A is reachable would depend on whether B is, and vice versa), so
 * the impossible ones are identified first and the cumulative maths then runs
 * over the survivors. Where the survivors are individually possible but not
 * affordable together, that is reported rather than hidden.
 *
 * The headline recomputes from the ACTUAL savings balance every month, so
 * underpaying one month automatically raises the next month's figure. It is
 * self-correcting by construction.
 */
export function missionMath(missions, savings, rates, mode = 'cumulative', today) {
  const checked = (missions || [])
    .filter((g) => g.checked && g.status === 'active' && g.targetDate)
    .sort((a, b) => midx(a.targetDate.year, a.targetDate.month) - midx(b.targetDate.year, b.targetDate.month))

  // Always the same shape, even when there is nothing to say. A partial object
  // here reads fine in the maths and then explodes in the JSX.
  if (savings == null) {
    return {
      rows: [], plan: [], unreachable: [], headline: null, mode, savings: null,
      checked: checked.length, overCapacity: false,
      reason: 'No savings balance recorded yet',
    }
  }
  const max = rates.maxPossible

  const indiv = (g) => {
    const mo = Math.max(1, monthsUntil(g.targetDate, today))
    return { months: mo, required: round2(Math.max(0, (g.targetAmount - savings) / mo)) }
  }

  const reachable = [], unreachable = []
  for (const g of checked) {
    const { required, months } = indiv(g)
    const bad = max != null && required > max
    ;(bad ? unreachable : reachable).push({ ...g, months, individual: required })
  }

  let running = 0
  const rows = reachable.map((g) => {
    running += g.targetAmount
    const need = mode === 'cumulative' ? running : g.targetAmount
    const required = round2(Math.max(0, (need - savings) / g.months))
    return { ...g, cumulativeNeed: round2(need), required, reachable: true }
  })
  const all = [...rows, ...unreachable.map((g) => ({ ...g, required: g.individual, reachable: false }))]

  const headline = rows.length ? Math.max(...rows.map((r) => r.required)) : null
  const overCapacity = headline != null && max != null && headline > max

  return {
    rows: all.sort((a, b) => midx(a.targetDate.year, a.targetDate.month) - midx(b.targetDate.year, b.targetDate.month)),
    plan: rows, unreachable, headline, mode, savings, checked: checked.length,
    // Individually possible, collectively not -- worth saying out loud.
    overCapacity,
  }
}

/**
 * Chart series. The origin is (0, current savings balance) and resets every
 * month to the newly recorded figure, which is what quietly resolves whether
 * mission money was actually spent: if it was, next month's balance is simply
 * lower and every remaining mission re-derives from the truth.
 *
 * The sawtooth steps down by each checked mission's target as its date passes.
 * Without it, a chart showing several missions implies the last one is
 * comfortable when the earlier ones will have drained the pot first. The
 * monthly origin reset corrects the past; the sawtooth anticipates the future.
 * Both are needed -- they do different jobs.
 */
export function projectionSeries({ savings, committed, maxPossible, plan, horizonMonths, today }) {
  if (savings == null) return null
  const steps = []
  for (const g of plan || []) {
    steps.push({ at: Math.max(0, monthsUntil(g.targetDate, today)), amount: g.targetAmount })
  }
  const out = []
  for (let t = 0; t <= horizonMonths; t++) {
    const green = committed == null ? null : savings + committed * t
    const red = maxPossible == null ? null : savings + maxPossible * t
    const drained = steps.filter((s) => s.at <= t).reduce((s, x) => s + x.amount, 0)
    const saw = green == null ? null : green - drained
    const { y, m } = unmidx(midx(today.y, today.m) + t)
    out.push({
      t, y, m,
      green: green == null ? null : Math.round(green),
      red: red == null ? null : Math.round(red),
      saw: saw == null ? null : Math.round(saw),
    })
  }
  return out
}

/**
 * Dot labels: the first word of the description, extended word by word only as
 * far as it takes to tell two dots apart.
 */
export function dotLabels(missions) {
  const words = (g) => String(g.description || '').trim().split(/\s+/).filter(Boolean)
  const out = new Map()
  const take = (g, n) => words(g).slice(0, n).join(' ') || '—'
  let n = 1
  const ids = missions.map((g) => g.id)
  while (n <= 8) {
    const seen = new Map()
    for (const g of missions) {
      const l = take(g, n)
      seen.set(l, (seen.get(l) || 0) + 1)
    }
    if ([...seen.values()].every((c) => c === 1)) break
    n++
  }
  for (const g of missions) out.set(g.id, take(g, n))
  // Anything still colliding at 8 words is genuinely a duplicate description.
  return ids.length ? out : out
}

export const HORIZONS = [
  { id: 3, label: '3y', months: 36 },
  { id: 5, label: '5y', months: 60 },
  { id: 10, label: '10y', months: 120 },
]

// ------------------------------------------------------------------ the whole lot

/**
 * One call, everything the Projections screen needs, each figure carrying its
 * own provenance. Returns `{ ok: false, reason }` rather than a shape full of
 * zeroes when there is not enough history to say anything.
 */
export function buildProjection({ templates, instances, missions, today, basis = '12m', anchor = null, mode = 'cumulative', horizonMonths = 60, minBurnOverride = null }) {
  // Two very different failures, and the UI must not treat them alike.
  // `recoverable: false` means there is genuinely nothing to forecast on and no
  // control could change that. `recoverable: true` means the chosen basis is
  // empty -- the user has to be given a way back, or the screen is a trap.
  const complete = completeMonths(instances, today)
  if (complete.length < MIN_MONTHS) {
    return {
      ok: false, recoverable: false, complete: complete.length, completeList: complete, basis,
      window: { months: [], id: basis },
      reason: `Projections need ${MIN_MONTHS} complete months of history — there ${complete.length === 1 ? 'is' : 'are'} ${complete.length}.`,
    }
  }

  const window = basisWindow(basis, instances, today, anchor)
  if (window.months.length < 2) {
    return {
      ok: false, recoverable: true, complete: complete.length, completeList: complete, basis, window,
      reason: window.reason || 'That basis covers fewer than two complete months.',
    }
  }

  const kinds = accountKinds(templates)
  const base = baselines(templates, instances, window.months, complete)
  const burn = burnRate(instances, templates, window)
  const committed = committedFrom(templates, instances, window.months)
  const observed = minObservedBurn(instances, templates, today)
  const minBurn = minBurnOverride != null && minBurnOverride !== ''
    ? Math.abs(Number(minBurnOverride))
    : observed.value

  const rates = derivedRates({
    income: base.income, bills: base.bills,
    burn: burn.ok ? burn.value : null,
    committed: committed.value, minBurn,
  })

  // Savings today: the most recent month that has one recorded, current month included.
  let savings = null, savingsAt = null, savingsEstimated = false
  for (let k = 0; k <= 24; k++) {
    const { y, m } = unmidx(midx(today.y, today.m) - k)
    const v = balanceAt(instances, y, m, 'savings', kinds)
    if (v != null) {
      savings = v; savingsAt = { y, m }
      savingsEstimated = instances.some((i) =>
        i.type === 'Balance' && i.year === y && i.month === m && i.estimated &&
        kinds.get(i.templateKey) === 'savings')
      break
    }
  }
  const hasSavingsAccount = [...kinds.values()].includes('savings')

  // How much the user's own six-month spending has actually swung. Reported as
  // a fact in the assumptions drawer; deliberately NOT drawn as a band around
  // the forecast, which would dress a spread of overlapping windows up as a
  // confidence interval it is not.
  const clean = (observed.windows || []).map((w) => w.value).filter((v) => v > 0)
  const burnRange = clean.length >= 2 ? { min: Math.min(...clean), max: Math.max(...clean), n: clean.length } : null

  const missionsOut = missionMath(missions, savings, rates, mode, today)
  const series = projectionSeries({
    savings, committed: rates.committed, maxPossible: rates.maxPossible,
    plan: missionsOut.plan, horizonMonths, today,
  })

  // What actually landed last month, against what was committed.
  const prev = addMonths(today.y, today.m, -1)
  const prevSavings = balanceAt(instances, prev.y, prev.m, 'savings', kinds)
  const prevPrev = addMonths(today.y, today.m, -2)
  const prevPrevSavings = balanceAt(instances, prevPrev.y, prevPrev.m, 'savings', kinds)
  const saved = prevSavings != null && prevPrevSavings != null
    ? round2(prevSavings - prevPrevSavings) : null

  return {
    ok: true, window, basis, mode,
    baselines: base, burn, committedDetail: committed, observedMinBurn: observed,
    minBurn, minBurnIsOverride: minBurnOverride != null && minBurnOverride !== '',
    rates, savings, savingsAt, savingsEstimated, hasSavingsAccount,
    saved, savedMonth: prev, burnRange,
    missions: missionsOut, series, horizonMonths,
    complete: complete.length, completeList: complete,
  }
}
