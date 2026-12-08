// The Trends screen's read of the household: the Health, Flow and Long views.
// Every figure those views show is worked out here, from one ledger of months,
// so the views agree with each other by construction (the flow parts sum to
// income, a year's squares sum to that year's bar, kept is income less spending
// everywhere, the cushion is the cash chart's last point over average spending).
// Display-only: nothing here feeds a write path.
//
// Money is held in integer cents throughout, so sums never drift; a figure that
// is an average (a total over a number of months) may carry a fraction of a cent
// and is rounded only where it is shown.
//
// Definitions, the same as the rest of Trends (lib/trends.js, calc.monthTotals):
//   income    Income rows, transfers and balance rows left out
//   spending  Expense rows less refunds. A bill on a card is inside its card's
//             payment, so it is not counted again on its own (it is in its own
//             group, and the same money comes off Credit Card).
//   kept      income less spending. Money moved to savings is part of it: a
//             transfer is neither income nor spending.
//   cash      checking plus savings: every balance row of the month
// Averages and verdicts use complete months only: the current month is still
// being lived in. A balance is a reading, not a flow, so the cash figures read
// the latest month that holds one, the current month included.
import { addMonths, MONTHS, MONTHS_FULL } from './dates'
import { accountKindOf, accountKinds, savingsReading, midx, unmidx } from './projections'
import { CARD_CATEGORY } from './paidWith'
import { towardSavings } from './savings'
import { fmtSigned } from './money'
import { debtBills } from './debt'

// ------------------------------------------------------------------ yardsticks

// Rules of thumb, each shown on screen with its value. They are yardsticks, not advice.
export const YARDSTICKS = Object.freeze({
  // cents kept of each dollar: 15 or more on track, 10 to 15 watch, under 10 act
  kept: Object.freeze({ onTrack: 15, watch: 10 }),
  // months of spending in checking and savings: 6 or more on track, 3 to 6 watch, under 3 act
  cushion: Object.freeze({ onTrack: 6, watch: 3 }),
  // spending growth against income growth: at or under on track, above watch,
  // more than this many points above act
  growth: Object.freeze({ act: 5 }),
  // share of income to bills that do not move: 50% or less on track, 50 to 65 watch, above 65 act
  fixed: Object.freeze({ onTrack: 50, watch: 65 }),
  // share of income to debt payments: 36% or less on track, 36 to 43 watch, above 43 act (the
  // lenders' common debt-to-income rule of thumb, which they read against income before tax; here
  // it is read against the income on record, which may be take-home pay)
  debt: Object.freeze({ onTrack: 36, watch: 43 }),
})

// The window every average and verdict reads: the last 12 complete months.
export const WINDOW = 12
// The fewest months a rolling point or a year-on-year comparison is drawn from.
export const MIN_MONTHS = 3
// A bill counts as one that does not move when every time it came due in the
// window it was the same amount to within this share of its largest amount, and
// it came due at least twice. A bill on a card is inside the card payment,
// which moves, so it is not counted on its own.
export const FIXED_TOLERANCE = 0.01
export const FIXED_MIN_TIMES = 2
// A bill repriced once in a while (a mortgage whose escrow changes, an insurance
// renewal, a rent rise) still does not move: steady at one amount, then steady at
// the next. Each stretch at one amount must run at least this many times, except
// the first and last, which the window's edges may cut short.
export const FIXED_MIN_STRETCH = 3
// A balance not typed in a month (a row the app filled in, stamped estimated, or no row at all) is
// carried from the last one typed. At the end of the record it is carried for at most this many
// months; after that the account is left out of cash and named as missing (an emptied or closed
// account, or one nobody has typed in a year, must not hold the cushion up).
export const CARRY_MONTHS = 2
// How many of the bills the fixed-bill rule left out for a changed amount are named on the card.
export const LEFT_OUT_NAMED = 3
// A left-out bill looks repriced, and is named, when its amounts form at most this many runs at one
// amount (two or three prices, each held for a while); one that changes every time is not named.
export const REPRICED_MAX_RUNS = 3
// A group whose average a month moved less than this is not a lever (rounding-level noise).
export const LEVER_MIN_CENTS = 500
// A finding is shown only when it is worth at least this much a month.
export const FINDING_MIN_CENTS = 2000

export const RENTALS = 'Rentals'
export const OTHER = 'Other'
// Group colours, in this order, never cycled; past six groups the rest fold into Other.
export const GROUP_COLORS = Object.freeze(['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#9887ef'])

/** 'ok' | 'watch' | 'act', judged on the figure as shown. */
export function keptVerdict(cents) {
  if (cents == null) return null
  return cents >= YARDSTICKS.kept.onTrack ? 'ok' : cents >= YARDSTICKS.kept.watch ? 'watch' : 'act'
}
export function cushionVerdict(months) {
  if (months == null) return null
  return months >= YARDSTICKS.cushion.onTrack ? 'ok' : months >= YARDSTICKS.cushion.watch ? 'watch' : 'act'
}
export function growthVerdict(spendPct, incomePct) {
  if (spendPct == null || incomePct == null) return null
  const over = Math.round((spendPct - incomePct) * 10) / 10
  return over <= 0 ? 'ok' : over > YARDSTICKS.growth.act ? 'act' : 'watch'
}
export function fixedVerdict(pct) {
  if (pct == null) return null
  return pct <= YARDSTICKS.fixed.onTrack ? 'ok' : pct <= YARDSTICKS.fixed.watch ? 'watch' : 'act'
}
export function debtVerdict(pct) {
  if (pct == null) return null
  return pct <= YARDSTICKS.debt.onTrack ? 'ok' : pct <= YARDSTICKS.debt.watch ? 'watch' : 'act'
}
/** On track when every rental's net is zero or better; act when they are negative together; watch otherwise. */
export function rentalsVerdict(nets) {
  if (!nets || !nets.length) return null
  if (nets.every((n) => n >= 0)) return 'ok'
  return nets.reduce((s, n) => s + n, 0) < 0 ? 'act' : 'watch'
}

// ---------------------------------------------------------------- the ledger

const cents = (n) => Math.round((Number(n) || 0) * 100)
const isTransfer = (i) => i.type === 'Transfer' || i.category === 'Transfer'

function emptyRental() { return { rent: 0, cost: 0 } }

