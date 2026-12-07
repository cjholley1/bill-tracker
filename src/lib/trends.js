// Display-only helpers for the Trends screen. Nothing here feeds a write path.
import { accountKindOf } from './projections'
import { CARD_CATEGORY } from './paidWith'

// Signed spend of one Expense row: a credit (a refund, stored positive) is money
// back, so it counts negative. Mirrors monthTotals and Subscriptions.
export const spendOf = (i) => (i.isCredit ? -Math.abs(i.amount || 0) : Math.abs(i.amount || 0))

/**
 * Category -> total spend over a list of month lists. Refunds come off the
 * category; a category refunded more than it charged reads as 0, not negative.
 *
 * A bill on a card (onCard, lib/paidWith.js) is inside its card's payment, so
 * counting it in its own category as well would count it twice. It stays in its
 * own category (so a subscription still shows what subscriptions cost) and the
 * same money comes off Credit Card, so the categories still add up to the spend.
 * When the bills on cards come to more than the card payments, Credit Card reads
 * 0 like any other category; cardShortfall says by how much.
 */
export function categoryTotals(monthLists, isSpend) {
  const sums = new Map()
  const add = (c, v) => sums.set(c, (sums.get(c) || 0) + v)
  for (const list of monthLists) {
    for (const i of list || []) {
      if (!isSpend(i)) continue
      if (i.onCard) add(CARD_CATEGORY, -spendOf(i))
      add(i.category, spendOf(i))
    }
  }
  for (const [c, s] of sums) if (s < 0) sums.set(c, 0)
  return sums
}

// Axis tick: "$500", "$1.5k", "$1.25k", "$12.5k", keeping the sign.
export function axisMoney(v) {
  const a = Math.abs(v)
  const sign = v < 0 && Math.round(a) !== 0 ? '-' : ''
  if (a < 1000) return `${sign}$${Math.round(a)}`
  const k = a / 1000
  const text = (a < 10000 ? k.toFixed(2) : k.toFixed(1)).replace(/\.?0+$/, '')
  return `${sign}$${text}k`
}

/**
 * How much more the bills on cards came to than the card payments in these month
 * lists, or 0: the part categoryTotals cannot take off Credit Card, so it reads 0.
 */
export function cardShortfall(monthLists, isSpend) {
  let card = 0
  for (const list of monthLists) for (const i of list || []) if (isSpend(i) && i.category === CARD_CATEGORY) card += spendOf(i)
  return Math.max(0, cardSpend(monthLists, isSpend) - card)
}

/** What the bills on cards in these month lists came to, refunds off. */
export function cardSpend(monthLists, isSpend) {
  let s = 0
  for (const list of monthLists) for (const i of list || []) if (i.onCard && isSpend(i)) s += spendOf(i)
  return s
}

/**
 * Total of the checking-account Balance rows in one month, or null when the
 * month has no recorded checking row (so the chart shows a gap, not a $0 cliff).
 * `estimated` is true when any contributing row is a carried-forward guess.
 * Kind comes from the template (same rule as Projections); a row whose template
 * is gone falls back to its own name.
 */
export function checkingBalance(list, templateByKey) {
  let sum = 0, any = false, estimated = false
  for (const i of list) {
    if (i.type !== 'Balance' || !i.amount) continue
    const t = templateByKey?.get(i.templateKey) || { name: i.name }
    if (accountKindOf(t) !== 'checking') continue
    sum += i.amount
    any = true
    if (i.estimated) estimated = true
  }
  return any ? { value: sum, estimated } : null
}

/**
 * How many trailing months reach back to the first month that holds data, so
 * "All" never silently cuts history off. `keys` are "YYYY-MM" month keys.
 * Never fewer than `min`.
 */
export function monthsBackToFirst(keys, today, min = 12) {
  let first = null
  for (const k of keys) {
    const [y, m] = k.split('-').map(Number)
    const idx = y * 12 + (m - 1)
    if (!Number.isFinite(idx)) continue
    if (first == null || idx < first) first = idx
  }
  if (first == null) return min
  return Math.max(min, today.y * 12 + (today.m - 1) - first)
}

// Which of the four views is showing, remembered the way the range is.
export const VIEW_STORE_KEY = 'bt.trendsView'
export function readView(valid, fallback) {
  try {
    const v = localStorage.getItem(VIEW_STORE_KEY)
    return valid.includes(v) ? v : fallback
  } catch { return fallback }
}
export function writeView(v) {
  try { localStorage.setItem(VIEW_STORE_KEY, v) } catch { /* private mode: the view just resets */ }
}

export const RANGE_STORE_KEY = 'bt.trendsRange'
export function readRange(valid, fallback = '12m') {
  try {
    const v = localStorage.getItem(RANGE_STORE_KEY)
    return valid.includes(v) ? v : fallback
  } catch { return fallback }
}
export function writeRange(v) {
  try { localStorage.setItem(RANGE_STORE_KEY, v) } catch { /* private mode: range just resets */ }
}
