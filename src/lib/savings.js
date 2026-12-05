// Money moving into and out of savings.
//
// Direction. A transfer can go either way, so its stored figure keeps the sign
// it was given (storedAmount in writeGuards). In this ledger money going INTO
// savings is stored negative and money coming back out of savings positive.
// Every rule below reads a transfer through towardSavings, so that convention
// lives here and nowhere else. The forms never ask for a sign: they ask "To
// savings" or "Back from savings" and storedTransfer turns that into the figure.
//
// The savings contribution. Any number of bills can be transfers (a move
// between two everyday accounts is one too); the contribution is the transfer
// bill you mark as yours (savingsContribution: true on the bill). Only a marked
// bill is committed in Projections, comes off first in Plan, and behaves like a
// bill on Month: due, overdue, ticked by autopay, counted in bills paid and in
// the missed-bills banner. Money coming back out of savings never does.
//
// The savings estimate. When a month is opened before its savings balance is
// recorded, the app carries last month's balance forward plus what was moved
// last month. Every ticked transfer moves it, marked or not, each in its own
// direction: money taken out of savings lowers the estimate.

import { nextMonthRows } from './calc'
import { sumCents } from './money'

/** The sign a transfer into savings is stored with. */
export const INTO_SAVINGS = -1

/** A transfer's figure as money into savings: positive in, negative back out. */
export const towardSavings = (amount) => (Number(amount) || 0) * INTO_SAVINGS

/** 'to' for money into savings, 'from' for money back out, null for $0. */
export function directionOf(amount) {
  const v = towardSavings(amount)
  return v > 0 ? 'to' : v < 0 ? 'from' : null
}

/** The figure to store for a size and a direction said in words ('to' / 'from'). */
export function storedTransfer(direction, size) {
  const n = Math.abs(Number(size) || 0)
  if (!n) return 0
  return direction === 'from' ? -INTO_SAVINGS * n : INTO_SAVINGS * n
}

/** The bill you marked as your savings contribution. */
export const isMarkedContribution = (t) => t.type === 'Transfer' && t.savingsContribution === true

/** Keys of the marked contribution bills, dormant ones included, so their past rows keep their meaning. */
export const contributionKeys = (templates) =>
  new Set((templates || []).filter(isMarkedContribution).map((t) => t.key))

/** True when a live bill is marked: the screens that show the contribution show it only then. */
export const hasContribution = (templates) => (templates || []).some((t) => t.active && isMarkedContribution(t))

/** Keys of every transfer bill, dormant ones included: what the savings estimate carries. */
export const transferKeys = (templates) =>
  new Set((templates || []).filter((t) => t.type === 'Transfer').map((t) => t.key))

/**
 * What month y/m moved into savings, for next month's estimated savings
 * balance: the rows of `keys` (transferKeys) ticked paid, each in its own
 * direction. An unticked row is not assumed to have gone through.
 */
export function carriedIntoSavings(instances, keys, y, m) {
  if (!instances) return 0
  return sumCents(instances
    .filter((i) => i.year === y && i.month === m && i.paid && keys.has(i.templateKey))
    .map((i) => towardSavings(i.amount)))
}

/**
 * The carry the app uses: every transfer bill, marked or not, so an estimated
 * savings balance follows all the money that moved. Returns (y, m) => amount.
 */
export function savingsCarry(instances, templates) {
  const keys = transferKeys(templates || [])
  return (y, m) => carriedIntoSavings(instances, keys, y, m)
}

/**
 * A row of the marked contribution that moves money into savings: the one kind
 * of transfer row the bill rules count. A withdrawal, a $0 row or a credit is
 * not. `keys` = contributionKeys.
 */
export const isSavingsDue = (i, keys) =>
  keys.has(i.templateKey) && !i.isCredit && towardSavings(i.amount) > 0

/**
 * The row as the bill rules read it (status, bills paid, missed bills, the
 * autopay sweep): a payment into savings is an expense of the same size; any
 * other row is returned as it is. Nothing is stored this way.
 */
export const asBill = (i, keys) =>
  (isSavingsDue(i, keys) ? { ...i, type: 'Expense', amount: -Math.abs(i.amount) } : i)

export const asBills = (list, keys) => list.map((i) => asBill(i, keys))

/**
 * Next month's rows for the last days of this one (the due-soon chip and the
 * bank total), with the contribution counted like any bill: a row already
 * written is read as one, and a marked bill with no row yet is stood in the way
 * nextMonthRows stands in a bill.
 */
export function nextMonthBills(instances, templates, today, amountOf, keys) {
  const due = (t) => t.active && keys.has(t.key) && towardSavings(amountOf(t)) > 0
  const read = templates.map((t) => (due(t) ? { ...t, type: 'Expense' } : t))
  return asBills(nextMonthRows(instances, read, today, amountOf), keys)
}

/**
 * What the marked contribution rows in `list` move into savings, ticked or
 * not: money taken back out is netted against money put in.
 */
export const toSavingsIn = (list, keys) =>
  sumCents(list.filter((i) => keys.has(i.templateKey) && !i.isCredit).map((i) => towardSavings(i.amount)))