/** One month's figures from its rows. */
export function monthFigures(list, rentalSet, kindOf) {
  let income = 0, spend = 0, toSavings = 0
  let cash = 0, anyCash = false, cashEst = false
  let savings = 0, anySavings = false, savingsEst = false
  const groups = new Map()
  const rentals = new Map()
  const accounts = new Map() // each account's own balance this month, for carrying into a month where it is not yet entered
  const addGroup = (g, v) => groups.set(g, (groups.get(g) || 0) + v)
  const rental = (g) => { if (!rentals.has(g)) rentals.set(g, emptyRental()); return rentals.get(g) }
  for (const i of list || []) {
    if (i.type === 'Balance') {
      // A balance entered as $0 reads as $0, as the app's own back-fill carries it. A row with no
      // figure, or a $0 still marked estimated (a new account's first row: "not recorded yet"), holds
      // nothing anyone typed and is left out.
      if (i.amount == null || i.amount === '' || (!Number(i.amount) && i.estimated)) continue
      const v = cents(i.amount)
      const isSavings = kindOf(i) === 'savings'
      cash += v; anyCash = true
      if (i.estimated) cashEst = true
      if (isSavings) { savings += v; anySavings = true; if (i.estimated) savingsEst = true }
      const a = accounts.get(billKey(i)) || { v: 0, savings: isSavings, name: i.name, typed: true }
      a.v += v
      if (i.estimated) a.typed = false
      accounts.set(billKey(i), a)
      continue
    }
    if (isTransfer(i)) { toSavings += cents(towardSavings(i.amount)); continue }
    const isRental = rentalSet.has(i.category)
    if (i.type === 'Income') {
      const v = Math.abs(cents(i.amount))
      if (isRental) rental(i.category).rent += v // a rental's own rows count against it, card or not
      if (!i.onCard) income += v
      continue
    }
    if (i.type !== 'Expense') continue
    const v = i.isCredit ? -Math.abs(cents(i.amount)) : Math.abs(cents(i.amount))
    if (isRental) rental(i.category).cost += v
    if (i.onCard) addGroup(CARD_CATEGORY, -v)
    else spend += v
    addGroup(isRental ? RENTALS : i.category, v)
  }
  return {
    income, spend, kept: income - spend, toSavings, groups, rentals, accounts,
    cash: anyCash ? cash : null, cashEst: anyCash && cashEst,
    savings: anySavings ? savings : null, savingsEst: anySavings && savingsEst,
  }
}

/**
 * Every month on record up to and including today's, oldest first, each with
 * its figures. `complete` is false for the current month. Months after today's
 * are left out (they hold forecasts, not what happened).
 */
export function buildLedger({ instances = [], templates = [], rentalGroups = [], today }) {
  const kinds = new Map((templates || []).map((t) => [t.key, accountKindOf(t)]))
  const kindOf = (i) => kinds.get(i.templateKey) ?? accountKindOf({ name: i.name })
  const rentalSet = new Set(rentalGroups)
  const projKinds = accountKinds(templates || [])
  const now = midx(today.y, today.m)
  const byIdx = new Map()
  for (const i of instances || []) {
    const ix = midx(i.year, i.month)
    if (!Number.isFinite(ix) || ix > now) continue
    if (!byIdx.has(ix)) byIdx.set(ix, [])
    byIdx.get(ix).push(i)
  }
  const months = [...byIdx.keys()].sort((a, b) => a - b).map((ix) => ({
    idx: ix, ...unmidx(ix), complete: ix < now, rows: byIdx.get(ix),
    ...monthFigures(byIdx.get(ix), rentalSet, kindOf),
    // the savings balance as Projections reads it (dollars, estimated rows included): what missions use
    projSavings: savingsReading(byIdx.get(ix), unmidx(ix).y, unmidx(ix).m, projKinds),
  }))
  carryBalances(months, new Set((templates || []).filter((t) => t.active === false).map((t) => t.key)))
  return { months, today, now, rentalGroups: [...rentalSet], debt: debtBills(templates) }
}

/**
 * Each month's cash, account by account, from the balances typed.
 * The app writes a row for every active account each month, carried from the
 * month before and stamped estimated, until a figure is typed; such a row, like
 * a month with no row, is no reading. In a month with some balance on record,
 * an account typed this month counts at what was typed. One not typed this
 * month is carried from the last month it was typed and the month is marked
 * estimated, so a half-entered month never reads as if the account were empty
 * and a gap in the middle of the history (a later typed row follows) draws no
 * false dip, however long. At the end of the record, where nothing later has
 * been typed, a balance is carried for at most CARRY_MONTHS past the last month
 * typed; after that the account is left out and listed as missing, with that
 * month and figure, so an emptied or closed account, or one nobody has typed in
 * a year, cannot hold the figure up. An account with rows but nothing ever
 * typed is missing with no month. An account whose last typed figure is $0 is
 * empty, as typed: it counts as $0 and, with nothing to carry or restore, it is
 * neither carried nor missing. Each month lists what it carried (`carried`: account, amount, the
 * month typed, savings or not) and what it left out (`missing`), and the savings
 * it counted (`savingsCash`). A month in which nothing counts (every account
 * left out) has no cash figure, only its `missing` list. An account whose
 * template is switched off counts only in a month it was typed; it is neither
 * carried nor missing.
 */
function carryBalances(months, off) {
  const typed = new Map() // each account's typed readings, oldest first
  for (const r of months) {
    for (const [k, a] of r.accounts) {
      if (!a.typed) continue
      if (!typed.has(k)) typed.set(k, [])
      typed.get(k).push({ idx: r.idx, v: a.v })
    }
  }
  const known = new Map() // every account seen so far: its name and kind, as last seen
  for (const r of months) {
    for (const [k, a] of r.accounts) known.set(k, { name: a.name, savings: a.savings })
    r.carried = []; r.missing = []
    if (!r.accounts.size) continue
    let cash = 0, savingsCash = 0, counted = false
    const add = (v, who) => { cash += v; counted = true; if (who.savings) savingsCash += v }
    for (const [k, who] of known) {
      const a = r.accounts.get(k)
      if (a?.typed) { add(a.v, who); continue }
      if (off.has(k)) continue
      const list = typed.get(k) || []
      let before = null // the last month typed before this one (this month's own typed row was counted above)
      for (const t of list) if (t.idx < r.idx) before = t
      if (!before) {
        if (a) r.missing.push({ key: k, name: who.name, last: null, v: a.v, savings: who.savings })
        continue
      }
      if (before.v === 0) { add(0, who); continue } // typed empty: counts as $0, nothing to carry or restore
      const later = list[list.length - 1].idx > r.idx
      if (later || r.idx - before.idx <= CARRY_MONTHS) {
        add(before.v, who)
        r.carried.push({ key: k, name: who.name, v: before.v, from: unmidx(before.idx), savings: who.savings })
      } else {
        r.missing.push({ key: k, name: who.name, last: unmidx(before.idx), v: before.v, savings: who.savings })
      }
    }
    r.cash = counted ? cash : null
    r.cashEst = r.carried.length > 0
    r.savingsCash = savingsCash
  }
}

