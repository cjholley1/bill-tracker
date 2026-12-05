import { PROPERTY_CATEGORIES } from './status'
import { sumCents } from './money'
import { trailingMonths, monthKey, cmpMonth, addMonths } from './dates'
import { occurrencesIn, instanceId, isAdhoc } from './frequency'

export const forMonth = (instances, y, m) =>
  instances.filter((i) => i.year === y && i.month === m)

// Sign is derived from `type`, never trusted from the stored value. One row
// saved with the wrong sign used to flip a whole month's net from red to green.
// A bill on a card (onCard, lib/paidWith.js) is left out: its money leaves the
// bank inside the card payment, which is counted. `withCards: true` puts it
// back, for a figure about one group's own cost (a property's net), where the
// card payment is not.
export function monthTotals(list, { withCards = false } = {}) {
  let income = 0, expense = 0 // integer cents, so sums do not drift
  const cents = (n) => Math.round(Math.abs(n) * 100)
  for (const i of list) {
    if (i.onCard && !withCards) continue
    if (i.type === 'Income') income += cents(i.amount)
    else if (i.type === 'Expense') expense += i.isCredit ? cents(i.amount) : -cents(i.amount)
  }
  return { income: income / 100, expense: expense / 100, net: (income + expense) / 100 }
}

// "Left to pay" and "N/M paid". A bill on a card (onCard, lib/paidWith.js) is
// in neither: it is never money left to pay from the bank.
export function billProgress(list) {
  const bills = list.filter((i) => i.type === 'Expense' && i.amount !== 0 && !i.isCredit && !i.onCard)
  const paid = bills.filter((i) => i.paid)
  const paidAmt = sumCents(paid.map((i) => Math.abs(i.amount)))
  const totalAmt = sumCents(bills.map((i) => Math.abs(i.amount)))
  return { count: bills.length, paidCount: paid.length, paidAmt, totalAmt, remainingAmt: sumCents([totalAmt, -paidAmt]) }
}

// map of "YYYY-MM" -> instance list
export function byMonth(instances) {
  const map = new Map()
  for (const i of instances) {
    const k = monthKey(i.year, i.month)
    if (!map.has(k)) map.set(k, [])
    map.get(k).push(i)
  }
  return map
}

/**
 * Unpaid bills from months already gone by. Nothing used to surface these -- once
 * the calendar flipped, a missed bill simply vanished from every screen.
 * A bill on a card is not one: nothing was owed from the bank (its card payment
 * is, and that is a bill of its own).
 */
export function missedBills(instances, today, limitMonths = 18) {
  const floor = today.y * 12 + today.m - limitMonths
  return instances
    .filter((i) =>
      i.type === 'Expense' && !i.paid && i.amount !== 0 && !i.isCredit && !i.onCard &&
      cmpMonth(i.year, i.month, today.y, today.m) < 0 &&
      i.year * 12 + i.month >= floor)
    .sort((a, b) => (b.year * 12 + b.month) - (a.year * 12 + a.month) || (a.dueDay ?? 99) - (b.dueDay ?? 99))
}

export function monthlySeries(instances, months, filterFn, valueFn = (i) => i.amount) {
  const map = byMonth(instances)
  return months.map(({ y, m }) => {
    const list = (map.get(monthKey(y, m)) || []).filter(filterFn)
    return { y, m, value: list.reduce((s, i) => s + valueFn(i), 0) }
  })
}

export function propertyStats(instances, propName, today) {
  const months = trailingMonths(12, today)
  const map = byMonth(instances)
  let income = 0, expense = 0, mortgage = 0, rentMonths = 0, unreceivedMonths = 0
  for (const { y, m } of months) {
    const list = (map.get(monthKey(y, m)) || []).filter((i) => i.category === propName)
    let mi = 0, unticked = false
    for (const i of list) {
      // Only rent ticked received is income. The app fills each month's rent in
      // at the expected figure, unticked; counting it here made a unit that
      // never paid read as cash-flow positive.
      if (i.type === 'Income') {
        if (i.paid && i.amount) { income += Math.abs(i.amount); mi += Math.abs(i.amount) }
        else if (i.amount) unticked = true
      } else if (i.type === 'Expense') {
        const amt = i.isCredit ? Math.abs(i.amount) : -Math.abs(i.amount)
        expense += amt
        if (/mortgage|heloc/i.test(i.name)) mortgage += amt
      }
    }
    if (mi > 0) rentMonths++
    if (unticked && mi === 0) unreceivedMonths++   // a month that also took rent is let
  }
  const cashflow = income + expense
  const noi = cashflow - mortgage // add debt service back out
  return { income, expense, cashflow, mortgage, noi, rentMonths, unreceivedMonths, months: months.length,
    cashflowMonthly: cashflow / (months.length || 1) }
}

