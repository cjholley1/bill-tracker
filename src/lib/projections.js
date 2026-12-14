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
import { dollars } from './money'
import { isMarkedContribution, towardSavings } from './savings'
import { paidWithOf, onCardIn, CARD_CATEGORY } from './paidWith'

export const ITEM_NOUN = {
  singular: 'mission', plural: 'missions', Singular: 'Mission', Plural: 'Missions',
}

// A monthly line that appeared in fewer than this share of the months it could
// have is sparse: it is forecast at what it actually averaged (see billerBaseline).
// At or above it the line is regular, and keeps its usual amount x its share.
export const SPARSE_BELOW = 0.5

// Minimum complete months of history before any forecast is offered.
export const MIN_MONTHS = 6

// Where the Projections screen remembers the chosen basis. The Spending Plan
// reads it too, so both tabs work from the same months.
export const BASIS_KEY = 'bt.projBasis'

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

// "The current value you entered" is the amount of ONE payment, the same thing
// the bill's own amount holds. A bill paid every month is its own monthly
// figure; a premium paid every six months is a sixth of itself a month. Reading
// a six-month premium as a monthly cost overstates the bill six times over.
// A schedule with no year-round rate (one-off, "when I say") is left as typed.
export const paysMonthly = (t) => (RATE_PER_MONTH[freqOf(t)] ?? 1) === 1
// How the forecast uses the "current value" typed on a bill. The bill sheet
// takes its label, note and badge from this one answer, and a test holds it to
// the maths below for every kind of bill, so the sheet cannot promise what the
// maths does not do.
//   'payment'  one payment, turned into a monthly figure by its schedule (billerBaseline)
//   'month'    the monthly figure (billerBaseline; rentalBaseline, whatever the schedule)
//   'oneoff'   not used: One-off keeps the bill out of the forecast (billerBaseline)
//   'amount'   not used: the marked contribution with a usual amount commits that amount (committedFrom)
//   'unmarked' not used: a transfer not marked as your savings contribution is not committed (committedFrom)
export function currentValueUse(t) {
  if (isContribution(t)) {
    if (!isMarkedContribution(t)) return 'unmarked'
    if (t.amount) return 'amount'
    return paysMonthly(t) ? 'month' : 'payment'
  }
  if (isRental(t)) return 'month'
  if (t.episodic === true) return 'oneoff'
  return paysMonthly(t) ? 'month' : 'payment'
}
export function overrideMonthly(t) {
  return round2(Math.abs(Number(t.currentOverride)) * (RATE_PER_MONTH[freqOf(t)] ?? 1))
}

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

// Transfers between your own accounts. Typed Transfer, never Expense -- counting a
// transfer to your own account as spending inflates every "out" figure in the app.
// Which one is the savings contribution is your mark (isMarkedContribution).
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
    sum += i.amount   // an overdrawn account counts against the total
    any = true
  }
  return any ? round2(sum) : null
}

/**
 * The savings balance in one month, and whether it is only a guess. The app
 * fills a month's balance in from the month before (plus any contribution ticked
 * paid) when the user has not typed it, and stamps that row `estimated`. A month
 * that holds any estimated savings row is estimated as a whole. Null when the
 * month holds no savings balance at all.
 */