/** Complete months in (from, to], by month index. */
const between = (L, from, to) => L.months.filter((r) => r.complete && r.idx > from && r.idx <= to)
/** The last 12 complete months (those on record). */
export const lastWindow = (L) => between(L, L.now - 1 - WINDOW, L.now - 1)
/** The 12 complete months before those. */
export const priorWindow = (L) => between(L, L.now - 1 - 2 * WINDOW, L.now - 1 - WINDOW)
/** The complete months on record among the 12 ending with month index `idx`. */
export const windowEnding = (L, idx) => between(L, idx - WINDOW, Math.min(idx, L.now - 1))

/** Totals over some months: income, spending, kept, moved to savings, groups and rentals. */
export function totals(rows) {
  const t = { n: rows.length, income: 0, spend: 0, kept: 0, toSavings: 0, groups: new Map(), rentals: new Map() }
  for (const r of rows) {
    t.income += r.income; t.spend += r.spend; t.kept += r.kept; t.toSavings += r.toSavings
    for (const [g, v] of r.groups) t.groups.set(g, (t.groups.get(g) || 0) + v)
    for (const [g, v] of r.rentals) {
      const x = t.rentals.get(g) || { rent: 0, cost: 0, monthsIn: 0, months: 0 }
      x.rent += v.rent; x.cost += v.cost; x.months += 1; if (v.rent > 0) x.monthsIn += 1
      t.rentals.set(g, x)
    }
  }
  return t
}

// ---------------------------------------------------------------- formatting

/** One letter a month, for the seasons grid's heading. */
export const MONTH_LETTERS = Object.freeze(['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'])
/** "January 2026" */
export const monthName = ({ y, m }) => `${MONTHS_FULL[m - 1]} ${y}`
/** "Jan 26" */
export const monthShort = ({ y, m }) => `${MONTHS[m - 1].charAt(0)}${MONTHS[m - 1].slice(1).toLowerCase()} ${String(y).slice(2)}`
/** "January to December 2026", "February 2025 to January 2026", or "" for none. */
export function spanName(rows) {
  if (!rows.length) return ''
  const a = rows[0], b = rows[rows.length - 1]
  if (a.idx === b.idx) return monthName(a)
  return a.y === b.y ? `${MONTHS_FULL[a.m - 1]} to ${monthName(b)}` : `${monthName(a)} to ${monthName(b)}`
}
/** Whole dollars from cents, rounded half away from zero. */
export const dollars = (c) => (c == null ? null : Math.sign(c) * Math.round(Math.abs(c) / 100))

/**
 * Whole numbers that sum exactly to `total`, each as close as can be to its
 * share of `values` (largest remainder). For legends whose rounded figures must
 * add up to the rounded total they claim to make up.
 */
export function roundToTotal(values, total) {
  const floors = values.map((v) => Math.floor(v))
  let left = total - floors.reduce((s, v) => s + v, 0)
  const order = values.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1])
  const out = [...floors]
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) out[order[k][1]] += 1
  for (let k = order.length - 1; left < 0 && order.length; k = (k - 1 + order.length) % order.length, left++) out[order[k][1]] -= 1
  return out
}

// ---------------------------------------------------------------- rolling reads

/** Cents kept of each dollar over some months, as shown (whole cents), or null with no income. */
export function keptCents(t) {
  return t.income > 0 ? Math.round((t.kept * 100) / t.income) : null
}

/**
 * For each complete month, a figure over the 12 months ending with it (null when
 * fewer than MIN_MONTHS are on record). When the last complete month has nothing
 * on record, a point for it is added: the headline reads the 12 months to it, so
 * the chart ends on the headline's own figure.
 */
function rolling(L, read) {
  const ends = L.months.filter((r) => r.complete).map((r) => r.idx)
  if (ends.length && ends[ends.length - 1] < L.now - 1) ends.push(L.now - 1)
  return ends.map((idx) => {
    const w = windowEnding(L, idx)
    return { ...unmidx(idx), idx, value: w.length >= MIN_MONTHS ? read(w) : null }
  })
}

/** Average spending a month over the 12 complete months ending with `idx`, in cents, or null. */
function avgSpendEnding(L, idx) {
  const w = windowEnding(L, idx)
  if (!w.length) return null
  const t = totals(w)
  return t.spend > 0 ? t.spend / t.n : null
}

// ---------------------------------------------------------------- fixed bills

const billKey = (i) => i.templateKey || `name:${i.name}`

/**
 * A bill's amounts, in the order it came due, as runs at one amount: each
 * amount joins the run before it when the run stays within FIXED_TOLERANCE of
 * its largest. `n` is how many times each run came due.
 */
export function stretches(amounts) {
  const out = []
  for (const v of amounts) {
    const s = out[out.length - 1]
    const hi = s ? Math.max(s.max, v) : v, lo = s ? Math.min(s.min, v) : v
    if (s && hi - lo <= hi * FIXED_TOLERANCE) { s.n += 1; s.min = lo; s.max = hi } else out.push({ n: 1, min: v, max: v })
  }
  return out
}

/**
 * Whether a bill does not move: it came due at least FIXED_MIN_TIMES, at one
 * amount throughout, or in runs at one amount each at least FIXED_MIN_STRETCH
 * long (the first and last may be cut short by the window, but the longest is
 * not). A bill that wanders from one time to the next moves.
 */
export function doesNotMove(amounts) {
  if (amounts.length < FIXED_MIN_TIMES) return false
  const s = stretches(amounts)
  if (s.length === 1) return true
  const inner = s.slice(1, -1)
  return inner.every((x) => x.n >= FIXED_MIN_STRETCH) && Math.max(...s.map((x) => x.n)) >= FIXED_MIN_STRETCH
}

/**
 * The bills that do not move over some months, with what was actually paid for
 * them (a repriced bill at each of its amounts). Refunds are left out of the test
 * and of the sum; a bill on a card is left out (it is inside its card payment,
 * which moves). Also what the rule left out, in cents over the months: `card`,
 * bills on a card that do not move; `moving`, bills that came due at least
 * FIXED_MIN_TIMES and changed amount from one time to the next, and
 * `movingBills`, those bills one by one, largest first, each with its number of
 * runs at one amount (`runs`).
 */
export function fixedBills(rows) {
  const seen = new Map()
  for (const r of rows) {
    for (const i of r.rows) {
      if (i.type !== 'Expense' || isTransfer(i) || i.isCredit || !i.amount) continue
      const k = `${i.onCard ? 'card' : 'paid'}|${billKey(i)}`
      const b = seen.get(k) || { key: billKey(i), name: i.name, onCard: !!i.onCard, amounts: [], total: 0 }
      const v = Math.abs(cents(i.amount))
      b.amounts.push(v); b.total += v
      seen.set(k, b)
    }
  }
  let card = 0, moving = 0
  const bills = [], movingBills = []
  for (const b of seen.values()) {
    const still = doesNotMove(b.amounts)
    if (b.onCard) { if (still) card += b.total; continue }
    if (still) bills.push({ key: b.key, name: b.name, times: b.amounts.length, amounts: stretches(b.amounts).length, total: b.total })
    else if (b.amounts.length >= FIXED_MIN_TIMES) { moving += b.total; movingBills.push({ key: b.key, name: b.name, total: b.total, runs: stretches(b.amounts).length }) }
  }
  const bySize = (a, b) => b.total - a.total || a.name.localeCompare(b.name)
  bills.sort(bySize); movingBills.sort(bySize)
  return { bills, total: bills.reduce((s, b) => s + b.total, 0), card, moving, movingBills }
}