/**
 * Active templates the app cannot put an amount on -- the "needs an amount" list.
 * Skips transfers (zero by design), templates flagged episodic, and bills whose
 * last real amount is more than a year old (almost certainly stopped; they stay
 * in the Templates list). `lastYm` is a function from template key to the
 * year*12+month of its last non-zero row, or undefined if it never had one.
 */
export const REVIEW_STALE_MONTHS = 12
export function needsAmountList(templates, { effectiveAmount, lastYm, nowYm }) {
  return (templates || []).filter((t) => {
    if (!t.active || t.type === 'Balance' || t.type === 'Transfer' || t.category === 'Transfer') return false
    if (t.amount || t.episodic === true) return false
    if (t.frequency === 'oneoff' || t.frequency === 'manual') return false
    if (effectiveAmount(t)) return false
    const last = lastYm(t.key)
    return !(last != null && nowYm - last > REVIEW_STALE_MONTHS)
  })
}

/**
 * Whole months, before this one, that have no rows at all and sit after the
 * latest earlier month that does: the months the app was never opened in. At
 * most `max`, the ones nearest today, oldest first. A month holding any row,
 * and anything before the first record, is never listed.
 */
/**
 * Whether a row shows that the app opened its month. A one-off with no bill
 * (added from the Month + button) does not: such a month is still filled in
 * like an empty one, by gapMonths here and by the back-fill's server check.
 */
export const opensMonth = (i) => !(i.templateKey == null && i.adhoc)

/**
 * The back-fill's check of one month as the server answered for it: true only
 * when that answer is fresh from the server (not the phone's cache) and holds
 * no row that opensMonth. Then the month may be filled in.
 */
export const serverMonthUnopened = (snap) => !snap.metadata?.fromCache && !snap.docs.some((d) => opensMonth(d.data()))

export function gapMonths(instances, today, max = 12) {
  const now = today.y * 12 + today.m
  let latest = -Infinity
  for (const i of instances) {
    if (!opensMonth(i)) continue
    const k = i.year * 12 + i.month
    if (k < now && k > latest) latest = k
  }
  if (latest === -Infinity) return [] // nothing recorded yet: nothing to fill between
  const out = []
  for (let k = now - 1; k > latest; k--) out.unshift(addMonths(today.y, today.m, k - now))
  return out.slice(-max)
}

/**
 * The next month's rows for the alerts on the current month. A bill due on the
 * 1st-3rd has to count on the 29th-31st, but next month's rows only exist once
 * that month is opened. For a bill with no row there yet, stand in the row the
 * schedule would create (same day, `amountOf` its figure); nothing is written.
 */
export function nextMonthRows(instances, templates, today, amountOf) {
  const { y, m } = addMonths(today.y, today.m, 1)
  const have = forMonth(instances, y, m)
  const hasRow = new Set(have.filter((i) => !isAdhoc(i.id)).map((i) => i.templateKey))
  const stood = []
  for (const t of templates) {
    if (!t.active || t.type !== 'Expense' || hasRow.has(t.key)) continue
    const amt = Math.abs(amountOf(t))
    if (!amt) continue
    for (const occ of occurrencesIn(t, y, m)) {
      if (occ.day == null) continue
      stood.push({ id: instanceId(t.key, y, m, occ.seq), templateKey: t.key, year: y, month: m,
        name: t.name, category: t.category, type: 'Expense', dueDay: occ.day, amount: -amt,
        autopay: !!t.autopay, paid: false, notes: '' })
    }
  }
  return [...have, ...stood]
}