export function savingsReading(instances, y, m, kinds) {
  let sum = 0, any = false, estimated = false
  for (const i of instances) {
    if (i.type !== 'Balance' || i.year !== y || i.month !== m || !i.amount) continue
    if (kinds.get(i.templateKey) !== 'savings') continue
    sum += i.amount // signed: an overdrawn savings account counts against the total
    any = true
    if (i.estimated) estimated = true
  }
  return any ? { value: round2(sum), estimated } : null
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
    sum += i.amount || 0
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
 * How often a monthly bill has actually shown up. Months in the window that
 * hold nothing recorded at all say nothing either way, so they are left out of
 * the count, and so are the months before the bill's first row: a bill created
 * in month ten has not "missed" nine months.
 *
 * A third paycheck slot, a refund, a once-a-year premium all have the same
 * signature here: a usual amount that appears in a few months of the window.
 * Counting that amount in full every month is what overstated capacity.
 */
function appearance(t, instances, months, appearedIn) {
  const inWin = inWindow(months)
  const recorded = new Set()
  let firstRow = Infinity
  for (const i of instances) {
    if (i.templateKey === t.key) firstRow = Math.min(firstRow, midx(i.year, i.month))
    if (i.type !== 'Balance' && i.amount && inWin(i)) recorded.add(midx(i.year, i.month))
  }
  const eligible = [...recorded].filter((k) => k >= firstRow).length
  return { appeared: appearedIn.size, of: Math.max(eligible, appearedIn.size) }
}

/**
 * One biller's monthly baseline.
 *
 * Median, not mean: with n around 12 a single anomalous month drags a mean
 * badly and the median ignores it. Fewer than 3 observations falls back to the
 * most recent value, flagged low-confidence. A `currentOverride` beats both --
 * a known present fact beats inference from history.
 *
 * A bill with no frequency set (or 'monthly') is expected every month, so its
 * usual amount is multiplied by the share of months it really appeared in: a
 * $900 premium seen once in a twelve-month window counts as $75 a month, not
 * $900. Bills with a declared interval are already spread by their rate. A
 * savings contribution is a plan, not a bill, so it is left alone.
 *
 * Where sparse ends and regular begins: a monthly line that appeared in fewer
 * than SPARSE_BELOW (half) of the months it could have is sparse and is forecast
 * at the sum of its amounts over those eligible months. At half or more it is
 * regular and keeps the usual amount x share above. A regular line has a usual
 * month for the median to find; a sparse one does not, and a median (or "latest")
 * of a few lumps is order-dependent and far from what the line actually did.
 */
export function billerBaseline(t, instances, months) {
  const oneOff = { value: null, method: 'episodic', n: null, confidence: 'n/a',
    reason: 'One-off — excluded from the monthly baseline', detail: 'Counted in history, not in the forecast' }
  // The One-off toggle comes first: it says "never treated as a monthly
  // figure", and a current value typed on the same bill must not put it back
  // in. A schedule with no rate (one-off, "when I say") still takes a typed
  // value, as it always has: that is the only way such a bill is counted.
  if (t.episodic === true) return oneOff
  if (t.currentOverride != null && t.currentOverride !== '') {
    return {
      value: overrideMonthly(t), method: 'override', n: null, confidence: 'stated',
      detail: paysMonthly(t) ? 'Current value you entered, overriding history'
        : 'Current payment you entered, turned into a monthly figure by its schedule',
    }
  }
  if (isEpisodic(t)) return oneOff

  const has = inWindow(months)
  const seen = []                           // { a: amount, k: month index }
  const appearedIn = new Set()
  for (const i of instances) {
    if (i.templateKey !== t.key || !has(i)) continue
    if (i.adhoc || i.isCredit) continue     // extras and refunds are not the recurring figure
    if (!i.amount) continue
    seen.push({ a: Math.abs(i.amount), k: midx(i.year, i.month) })
    appearedIn.add(midx(i.year, i.month))
  }
  // Oldest month first, so "the most recent value" means the latest month and
  // not whichever row the ledger happened to list last.
  seen.sort((x, y) => x.k - y.k)
  const obs = seen.map((x) => x.a)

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

  const spread = freqOf(t) === 'monthly' && !isContribution(t)
    ? appearance(t, instances, months, appearedIn) : null
  const share = spread ? spread.appeared / spread.of : 1
  const irregular = share < SPARSE_BELOW

  // A sparse line has no "usual" month to take a median of: a 19,000 refund and a
  // 500 one are both what the line did. What it averaged is the honest forecast,
  // the sum of its amounts over the months it could have appeared in. That is a
  // sum, so it does not care which amount came first (the old "latest x share"
  // gave 83 a month for 19,000 then 500 and 3,167 for 500 then 19,000; the
  // average is 1,625 either way over 12 months).
  if (irregular) {
    const sum = obs.reduce((s, x) => s + x, 0)
    return {
      value: round2(sum / spread.of), method: 'average', n: obs.length, rate,
      per: round2(sum / obs.length),
      share: round2(share), appeared: spread.appeared, of: spread.of,
      confidence: 'low',
      detail: `Appeared in ${spread.appeared} of ${spread.of} months: ${obs.length === 1 ? 'its amount' : `its ${obs.length} amounts, summed,`} spread over all ${spread.of} — set a frequency, or tick One-off`,
    }
  }

  const per = obs.length >= 3 ? median(obs) : obs[obs.length - 1]
  let detail = obs.length >= 3
    ? `Median of ${obs.length} amounts${rate !== 1 ? `, × ${round2(rate)}/mo` : ''}`
    : `Only ${obs.length} observation${obs.length === 1 ? '' : 's'} — using the most recent`
  if (share < 1) {
    detail += ` × appeared in ${spread.appeared} of ${spread.of} months`
  }
  return {
    value: round2(per * rate * share),
    method: obs.length >= 3 ? 'median' : 'latest',
    n: obs.length, rate, per: round2(per),
    share: round2(share), appeared: spread?.appeared ?? null, of: spread?.of ?? null,
    confidence: obs.length >= 3 ? 'ok' : 'low',
    detail,
  }
}

/**
 * Rent actually received. A row counts when it has an amount AND is ticked
 * received. The app fills every month's rent in at the expected figure, unticked,
 * so an amount alone only says what was expected. Looked at from a closed month,
 * an unticked rent is one that never arrived (or was never confirmed): counting
 * it makes a vacant unit read as let.
 */
export const rentReceived = (i) => !!i.amount && !!i.paid

/**
 * Rental income: ratchet x occupancy.
 *
 * Rents ratchet up and never down, and vacancies happen. A plain average
 * conflates the two and understates both, by hundreds a month on a small
 * portfolio. So take the current rent as the highest of
 * the last three payments actually received, and scale it by how much of the
 * time the unit has been let.
 *
 * Neither figure looks at the selected basis. The ratchet is the last three
 * payments in all history, so a unit that has been empty for the whole of a 3m or
 * 6m basis still has a rent to forecast (its vacancy is what occupancy is for).
 * Occupancy is the one figure that genuinely wants years, so it counts every
 * complete month on record from the unit's first row on. A month with no row at
 * all is an empty month, not a missing one: the spreadsheet import skipped zero
 * and blank cells, so the vacancies from before the app have no rows. Counting
 * only the rows that exist read every unit as let in the years that were never
 * imported.
 *
 * Only rent ticked received counts, in both figures. Months where an amount sits
 * unticked, and none was received, are counted as empty and reported, so a rent
 * that never came cannot pass for one that did. (The everyday-spending plug is the
 * one place that does not go by the tick: see burnRate.)
 */
export function rentalBaseline(t, instances, months, allMonths) {
  if (t.currentOverride != null && t.currentOverride !== '') {
    return { value: Math.abs(Number(t.currentOverride)), method: 'override', confidence: 'stated',
      detail: 'Current rent you entered, overriding history' }
  }

  // Closed months only: rows for the current month and later are still forecasts.
  const closed = allMonths.length ? allMonths : months
  const inClosed = inWindow(closed)
  const rows = instances
    .filter((i) => i.templateKey === t.key && !i.adhoc && inClosed(i))
    .sort((a, b) => midx(a.year, a.month) - midx(b.year, b.month))

  const got = rows.filter(rentReceived)
  if (!got.length) {
    return { value: null, method: 'none', confidence: 'none', reason: 'No rent received on record' }
  }
  const currentRent = Math.max(...got.slice(-3).map((i) => Math.abs(i.amount)))
  const last = got[got.length - 1]

  const firstRow = midx(rows[0].year, rows[0].month)
  const occMonths = closed.filter(({ y, m }) => midx(y, m) >= firstRow)
  const letSet = new Set(got.map((i) => midx(i.year, i.month)))
  const let_ = letSet.size
  // A month that also holds a received row is let, so it is not "counted as empty".
  const unreceived = new Set(rows.filter((i) => i.amount && !i.paid)
    .map((i) => midx(i.year, i.month)).filter((k) => !letSet.has(k))).size

  let detail = `Ratchet $${Math.round(currentRent)} × occupancy ${let_}/${occMonths.length}`
  const inWin = inWindow(months)
  if (!inWin(last)) detail += `, last rent received ${last.year}-${String(last.month).padStart(2, '0')}`
  if (unreceived) detail += `, ${unreceived} mo entered but not ticked received counted as empty`
  return {
    value: round2(currentRent * (let_ / occMonths.length)),
    method: 'ratchet', confidence: occMonths.length >= 12 ? 'ok' : 'low',
    currentRent: round2(currentRent), occupancy: let_ / occMonths.length,
    occMonths: occMonths.length, letMonths: let_, unreceivedMonths: unreceived,
    detail,
  }
}

/**
 * The share of `months` in which a bill paid with a card was NOT on it: the
 * months whose card payments do not hold its money, because the mark had not
 * begun (or the card's last month had passed). 0 for a mark that covers every
 * month, 1 for one that covers none.
 */
export function bankShare(state, months) {
  if (!months.length) return 1
  return months.filter(({ y, m }) => !onCardIn(state, y, m)).length / months.length
}

/**
 * Every active biller's monthly baseline, with the reasoning attached.
 *
 * A bill paid with a card (lib/paidWith.js) keeps its row, so its cost is still
 * shown. Its money is counted once. The card's baseline comes from the card's
 * payments in the window, and those hold the bill only for the months the mark
 * covered; for the other months the bill left the bank on its own, and everyday
 * spending (burnRate) is worked out with it as a bill. So the bill is in `bills`
 * for that share of the window (`row.inBills`) and left out for the rest, and
 * Capacity comes out the same whatever month the mark says it began.
 *
 * `opts.flowMonths` are the months whose flows everyday spending is worked out
 * from (burnRate); without them, `months`. `opts.today` decides whether a mark
 * has begun: one that starts in a later month is not on a card yet, so the row
 * says nothing about a card. Without `today`, a mark that holds counts as begun.
 * @returns { income, bills, rows, unresolved }
 */
export function baselines(templates, instances, months, allMonths, opts = {}) {
  const flowMonths = opts.flowMonths || months
  const today = opts.today || null
  const rows = []
  let income = 0, bills = 0
  const unresolved = []
  const byKey = new Map(templates.map((x) => [x.key, x]))

  for (const t of templates) {
    if (!t.active) continue
    if (t.type === 'Balance') continue
    const r = isRental(t)
      ? { ...rentalBaseline(t, instances, months, allMonths), rental: true }
      : billerBaseline(t, instances, months)
    const row = { key: t.key, name: t.name, type: t.type, category: t.category,
      episodic: isEpisodic(t), frequency: freqOf(t), valueUse: currentValueUse(t), ...r }
    let share = 1 // of this bill's baseline that is a bill of its own
    if (t.paidWith) {
      const pw = paidWithOf(t, byKey)
      if (pw.state === 'card' && (!today || onCardIn(pw, today.y, today.m))) {
        share = bankShare(pw, flowMonths)
        row.onCard = { key: pw.card.key, name: pw.card.name }
        row.cardSince = pw.since
        row.inBills = r.value == null ? null : round2(r.value * share)
      }
    }
    rows.push(row)
    if (row.onCard && (r.value == null || !share)) continue

    if (r.value == null) {
      if (!row.episodic && !isContribution(t)) unresolved.push(row)
      continue
    }
    // billerBaseline reports magnitudes, which is what the UI wants to print.
    // The app's sign convention is applied here instead, so `bills` is negative
    // and capacity is a plain income + bills − burn.
    if (t.type === 'Income') income += r.value
    else if (t.type === 'Expense') bills -= row.onCard ? row.inBills : r.value
    // Transfers are neither: a savings contribution is not spending.
  }

  return { income: round2(income), bills: round2(bills), rows, unresolved }
}

/**
 * The committed monthly savings contribution: the live transfer bills you marked
 * as your savings contribution, summed. Only what you say counts: a bill's usual
 * amount, in its direction (a planned withdrawal commits a minus), or with none
 * the current value you typed, or else $0. Never worked out from history, so the
 * basis cannot move it. value null means nothing is marked, and Projections asks
 * you to mark or create one.
 */
export function committedFrom(templates) {
  const rows = templates.filter((t) => t.active && isMarkedContribution(t))
  if (!rows.length) {
    return { value: null, reason: 'No transfer marked as your savings contribution', rows: [] }
  }
  let sum = 0
  const detail = []
  for (const t of rows) {
    // A biweekly $250 contribution is 26/12 of $250 a month.
    const rate = RATE_PER_MONTH[freqOf(t)] ?? 1
    let v, how
    if (t.amount) {
      v = round2(towardSavings(t.amount) * rate)
      how = rate === 1 ? 'stated on the biller' : `stated on the biller, × ${round2(rate)}/mo`
    } else if (t.currentOverride != null && t.currentOverride !== '') {
      v = overrideMonthly(t)
      how = 'current value you entered'
    } else {
      v = 0
      how = 'no usual amount: type one to set what you save'
    }
    sum += v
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
 * Balances are entered near the 1st of each month, so the balance of month M is
 * where the money stood as month M began. The first and last months of the
 * window therefore bound n-1 months of flows, not n: the last month's income
 * and bills have not yet landed in the last balance. The plug sums the flows of
 * the first n-1 months and divides by n-1, so both sides of the equation cover
 * the same stretch of time. (Summing all n months of flows against the n-1
 * intervals between the balances added one month's net, divided by n, to every
 * figure: +$2,000 a month of savings read as $167 of spending on 12m and $333
 * on 6m, for a household that spent nothing.) Real balance-to-balance data
 * agrees with start-of-month entry: matching each month's change in balance to
 * that month's flows leaves roughly half the scatter of matching it to the
 * following month's.
 *
 * A savings account opened part-way through the window is left out of the change
 * in balance (see below), yet the transfers that fed it did leave the tracked
 * accounts. Those transfers are taken out of the plug: the month before the
 * account's first balance (which already holds that month's transfer) up to that
 * opening balance, and the months since up to what the account has gained, so
 * saving into a new account, opening deposit included, never reads as spending
 * on groceries.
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
  const flowMonths = used.slice(0, -1)
  const inBalances = inWindow(used)
  const inFlows = inWindow(flowMonths)

  // Savings accounts that first appear part-way through, and what moved in.
  const kinds = accountKinds(templates)
  const opened = skippedKeys.filter((k) => !startKeys.has(k) && endKeys.has(k) && kinds.get(k) === 'savings')
  let movedIn = 0
  if (opened.length) {
    // A balance is where the money stood as its month began, so the first balance
    // an account shows already holds what was transferred in the month BEFORE it
    // first appears (its opening deposit). That month's transfers count, up to
    // that opening balance. The transfers from the month it appears onward count
    // up to what the account has gained since. Each stretch is capped by what the
    // account really holds, so a transfer to somewhere else cannot be taken out.
    const openMonths = new Set()
    let since = Infinity, opening = 0, grew = 0
    for (const k of opened) {
      const at = used.find((u) => balanceKeysAt(instances, u.y, u.m).has(k))
      const first = balanceOfKeys(instances, at.y, at.m, new Set([k]))
      openMonths.add(midx(at.y, at.m) - 1)
      since = Math.min(since, midx(at.y, at.m))
      opening += first
      grew += Math.max(0, balanceOfKeys(instances, last.y, last.m, new Set([k])) - first)
    }
    let sentOpening = 0, sentSince = 0
    for (const i of instances) {
      if (i.type !== 'Transfer' || !inFlows(i)) continue
      const k = midx(i.year, i.month)
      // Each transfer in its direction: money taken back out of savings is not
      // money moved in. A stretch that took out more than it put in moved nothing.
      if (openMonths.has(k)) sentOpening += towardSavings(i.amount)
      else if (k >= since) sentSince += towardSavings(i.amount)
    }
    movedIn = Math.min(Math.max(0, sentOpening), opening) + Math.min(Math.max(0, sentSince), grew)
  }

  let income = 0, bills = 0, episodicIncome = 0, episodicBills = 0, estimated = 0, cardBills = 0
  for (const i of instances) {
    if (i.type === 'Balance') { if (inBalances(i) && i.estimated) estimated++; continue }
    if (!inFlows(i)) continue
    if (i.type === 'Transfer') continue        // moving your own money is not a flow
    // A bill on a card left the accounts inside the card payment, which is a
    // bill here already. Counting it as well read as money that never left.
    if (i.onCard) { cardBills += i.isCredit ? Math.abs(i.amount || 0) : -Math.abs(i.amount || 0); continue }
    const ep = episodicKeys.has(i.templateKey) || (i.templateKey == null && !!i.adhoc)
    const a = i.amount || 0
    if (i.type === 'Income') {
      // Every income row with an amount counts here, ticked or not, rent and pay
      // alike. A tick is not what moves money, and forgetting to tick is far
      // likelier than a rent that never came: leaving an unticked rent out would
      // read money that did arrive as money that was never there, and so shrink
      // everyday spending and raise Capacity. (Occupancy, the ratchet and the
      // Properties figures do go by the tick: they are about whether a unit was
      // let, which a month's own balance cannot say.)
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

  const untracked = round2((income + bills) - movedIn - (balanceEnd - balanceStart))
  const n = flowMonths.length
  return {
    ok: true, months: n, from: used[0], flowTo: flowMonths[n - 1], to: last,
    income: round2(income), bills: round2(bills), cardBills: round2(cardBills), movedToNewAccounts: round2(movedIn),
    balanceStart, balanceEnd, balanceDelta: round2(balanceEnd - balanceStart),
    episodicIncome: round2(episodicIncome), episodicBills: round2(episodicBills),
    excludedEpisodic: !!window.excludeEpisodic,
    untracked, value: round2(untracked / n),
    estimatedBalances: estimated,
    accounts: common.size,
    skippedAccounts: skippedKeys.map((k) =>
      templates.find((t) => t.key === k)?.name || k),
    confidence: used.length >= 6 ? 'ok' : 'low',
  }
}

/** The months of `months` whose flows a burnRate result was worked out from. */
export function flowMonthsOf(months, burn) {
  if (!burn?.ok) return months
  const a = midx(burn.from.y, burn.from.m), b = midx(burn.flowTo.y, burn.flowTo.m)
  return months.filter(({ y, m }) => midx(y, m) >= a && midx(y, m) <= b)
}

/**
 * For a bill paid with a card from a month inside history, each six-month
 * stretch paid it from the bank for its own share of months, while the forecast's
 * bills hold it for the basis window's share (baselines). Leanest = income − bills
 * − a stretch's everyday spending is only true if the stretch's figure carries the
 * difference, so this is what is added to it. Zero when no mark began inside the
 * history, so it changes nothing then.
 */
export function cardShareAdjust(rows, templates, flowMonths) {
  const byKey = new Map(templates.map((x) => [x.key, x]))
  const marked = rows.filter((r) => r.onCard && r.value != null && r.type === 'Expense')
    .map((r) => ({ value: r.value, state: paidWithOf(byKey.get(r.key), byKey) }))
    .filter((x) => x.state.state === 'card')
  if (!marked.length) return null
  const base = marked.map((x) => bankShare(x.state, flowMonths))
  return (months) => marked.reduce((s, x, i) => s + x.value * (bankShare(x.state, months) - base[i]), 0)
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
 * same windows is more credible. The absolute minimum is still reported so
 * nothing is hidden.
 *
 * A window is six months of spending, which takes seven monthly balances (see
 * burnRate), and the seven months must be consecutive calendar months. Months
 * with no rows at all are not in the list, so without that check a "six-month"
 * stretch could quietly span a gap of a year or more.
 *
 * Windows whose plug is zero or negative are dropped outright -- negative
 * spending is impossible.
 */
export function minObservedBurn(instances, templates, today, floor = 1, adjust = null) {
  const all = completeMonths(instances, today)
  const span = MIN_MONTHS + 1
  if (all.length < span) return { value: null, reason: 'Not enough history yet' }
  const windows = []
  let lowest = null
  for (let end = span - 1; end < all.length; end++) {
    const months = all.slice(end - span + 1, end + 1)
    if (midx(months[span - 1].y, months[span - 1].m) - midx(months[0].y, months[0].m) !== span - 1) continue
    const b = burnRate(instances, templates, { months, excludeEpisodic: false })
    if (!b.ok || b.months < MIN_MONTHS) continue
    const r = adjust ? { ...b, value: round2(b.value + adjust(flowMonthsOf(months, b))) } : b
    // `spend` is the stretch's own everyday spending; `value` is what it is
    // ranked by, which differs only by the adjustment above.
    windows.push({ to: r.flowTo, from: r.from, value: r.value, spend: b.value })
    if (r.value < floor) continue
    if (!lowest || r.value < lowest.value) lowest = { value: r.value, from: r.from, to: r.flowTo }
  }
  const clean = windows.map((w) => w.value).filter((v) => v >= floor)
  if (!clean.length) return { value: null, reason: 'No clean six-month window on record', windows }
  const value = round2(percentile(clean, 0.25))
  // The window that sits closest to the quartile, for "ended <month>" labelling.
  const nearest = windows.filter((w) => w.value >= floor)
    .sort((a, b) => Math.abs(a.value - value) - Math.abs(b.value - value))[0]
  const adjusted = windows.some((w) => w.value !== w.spend)
  return { value, absoluteMin: lowest?.value ?? null, n: clean.length, from: nearest?.from, to: nearest?.to, windows, adjusted }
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

// ------------------------------------------------------------------------ saved

// How many landing months back Saved will look for a pair of recorded balances.
const SAVED_LOOKBACK = 3

/**
 * What actually landed in savings, from two balances the user recorded.
 *
 * A month's balance is where the money stood as that month began. So what landed
 * during November is the December balance minus the November one, and it is
 * known as soon as December's balance is typed. (Taking November minus October
 * and calling it November's, as this used to, was a month late: it was October's
 * saving, and it hid a short November until the new balance came in.)
 *
 * A balance the app filled in itself is a guess. Against a guess Saved would just
 * echo the contribution that was ticked paid, so it would read exactly on target
 * whatever really happened. Only two recorded balances count. The newest landing
 * month that has both is used; if that is not the latest month, `blocked` says
 * why the latest could not be, so the screen can say so rather than quietly
 * showing an older month. With no recorded pair in the look-back, saved is null.
 */
export function savedFrom(instances, kinds, today) {
  const cands = []
  for (let k = 0; k < SAVED_LOOKBACK; k++) {
    const landed = addMonths(today.y, today.m, -1 - k)
    const end = addMonths(landed.y, landed.m, 1)
    cands.push({
      landed, end,
      from: savingsReading(instances, landed.y, landed.m, kinds),
      to: savingsReading(instances, end.y, end.m, kinds),
    })
  }
  const usable = (c) => c.from && c.to && !c.from.estimated && !c.to.estimated
  const firm = cands.find(usable)
  const newest = cands[0]

  let blocked = null
  if (firm !== newest) {
    const { from, to } = newest
    blocked = !to ? { month: newest.end, why: 'missing' }
      : !from ? { month: newest.landed, why: 'missing' }
        : to.estimated ? { month: newest.end, why: 'estimated' }
          : { month: newest.landed, why: 'estimated' }
    blocked.landed = newest.landed
    // What the guess would have said, for the working. Never shown as the figure.
    if (newest.from && newest.to) blocked.guess = round2(newest.to.value - newest.from.value)
  }
  return {
    saved: firm ? round2(firm.to.value - firm.from.value) : null,
    savedMonth: (firm || newest).landed,
    savedBlocked: blocked,
  }
}

/**
 * Money set aside for missions that fell due in one month. A ticked mission and
 * an achieved one both mean the money was meant to leave then; lapsed, dropped
 * and unticked ones do not.
 */
export function missionMoneyIn(missions, month) {
  const items = (missions || [])
    .filter((g) => g.targetDate && g.targetDate.year === month.y && g.targetDate.month === month.m &&
      ((g.status || 'active') === 'achieved' || ((g.status || 'active') === 'active' && g.checked)))
    .map((g) => ({ description: g.description || 'Untitled', amount: Math.abs(g.targetAmount || 0) }))
  return { items, total: round2(items.reduce((s, x) => s + x.amount, 0)) }
}

// -------------------------------------------------------------------- missions

export const MISSION_STATUS = ['active', 'achieved', 'lapsed', 'abandoned']

export const monthsUntil = (target, today) =>
  midx(target.year, target.month) - midx(today.y, today.m)

/**
 * Per-mission requirement, reachability, and the headline.
 *
 * Two figures come out. `headline` follows the chosen mode: Cumulative stacks each
 * mission on the ones before it, Individual judges each as if it were the only
 * one, so there it is only the largest single requirement and says nothing about
 * what all of them need together. `together` is always the stacked figure, so
 * the screen can say what the missions need at once whichever mode is on.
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
      checked: checked.length, overCapacity: false, together: null,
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

  // The stacked figure, whatever the mode. In Cumulative it is the headline.
  let stacked = 0
  const together = reachable.length
    ? Math.max(...reachable.map((g) => {
      stacked += g.targetAmount
      return round2(Math.max(0, (stacked - savings) / g.months))
    }))
    : null
  const overCapacity = together != null && max != null && together > max

  return {
    rows: all.sort((a, b) => midx(a.targetDate.year, a.targetDate.month) - midx(b.targetDate.year, b.targetDate.month)),
    plan: rows, unreachable, headline, together, mode, savings, checked: checked.length,
    // Individually possible, collectively not -- worth saying out loud. Judged on
    // the stacked figure, so it can fire in either mode.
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
 * The part of the projection that comes from the ledger alone: the baselines,
 * the plug, the leanest stretch, the rates, the savings balance and what landed
 * in it. It does not depend on the missions, the mode or the horizon, so the
 * screen works it out once and re-uses it when a mission is ticked. The history
 * scan (minObservedBurn) is the expensive part and lives here.
 *
 * Returns `{ ok: false, reason }` rather than a shape full of zeroes when there
 * is not enough history to say anything.
 */
export function buildHistory({ templates, instances, today, basis = '12m', anchor = null, minBurnOverride = null }) {
  // Two very different failures, and the UI must not treat them alike.
  // `recoverable: false` means there is genuinely nothing to forecast on and no
  // control could change that. `recoverable: true` means the chosen basis is
  // empty -- the user has to be given a way back, or the screen is a trap.
  const complete = completeMonths(instances, today)
  if (complete.length < MIN_MONTHS) {
    return {
      ok: false, recoverable: false, complete: complete.length, completeList: complete, basis,
      window: { months: [], id: basis },
      reason: `Forecasts need ${MIN_MONTHS} complete months of history — there ${complete.length === 1 ? 'is' : 'are'} ${complete.length}.`,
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
  const burn = burnRate(instances, templates, window)
  const flowMonths = flowMonthsOf(window.months, burn)
  const base = baselines(templates, instances, window.months, complete, { today, flowMonths })
  const committed = committedFrom(templates)
  const observed = minObservedBurn(instances, templates, today, 1,
    cardShareAdjust(base.rows, templates, flowMonths))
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
  const clean = (observed.windows || []).map((w) => w.spend).filter((v) => v > 0)
  const burnRange = clean.length >= 2 ? { min: Math.min(...clean), max: Math.max(...clean), n: clean.length } : null

  // What actually landed in savings, against what was committed.
  const { saved, savedMonth, savedBlocked } = savedFrom(instances, kinds, today)

  return {
    ok: true, window, basis,
    baselines: base, burn, committedDetail: committed, observedMinBurn: observed,
    minBurn, minBurnIsOverride: minBurnOverride != null && minBurnOverride !== '',
    rates, savings, savingsAt, savingsEstimated, hasSavingsAccount,
    saved, savedMonth, savedBlocked, burnRange,
    complete: complete.length, completeList: complete,
  }
}

/**
 * The part that depends on the missions, the mode and the horizon. Cheap, and
 * safe to redo on every tick. Hands back the history untouched when it is not ok.
 */
export function applyMissions(h, { missions, today, mode = 'cumulative', horizonMonths = 60 }) {
  if (!h.ok) return h
  const missionsOut = missionMath(missions, h.savings, h.rates, mode, today)
  const series = projectionSeries({
    savings: h.savings, committed: h.rates.committed, maxPossible: h.rates.maxPossible,
    plan: missionsOut.plan, horizonMonths, today,
  })

  // A mission falling due in the month Saved describes makes Saved ambiguous.
  // If its money came out of savings, more went in than the balance shows; if
  // it was paid from elsewhere, the balance is the whole story. The ledger
  // cannot tell which, so both readings are handed to the screen and neither is
  // picked. No commitment is judged as a commitment of nothing: savings should
  // at least not fall. Everything here is worked out from the whole dollars the
  // screen prints: Saved, Committed and each mission's amount, each rounded as
  // it is printed. So the sums add up on screen, and two months that look the
  // same can never get different verdicts.
  //   committed   the commitment in printed dollars (0 when there is none)
  //   ifSpent     what went in if the mission money came out of savings
  //   short       short on BOTH readings, by this many dollars (else null)
  //   shortIfNot  short only if it was paid from elsewhere (else null)
  let savedMissions = null
  if (h.saved != null) {
    const out = missionMoneyIn(missions, h.savedMonth)
    const c = dollars(h.rates.committed), saved = dollars(h.saved)
    const printed = out.items.reduce((s, x) => s + dollars(x.amount), 0)
    if (printed > 0 && saved < c) {
      const ifSpent = saved + printed
      const covered = ifSpent >= c
      savedMissions = {
        ...out, committed: c, ifSpent,
        short: covered ? null : c - ifSpent,
        shortIfNot: covered ? c - saved : null,
      }
    }
  }

  return { ...h, mode, missions: missionsOut, series, horizonMonths, savedMissions }
}

/** Everything the Projections screen needs, in one call. */
export function buildProjection(args) {
  return applyMissions(buildHistory(args), args)
}

// ---------------------------------------------------------------------- plan


/**
 * The Spending Plan's starting figures, taken from the same recurring baselines
 * Projections uses, so the two tabs start from one set of numbers: one-offs left
 * out, rent counted by occupancy, sparse bills spread over the months they cover.
 *
 * What the Plan does with the remainder is its own business -- it divides it
 * between envelopes -- but "what is left after bills" is not allowed to mean two
 * things. `everyday` and `capacity` are Projections' measured figures, so the
 * Plan can say how its envelopes compare with what the household really spends.
 */
export function planFigures(h) {
  return planFiguresOf(h)
}

/**
 * The typical month as the Plan tab reads it: on the basis chosen on Missions
 * (`basis`, the stored choice), or the last 12 months when that basis holds
 * nothing. One call for every screen that shows the envelopes in dollars.
 */
export function typicalFigures({ templates, instances, today, anchor = null, minBurnOverride = null, basis = null }) {
  const args = { templates, instances, today, anchor, minBurnOverride }
  let h = buildHistory({ ...args, basis: basis || '12m' })
  if (!h.ok) h = buildHistory({ ...args, basis: '12m' })
  return planFiguresOf(h)
}

function planFiguresOf(h) {
  if (!h || !h.ok) return null
  const { income, bills } = h.baselines
  const cardPayments = round2(h.baselines.rows
    .filter((r) => r.type === 'Expense' && r.category === CARD_CATEGORY && r.value != null)
    .reduce((s, r) => s + r.value, 0))
  // Bills marked as paid with a card. `count` and `value` are the ones left out
  // of `bills`, and by how much, because the card payments above hold them;
  // `kept` is what stays in `bills` for the months before a mark began
  // (baselines). `unpaid` are left out on a card with no payment in the window.
  const marked = h.baselines.rows.filter((r) => r.onCard && r.value != null)
  const out = marked.filter((r) => r.value - (r.inBills || 0) > 0)
  // A card's figure that rests on no payment in the window (only the amount
  // typed on the card) is not a payment that holds anything.
  const paidCards = new Set(h.baselines.rows.filter((r) => r.type === 'Expense' && r.value > 0 &&
    (r.method === 'override' || r.n > 0)).map((r) => r.key))
  const unpaid = out.filter((r) => !paidCards.has(r.onCard.key))
  const onCards = {
    count: out.length, value: round2(out.reduce((s, r) => s + r.value - (r.inBills || 0), 0)),
    kept: round2(marked.reduce((s, r) => s + (r.inBills || 0), 0)),
    unpaid: { count: unpaid.length, value: round2(unpaid.reduce((s, r) => s + r.value - (r.inBills || 0), 0)),
      cards: [...new Set(unpaid.map((r) => r.onCard.name))] },
  }
  return {
    income, bills, remainder: round2(income + bills), cardPayments, onCards,
    everyday: h.burn.ok ? h.burn.value : null,
    capacity: h.rates.capacity,
    committed: h.rates.committed,
    months: h.window.months.length,
    from: h.window.months[0], to: h.window.months.at(-1),
  }
}