/** Share of income (whole %) going to bills that do not move, or null with no income. */
export function fixedShare(rows) {
  const t = totals(rows)
  if (!(t.income > 0)) return null
  return Math.round((fixedBills(rows).total * 100) / t.income)
}

// ---------------------------------------------------------------- debt payments

/**
 * What went to debt payments over some months: every row of a bill marked as a debt payment
 * (lib/debt.js, `marked`), at its own figure, a refund on it taken off, so an extra payment counts
 * as paid. A marked bill on a card counts at its own figure, unless the card is marked too and has
 * a payment that month: then it is inside the card's payment, which counts, and is not counted
 * twice. In a month the marked card has no payment (no row, or only a refund or a $0 row), the
 * marked bills on it count at their own figures. A marked card counts at its whole payment. A transfer is never one.
 * By bill, largest first, and in all, in cents. `rental`: the part in a rental group of
 * `rentalSet` (whose rent counts in income), with the groups by name. `inside`: each marked bill
 * counted inside a marked card's payment, with its card. `ownMonths`: the months a marked bill on a
 * marked card counted at its own figure because the card had no payment row.
 */
export function debtPaid(rows, marked, rentalSet = new Set()) {
  const by = new Map()
  let rental = 0
  const groups = new Set()
  const inside = new Map(), ownMonths = new Map()
  if (marked?.size) {
    for (const r of rows) {
      const counts = (i) => i.type === 'Expense' && !isTransfer(i) && marked.has(i.templateKey)
      // a card's payment that month: a row of it that paid something (a refund or a $0 row is none)
      const cardsPaid = new Set(r.rows.filter((i) => counts(i) && !i.isCredit && cents(i.amount) !== 0).map((i) => i.templateKey))
      for (const i of r.rows) {
        if (!counts(i)) continue
        if (i.onCard && marked.has(i.onCard.key)) {
          if (cardsPaid.has(i.onCard.key)) { inside.set(i.templateKey, i.onCard.name); continue }
          const k = `${i.templateKey}|${i.onCard.name}`
          ownMonths.set(k, [...(ownMonths.get(k) || []), { y: r.y, m: r.m }])
        }
        const v = i.isCredit ? -Math.abs(cents(i.amount)) : Math.abs(cents(i.amount))
        const b = by.get(i.templateKey) || { key: i.templateKey, ...marked.get(i.templateKey), total: 0 }
        b.total += v
        by.set(i.templateKey, b)
        if (rentalSet.has(i.category)) { rental += v; groups.add(i.category) }
      }
    }
  }
  const bills = [...by.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
  return { bills, total: bills.reduce((s, b) => s + b.total, 0),
    rental: { total: rental, groups: [...groups].sort((a, b) => a.localeCompare(b)) },
    inside: [...inside].map(([key, card]) => ({ name: marked.get(key).name, card })).sort((a, b) => a.name.localeCompare(b.name)),
    ownMonths: [...ownMonths].map(([k, months]) => ({ name: marked.get(k.split('|')[0]).name, card: k.slice(k.indexOf('|') + 1), months })) }
}

/**
 * Share of income (whole %) to debt payments over some months, or null with no income. Never
 * below 0: refunds on the marked bills above their payments read as no share.
 */
export function debtShare(rows, marked) {
  const t = totals(rows)
  if (!(t.income > 0)) return null
  return Math.max(0, Math.round((debtPaid(rows, marked).total * 100) / t.income))
}

// ---------------------------------------------------------------- year on year

/**
 * Last 12 complete months against the same months a year before, months on
 * record in both only (a short history would otherwise weigh 12 months against
 * 3). Growth is in % to one place, or null.
 */
export function yearOnYear(L) {
  const byIdx = new Map(L.months.filter((r) => r.complete).map((r) => [r.idx, r]))
  const pairs = []
  for (const r of lastWindow(L)) {
    const p = byIdx.get(r.idx - 12)
    if (p) pairs.push({ now: r, then: p })
  }
  const sum = (side, k) => pairs.reduce((s, x) => s + x[side][k], 0)
  const pct = (now, then) => (then > 0 ? Math.round(((now - then) / then) * 1000) / 10 : null)
  const spendNow = sum('now', 'spend'), spendThen = sum('then', 'spend')
  const incomeNow = sum('now', 'income'), incomeThen = sum('then', 'income')
  const enough = pairs.length >= MIN_MONTHS
  return {
    pairs: pairs.length, enough, spendNow, spendThen, incomeNow, incomeThen,
    spendPct: enough ? pct(spendNow, spendThen) : null,
    incomePct: enough ? pct(incomeNow, incomeThen) : null,
    months: pairs.map((x) => ({ y: x.now.y, m: x.now.m, idx: x.now.idx, pct: pct(x.now.spend, x.then.spend), now: x.now.spend, then: x.then.spend })),
  }
}

// ---------------------------------------------------------------- rentals

/**
 * Each rental over some months: rent, costs, net, months rent came in. Rentals
 * with no rows are left out. `perMonth` averages over the months the rental has
 * rows (`months`), not the whole window, so one bought four months ago is not
 * spread over twelve. `shown` is each in whole dollars, together summing to the
 * whole dollars of their total (largest remainder), so the figures printed under
 * a total add to it.
 */
export function rentalsOver(rows, rentalGroups) {
  const t = totals(rows)
  const each = rentalGroups.filter((g) => t.rentals.has(g)).map((g) => {
    const x = t.rentals.get(g)
    return { name: g, rent: x.rent, cost: x.cost, net: x.rent - x.cost, monthsIn: x.monthsIn, months: x.months, n: t.n,
      perMonth: (x.rent - x.cost) / x.months,
      costShare: x.rent > 0 ? Math.round((x.cost * 100) / x.rent) : null }
  })
  const shown = roundToTotal(each.map((r) => r.perMonth / 100), dollars(each.reduce((s, r) => s + r.perMonth, 0)))
  each.forEach((r, i) => { r.shown = shown[i] })
  return each
}

// ---------------------------------------------------------------- health

/** The cash on record most recently (current month included), or null. */
export function latestCash(L) {
  for (let k = L.months.length - 1; k >= 0; k--) {
    const r = L.months[k]
    if (r.cash != null) return { y: r.y, m: r.m, idx: r.idx, cash: r.cash, estimated: r.cashEst, savings: r.savingsCash, carried: r.carried || [], missing: r.missing || [] }
    // the latest balances on record all left out: nothing counts now (not an older month's figure)
    if (r.missing?.length) return { y: r.y, m: r.m, idx: r.idx, cash: null, estimated: false, savings: 0, carried: [], missing: r.missing }
  }
  return null
}

/**
 * Each account the latest cash leaves out, with the month its run of left-out months began (the
 * point where it drops out of the cash chart) and the month it was last typed (null: never).
 */
export function dropOuts(L) {
  const start = new Map()
  for (const r of L.months) {
    if (!r.accounts?.size) continue
    const now = new Set((r.missing || []).map((x) => x.key))
    for (const k of [...start.keys()]) if (!now.has(k)) start.delete(k)
    for (const k of now) if (!start.has(k)) start.set(k, { y: r.y, m: r.m })
  }
  return (latestCash(L)?.missing || []).map((x) => ({ key: x.key, name: x.name, from: start.get(x.key), last: x.last }))
}
/** How far back Projections looks for a savings balance, in months before today's. */
const SAVINGS_LOOKBACK = 24
/**
 * The savings balance missions are measured against: the one Projections uses, from the most
 * recent month that has a savings row (current month included, the app's estimated rows too), in
 * cents. With it, the last month a savings balance was typed (`typed`, or null when none ever was)
 * and the sum of each savings account's last typed figure (`typedSum`), so the screen can say
 * when the figure is older than it looks; and the savings accounts the cushion leaves out for
 * being past CARRY_MONTHS (`leftOut`). Projections skips a $0 row, so an account typed $0 leaves
 * its figure at the last month above $0: `zeroed` is the latest month a savings account was typed
 * $0 after the month read, or null. Null with no savings row in that time.
 */
export function missionSavings(L) {
  let at = null
  for (let k = L.months.length - 1; k >= 0 && !at; k--) {
    const r = L.months[k]
    if (r.idx < L.now - SAVINGS_LOOKBACK) break
    if (r.projSavings) at = r
  }
  if (!at) return null
  let typed = null, zeroed = null
  const lastTyped = new Map()
  for (const r of L.months) {
    for (const [k, a] of r.accounts) {
      if (!a.savings || !a.typed) continue
      lastTyped.set(k, a.v)
      typed = { y: r.y, m: r.m, idx: r.idx }
      if (a.v === 0 && r.idx > at.idx) zeroed = { y: r.y, m: r.m, idx: r.idx }
    }
  }
  const cash = latestCash(L)
  return { y: at.y, m: at.m, idx: at.idx, current: at.idx === L.now, savings: cents(at.projSavings.value), estimated: at.projSavings.estimated,
    typed, zeroed, typedSum: [...lastTyped.values()].reduce((s, v) => s + v, 0),
    leftOut: (cash?.missing || []).filter((x) => x.savings).map((x) => x.name) }
}

/**
 * The stretches where an account was carried past CARRY_MONTHS in the middle of the history (a
 * later typed row follows): each account's run of months carried from one typed month, with that
 * month, oldest first. Shorter carries are the ordinary not-yet-typed month and are not listed.
 */
export function longCarries(L) {
  const runs = new Map()
  for (const r of L.months) {
    for (const c of r.carried || []) {
      const k = `${c.key}|${midx(c.from.y, c.from.m)}`
      const run = runs.get(k) || { key: c.key, name: c.name, from: c.from, months: [] }
      run.months.push({ y: r.y, m: r.m, idx: r.idx })
      runs.set(k, run)
    }
  }
  return [...runs.values()].filter((x) => x.months.length > CARRY_MONTHS)
    .map((x) => ({ key: x.key, name: x.name, from: x.from, first: x.months[0], last: x.months[x.months.length - 1] }))
}

/** Months of spending a cash figure covers, to one place, or null. */
const cushionOf = (cash, avgSpend) => (cash == null || !(avgSpend > 0) ? null : Math.round((cash / avgSpend) * 10) / 10)

/**
 * The cash chart: every month with a balance, with the cushion it made against
 * the spending of the 12 complete months to it. The latest point is the cushion
 * now, so it reads the last 12 complete months whatever month it was recorded in.
 */
export function cashSeries(L) {
  const withCash = L.months.filter((r) => r.cash != null)
  return withCash.map((r, k) => {
    const avg = avgSpendEnding(L, k === withCash.length - 1 || !r.complete ? L.now - 1 : r.idx)
    return { y: r.y, m: r.m, idx: r.idx, cash: r.cash, estimated: r.cashEst, partial: r.missing.length > 0, avgSpend: avg, months: cushionOf(r.cash, avg) }
  })
}

export function healthRead(L) {
  const last = lastWindow(L), prior = priorWindow(L)
  const T = totals(last), P = totals(prior)

  // kept of every dollar
  const kept = { cents: keptCents(T), prior: keptCents(P), n: T.n, priorN: P.n,
    history: rolling(L, (w) => keptCents(totals(w))) }
  kept.verdict = keptVerdict(kept.cents)

  // cushion
  const avgSpend = T.n && T.spend > 0 ? T.spend / T.n : null
  const cashNow = latestCash(L)
  const cushion = { cash: cashNow, avgSpend, months: cushionOf(cashNow?.cash ?? null, avgSpend),
    history: cashSeries(L).map((p) => ({ y: p.y, m: p.m, idx: p.idx, value: p.months, estimated: p.estimated, partial: p.partial })),
    gaps: longCarries(L), dropped: dropOuts(L) }
  cushion.verdict = cushionVerdict(cushion.months)
  // What the cash would be with the left-out accounts entered again at their last figures.
  const back = (cashNow?.missing || []).reduce((s, x) => s + x.v, 0)
  cushion.ifEntered = cashNow?.missing.length ? { add: back, cash: (cashNow.cash ?? 0) + back, months: cushionOf((cashNow.cash ?? 0) + back, avgSpend) } : null
  // Whether the missions (Projections' savings figure) and this cushion read the same savings: the
  // same amount, and no savings account left out of the cushion. Null with no savings figure for
  // missions, or no balance on record for the cushion.
  const ms = missionSavings(L)
  cushion.sameMoney = ms == null || cashNow == null ? null : { missions: ms.savings, at: { y: ms.y, m: ms.m }, cushion: cashNow.savings,
    same: ms.savings === cashNow.savings && !cashNow.missing.some((x) => x.savings) }

  // bills that do not move
  const fb = fixedBills(last)
  // Only a left-out bill that looks repriced is named or weighed: one that changes every time
  // (groceries, utilities) stays in the left-out total, unnamed.
  const repriced = fb.movingBills.filter((b) => b.runs <= REPRICED_MAX_RUNS)
  const fixed = { share: fixedShare(last), bills: fb.bills, total: fb.total, n: T.n,
    leftOut: { card: T.n ? fb.card / T.n : 0, moving: T.n ? fb.moving / T.n : 0,
      bills: repriced.map((b) => ({ key: b.key, name: b.name, perMonth: b.total / T.n })) },
    history: rolling(L, (w) => fixedShare(w)) }
  fixed.verdict = fixedVerdict(fixed.share)
  // What the share would be with a repriced left-out bill counted, for the largest LEFT_OUT_NAMED one
  // by one and for all of them: only those that would put the verdict in another band.
  const withAlso = (extra) => Math.round(((fb.total + extra) * 100) / T.income)
  fixed.ifCounted = fixed.share == null ? { each: [], all: null } : (() => {
    const each = repriced.slice(0, LEFT_OUT_NAMED).map((b) => ({ name: b.name, share: withAlso(b.total) }))
      .map((x) => ({ ...x, verdict: fixedVerdict(x.share) })).filter((x) => x.verdict !== fixed.verdict)
    const allShare = withAlso(repriced.reduce((s, b) => s + b.total, 0)), allVerdict = fixedVerdict(allShare)
    const all = repriced.length > 1 && allVerdict !== fixed.verdict ? { share: allShare, verdict: allVerdict } : null
    return { each, all }
  })()

  // spending against the year before, judged against income growth
  const yoy = yearOnYear(L)
  const growth = { ...yoy, verdict: growthVerdict(yoy.spendPct, yoy.incomePct) }

  // rentals after their costs
  const each = rentalsOver(last, L.rentalGroups)
  // The rentals together over the months any rental has rows: the average of the chart's own bars.
  // (Each rental's own figure, in `each`, averages over its own months.) A month with no rental on
  // record has no bar.
  const netOf = (r) => [...r.rentals.values()].reduce((s, x) => s + x.rent - x.cost, 0)
  const withRentals = last.filter((r) => r.rentals.size > 0)
  const rentals = { each, n: T.n, months: withRentals.length,
    perMonth: each.length && withRentals.length ? withRentals.reduce((s, r) => s + netOf(r), 0) / withRentals.length : null,
    history: last.map((r) => ({ y: r.y, m: r.m, idx: r.idx, value: r.rentals.size ? netOf(r) : null })),
    verdict: rentalsVerdict(each.map((r) => r.net)) }

  // debt payments: the bills marked as one, over the same months as the rest
  // A net refund (more refunded than paid) reads as no payment and no share, and is said apart;
  // marked bills with no income on record have nothing to be measured against, and say so.
  const marked = L.debt || new Map()
  const dp = debtPaid(last, marked, new Set(L.rentalGroups || []))
  const paid = Math.max(0, dp.total)
  const debt = { marked: marked.size, total: paid, n: T.n,
    names: [...marked.values()].map((b) => b.name).sort((a, b) => a.localeCompare(b)),
    cards: [...marked.values()].filter((b) => b.category === CARD_CATEGORY).map((b) => b.name).sort((a, b) => a.localeCompare(b)),
    noIncome: marked.size > 0 && T.n > 0 && !(T.income > 0),
    refund: T.n && dp.total < 0 ? -dp.total / T.n : 0,
    rental: T.n && dp.rental.total > 0 ? { perMonth: Math.min(dp.rental.total, paid) / T.n, groups: dp.rental.groups } : null,
    inside: dp.inside, ownMonths: dp.ownMonths,
    share: marked.size ? debtShare(last, marked) : null,
    perMonth: T.n ? paid / T.n : null,
    bills: dp.total > 0 ? dp.bills.map((b) => ({ key: b.key, name: b.name, active: b.active, perMonth: b.total / T.n })) : [],
    history: marked.size ? rolling(L, (w) => debtShare(w, marked)) : [] }
  debt.verdict = debtVerdict(debt.share)
  // each bill in whole dollars, together the whole dollars of the total printed above them
  const shown = roundToTotal(debt.bills.map((b) => b.perMonth / 100), dollars(debt.perMonth ?? 0))
  debt.bills.forEach((b, i) => { b.shown = shown[i] })

  return { window: last, prior, totals: T, priorTotals: P, kept, cushion, fixed, growth, rentals, debt,
    findings: findings(L, { T, kept, cushion, growth, rentals, debt }) }
}

// ---------------------------------------------------------------- findings

/**
 * A finding's price: whole dollars a month, and a year. The year is twelve of
 * the months unless `perYear` is given (a gap printed elsewhere on the screen,
 * which the year must equal); when twelve months cannot make that year, `about`
 * is true and the month is worded "about".
 */
const priced = (centsPerMonth, perYear = null) => {
  const perMonth = dollars(centsPerMonth)
  const year = perYear ?? perMonth * 12
  return { perMonth, perYear: year, about: perMonth * 12 !== year }
}
/** Whole dollars as the app writes money: "$1,234", "-$157". */
const money = (d) => fmtSigned(d)

/**
 * Up to three findings, each from a stated rule, priced in dollars a month and
 * a year, largest first. Each says only what the figures show.
 */
export function findings(L, { T, kept, cushion, growth, rentals, debt }) {
  const out = []
  // 1. Kept under the on-track yardstick: what keeping 15¢ of each dollar would mean.
  if (kept.cents != null && kept.cents < YARDSTICKS.kept.onTrack && T.n) {
    const gap = (T.income * YARDSTICKS.kept.onTrack) / 100 - T.kept
    const p = priced(gap / T.n)
    out.push({ key: 'kept', ...p,
      title: `Keep ${YARDSTICKS.kept.onTrack}¢ of each dollar`,
      text: `Over the last ${T.n} months ${kept.cents < 0 ? `spending ran ${-kept.cents}¢ ahead of each dollar that came in` : `you kept ${kept.cents}¢ of each dollar`}. Keeping ${YARDSTICKS.kept.onTrack}¢ means ${money(p.perMonth)} more a month, ${money(p.perYear)} a year.`,
      rule: `Shown when under ${YARDSTICKS.kept.onTrack}¢ of each dollar is kept.` })
  }
  // 2. Cushion under the on-track yardstick: what a year of setting money aside would take to close it.
  if (cushion.months != null && cushion.months < YARDSTICKS.cushion.onTrack) {
    const target = cushion.months < YARDSTICKS.cushion.watch ? YARDSTICKS.cushion.watch : YARDSTICKS.cushion.onTrack
    const gap = target * cushion.avgSpend - cushion.cash.cash
    const held = dollars(cushion.cash.cash), aim = dollars(target * cushion.avgSpend)
    // the year is the gap between the two figures printed in the sentence
    const p = priced(gap / 12, aim - held)
    out.push({ key: 'cushion', ...p,
      title: `Build the cushion to ${target} months`,
      text: `Checking and savings hold ${money(held)}, ${cushion.months} months of spending. ${target} months is ${money(aim)}: ${p.about ? 'about ' : ''}${money(p.perMonth)} a month for a year, ${money(p.perYear)}, would close it.`,
      rule: `Shown when the cushion is under ${YARDSTICKS.cushion.onTrack} months; the next yardstick up is the aim.` })
  }
  // 3. Spending growing faster than income: the part above where income growth would have put it.
  if (growth.verdict && growth.verdict !== 'ok' && growth.pairs) {
    const excess = growth.spendNow - growth.spendThen * (1 + growth.incomePct / 100)
    const p = priced(excess / growth.pairs)
    out.push({ key: 'growth', ...p,
      title: 'Spending grew faster than income',
      text: `Spending changed ${fmtPct(growth.spendPct)} on the same months a year before; income ${fmtPct(growth.incomePct)}. Spending is ${money(p.perMonth)} a month above where income's growth would have put it, ${money(p.perYear)} a year.`,
      rule: 'Shown when spending grew faster than income over the same months.' })
  }
  // 4. A rental whose rent did not cover its own bills.
  for (const r of rentals.each) {
    if (r.net >= 0) continue
    // the month is the rental's own figure as printed on the cards (r.shown), over the months it is on record
    const p = priced(-r.shown * 100)
    out.push({ key: `rental:${r.name}`, ...p,
      title: `${r.name} cost more than its rent`,
      text: `Over the last ${r.months === 1 ? 'month' : `${r.months} months`} its bills came to ${money(p.perMonth)} a month more than its rent, ${money(p.perYear)} a year.${r.monthsIn === 0 ? ' No rent came in.' : r.monthsIn < r.months ? ` Rent came in ${r.monthsIn} of the ${r.months} months.` : ''}`,
      rule: 'Shown for a rental whose bills came to more than its rent.' })
  }
  // 5. Debt payments above the on-track yardstick: the part above that share of income.
  if (debt?.share != null && debt.share > YARDSTICKS.debt.onTrack && T.n) {
    // Every dollar is worked from a figure printed: the payments and the income a month in whole
    // dollars (as the card prints them), the aim from that income, the month the difference of
    // the two printed in the sentence, the year twelve of it.
    const paid = dollars(debt.total / T.n), income = dollars(T.income / T.n)
    const aim = Math.round((income * YARDSTICKS.debt.onTrack) / 100)
    const p = priced((paid - aim) * 100)
    out.push({ key: 'debt', ...p,
      title: `Debt payments above ${YARDSTICKS.debt.onTrack}% of income on record`,
      text: `Over the last ${T.n === 1 ? 'month' : `${T.n} months`} payments on the bills marked as debt came to ${money(paid)} a month, ${debt.share}% of the income on record. ${YARDSTICKS.debt.onTrack}% of that income (${money(income)} a month) is ${money(aim)}, ${money(p.perMonth)} a month below the payments, ${money(p.perYear)} a year. Lenders measure against income before tax: if the income on record is take-home pay, their share is lower than this one and the gap smaller.`,
      rule: `Shown when payments on the bills marked as debt take more than ${YARDSTICKS.debt.onTrack}% of the income on record.` })
  }
  // 6. The groups whose spending rose most against the 12 months before.
  for (const l of levers(L).filter((x) => x.delta > 0).slice(0, 2)) {
    // the month is the difference of the two figures printed in the sentence
    const p = priced(l.step * 100)
    out.push({ key: `lever:${l.group}`, ...p,
      title: `${l.group} is up ${money(p.perMonth)} a month`,
      text: `${money(dollars(l.now))} a month over the last ${l.n} months against ${money(dollars(l.then))} in the ${l.priorN} before: ${money(p.perYear)} a year more.`,
      rule: 'Shown for the groups whose monthly spending rose most on the months before, as Levers on Flow compares them.' })
  }
  return out.filter((f) => f.perMonth * 100 >= FINDING_MIN_CENTS)
    .sort((a, b) => b.perYear - a.perYear || a.key.localeCompare(b.key)).slice(0, 3)
}

const fmtPct = (p) => `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p)}%`

// ---------------------------------------------------------------- flow

/**
 * The groups whose average spending a month moved most between the last 12
 * complete months and the 12 before, rental groups folded into Rentals. Each
 * window averages over its own months on record; both need MIN_MONTHS.
 */
export function levers(L) {
  const A = totals(lastWindow(L)), B = totals(priorWindow(L))
  if (A.n < MIN_MONTHS || B.n < MIN_MONTHS) return []
  const names = new Set([...A.groups.keys(), ...B.groups.keys()])
  return [...names].map((g) => {
    const now = (A.groups.get(g) || 0) / A.n, then = (B.groups.get(g) || 0) / B.n
    // step: the change as the two whole-dollar figures beside it read
    return { group: g, now, then, delta: now - then, step: dollars(now) - dollars(then), n: A.n, priorN: B.n }
  }).filter((r) => Math.abs(r.delta) >= LEVER_MIN_CENTS)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.group.localeCompare(b.group))
}

/**
 * Where a typical month's income goes, over the last 12 complete months: the
 * groups (largest first, rental groups folded into Rentals, past six folded
 * into Other, a group that came to less than nothing folded into Other too),
 * money moved to savings, and what was left. In cents a month; the parts sum to
 * income exactly. `shown` is each part in whole dollars, summing to the whole
 * dollars of income; `pct` is each part's whole share of income, summing to 100.
 */
export function typicalMonth(L) {
  const T = totals(lastWindow(L))
  if (!T.n) return { n: 0, income: 0, parts: [] }
  const sorted = [...T.groups.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const positive = sorted.filter(([, v]) => v > 0)
  const needOther = positive.length > GROUP_COLORS.length || sorted.some(([, v]) => v < 0)
  const room = needOther ? GROUP_COLORS.length - 1 : GROUP_COLORS.length
  const keep = positive.slice(0, room)
  const keptNames = new Set(keep.map(([g]) => g))
  const other = sorted.filter(([g]) => !keptNames.has(g)).reduce((s, [, v]) => s + v, 0)
  const parts = keep.map(([g, v], i) => ({ key: g, label: g, kind: 'group', total: v, color: GROUP_COLORS[i] }))
  if (sorted.length > keep.length && other !== 0) parts.push({ key: OTHER, label: OTHER, kind: 'group', total: other, color: GROUP_COLORS[parts.length] })
  parts.push({ key: 'savings', label: 'Moved to savings', kind: 'savings', total: T.toSavings })
  parts.push({ key: 'left', label: 'Left in the account', kind: 'left', total: T.kept - T.toSavings })
  const income = T.income / T.n
  for (const p of parts) p.cents = p.total / T.n
  const shown = roundToTotal(parts.map((p) => p.total / T.n / 100), Math.round(income / 100))
  const pct = T.income > 0 ? roundToTotal(parts.map((p) => (p.total * 100) / T.income), 100) : parts.map(() => null)
  parts.forEach((p, i) => { p.shown = shown[i]; p.pct = pct[i] })
  return { n: T.n, income, incomeTotal: T.income, spendTotal: T.spend, parts, window: lastWindow(L) }
}

/**
 * What was kept in each of the last 12 complete months, with the average of
 * the 12 months up to each one drawn over it (in cents a month). When the last
 * complete month has nothing on record it is added with no bar (`kept` null),
 * so the average line ends on the pace the panel prints (keptPace).
 */
export function keptByMonth(L) {
  const pts = lastWindow(L).map((r) => {
    const t = totals(windowEnding(L, r.idx))
    return { y: r.y, m: r.m, idx: r.idx, kept: r.kept, avg: t.n ? t.kept / t.n : null, avgN: t.n }
  })
  if (pts.length && pts[pts.length - 1].idx < L.now - 1) {
    const t = totals(lastWindow(L))
    pts.push({ ...unmidx(L.now - 1), idx: L.now - 1, kept: null, avg: t.kept / t.n, avgN: t.n })
  }
  return pts
}

/** Average kept a month over the last 12 complete months, in cents, or null. */
export function keptPace(L) {
  const T = totals(lastWindow(L))
  return T.n ? T.kept / T.n : null
}

/** The month a number of months from today: { y, m }. */
const monthsAhead = (today, k) => addMonths(today.y, today.m, k)

/**
 * For each active mission, against the savings balance now: its target, its
 * month, the pace a month it needs, and the pace being kept. A mission holds no
 * saved amount of its own: the app judges every mission against the savings
 * balance (savingsAt, missionMath), and so does this.
 */
export function missionsRead(L, missions) {
  const sav = missionSavings(L)
  const pace = keptPace(L)
  const rows = (missions || []).filter((g) => g.status === 'active' && g.targetDate && Number(g.targetAmount) > 0)
    .sort((a, b) => midx(a.targetDate.year, a.targetDate.month) - midx(b.targetDate.year, b.targetDate.month)
      || String(a.description).localeCompare(String(b.description)))
    .map((g) => {
      const target = cents(g.targetAmount)
      const months = midx(g.targetDate.year, g.targetDate.month) - L.now
      const short = sav ? target - sav.savings : null
      // covered when the savings printed are at least the target printed beside it, so the words agree with both figures
      const reached = sav != null && dollars(sav.savings) >= dollars(target)
      // As missionMath: a mission due this month needs the rest this month; one whose month has gone by needs nothing more.
      const need = sav == null ? null : reached ? 0 : months >= 0 ? short / Math.max(1, months) : null
      return { id: g.id, description: g.description, checked: !!g.checked, target, at: { y: g.targetDate.year, m: g.targetDate.month },
        months, short, need, passed: months < 0, reached }
    })
  return { savings: sav, pace, rows }
}

/**
 * The months to a three- and a six-month cushion at the pace being kept, from
 * the cash now. null `months` when it is not reached at this pace (nothing or
 * less is being kept); 0 when it is already there.
 */
export function cushionReach(L) {
  const h = healthRead(L)
  const cash = h.cushion.cash, avg = h.cushion.avgSpend, pace = keptPace(L)
  const one = (k) => {
    if (cash?.cash == null || avg == null) return { months: k, target: null, gap: null, monthsToGo: null, at: null }
    const target = k * avg, gap = target - cash.cash
    // already there when the cushion Health prints (months, to the tenth) is at least k, so the two never
    // disagree; `within` when that is so only by rounding and the cash printed is short of the target printed
    if (cushionOf(cash.cash, avg) >= k) return { months: k, target, gap, monthsToGo: 0, at: null, within: dollars(target) > dollars(cash.cash) }
    if (!(pace > 0)) return { months: k, target, gap, monthsToGo: null, at: null }
    const go = Math.ceil(gap / pace)
    return { months: k, target, gap, monthsToGo: go, at: monthsAhead(L.today, go) }
  }
  return { cash, avgSpend: avg, pace, three: one(YARDSTICKS.cushion.watch), six: one(YARDSTICKS.cushion.onTrack) }
}

// ---------------------------------------------------------------- long view

/** Each calendar year on record: income, spending and kept over its complete months. */
export function yearsRead(L) {
  const by = new Map()
  for (const r of L.months) {
    if (!r.complete) continue
    const y = by.get(r.y) || { y: r.y, n: 0, income: 0, spend: 0, kept: 0 }
    y.n += 1; y.income += r.income; y.spend += r.spend; y.kept += r.kept
    by.set(r.y, y)
  }
  return [...by.values()].sort((a, b) => a.y - b.y)
}

/**
 * One square per month for every year on record: what the month kept, or null
 * for a month with nothing on record or not over yet (`pending` says which). `step` sets the colour
 * bands: kept 2 steps or more is the deepest green, short 2 steps or more the
 * deepest red; `band` is -3..-1 for short months and 1..3 for the rest.
 */
export function seasonsRead(L) {
  const years = yearsRead(L).map((y) => y.y)
  const byIdx = new Map(L.months.filter((r) => r.complete).map((r) => [r.idx, r]))
  const maxAbs = Math.max(0, ...[...byIdx.values()].map((r) => Math.abs(r.kept)))
  const step = niceStep(maxAbs / 3)
  const band = (k) => (k < 0 ? (k <= -2 * step ? -3 : k <= -step ? -2 : -1) : (k >= 2 * step ? 3 : k >= step ? 2 : 1))
  const rows = years.map((y) => ({ y, cells: Array.from({ length: 12 }, (_, i) => {
    const r = byIdx.get(midx(y, i + 1))
    const ix = midx(y, i + 1)
    return r ? { y, m: i + 1, idx: ix, kept: r.kept, band: band(r.kept), pending: false }
      : { y, m: i + 1, idx: ix, kept: null, band: 0, pending: ix >= L.now }
  }) }))
  return { rows, step }
}

/** The round step nearest `c` cents (1, 2 or 5 times a power of ten dollars), at least `min` dollars ($100 unless given). */
export function niceStep(c, min = 100) {
  const d = Math.max(min, c / 100)
  const p = 10 ** Math.floor(Math.log10(d))
  const f = d / p
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p * 100
}

/** Each rental as a business over the last 12 complete months, with its month-by-month net. */
export function rentalBusiness(L) {
  const last = lastWindow(L)
  return rentalsOver(last, L.rentalGroups).map((r) => ({
    ...r,
    history: last.map((m) => {
      const x = m.rentals.get(r.name)
      return { y: m.y, m: m.m, idx: m.idx, net: x ? x.rent - x.cost : null, rentIn: !!x && x.rent > 0 }
    }),
  }))
}
