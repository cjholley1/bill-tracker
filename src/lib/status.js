import { cmpMonth } from './dates.js'

// Status codes drive the bold color coding everywhere:
//   paid          green   -- done
//   overdue       red     -- manual bill, past due, unpaid
//   due-soon      amber   -- manual bill, due within 3 days
//   autopay-soon  blue    -- autopay debiting within 3 days (bank watch)
//   autopay-late  amber   -- autopay whose date passed but not confirmed (shown as CONFIRM?)
//   needs-amount  gray    -- display only (displayStatus): an unpaid $0 placeholder
//   upcoming      gray    -- not due yet
//   received      green   -- income, received
//   expected      gray    -- income, not yet received
//   credit        green   -- a refund/credit against a bill
//   not-due       gray    -- scheduled bill that simply isn't due this month
//   on-card       violet  -- a bill that goes on a card (lib/paidWith.js), not ticked:
//                            nothing to pay from the bank, so never overdue, due soon
//                            or an autopay debit. Only a row read through withCards
//                            carries onCard; every other row reads exactly as before.
export function instanceStatus(inst, y, m, today) {
  if (inst?.isCredit) return 'credit'
  const rel = cmpMonth(y, m, today.y, today.m)
  if (inst.type === 'Income') return inst.paid ? 'received' : 'expected'
  if (inst.type !== 'Expense') return inst.paid ? 'paid' : 'upcoming'
  if (inst.paid) return 'paid'
  if (inst.onCard) return 'on-card'
  const due = inst.dueDay
  if (rel < 0) return inst.autopay ? 'autopay-late' : 'overdue'
  if (rel > 0) return 'upcoming'
  if (due == null) return 'upcoming'
  const left = due - today.day
  if (inst.autopay) {
    if (left < 0) return 'autopay-late'
    if (left <= 3) return 'autopay-soon'
    return 'upcoming'
  }
  if (left < 0) return 'overdue'
  if (left <= 3) return 'due-soon'
  return 'upcoming'
}

// A refund added on its own from the Month + button: no bill behind it.
export const isNoBillRefund = (inst) => !!inst?.isCredit && inst.templateKey == null && !!inst.adhoc

// A bill the page can act on: a real expense with an amount to pay. A $0 row is a
// placeholder waiting for a figure, and a credit is money coming back.
// displayStatus below applies the same rule to the chips and cards.
export const isActionable = (inst) =>
  inst?.type === 'Expense' && !inst.isCredit && !!inst.amount

// Whole days from today to a due day in a LATER month, from real dates, so the
// last days of a month can see the first days of the next one.
function daysUntil(y, m, dueDay, today) {
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const due = Date.UTC(y, m - 1, Math.min(dueDay, last))
  return Math.round((due - Date.UTC(today.y, today.m - 1, today.day)) / 86400000)
}

/**
 * What to SHOW for a row. instanceStatus is left exactly as it was; this wraps it
 * for the screens (cards, chips) with three display-only differences:
 *   - a refund added from the Month + button, with no bill behind it, is money
 *     the owner waits for: 'expected' until ticked, then 'received', as income
 *     is (a credit against a bill stays 'credit', as it always was)
 *   - an unpaid expense with no amount is 'needs-amount', never overdue/upcoming
 *   - a bill in a later month that falls within 3 days of today gets the same
 *     due-soon / autopay-soon status as one in this month
 */
export function displayStatus(inst, y, m, today) {
  if (isNoBillRefund(inst)) return inst.paid ? 'received' : 'expected'
  const base = instanceStatus(inst, y, m, today)
  if (inst?.type !== 'Expense' || inst.isCredit || inst.paid) return base
  if (!inst.amount) return 'needs-amount'
  if (base === 'upcoming' && inst.dueDay != null && cmpMonth(y, m, today.y, today.m) > 0
      && daysUntil(y, m, inst.dueDay, today) <= 3) {
    return inst.autopay ? 'autopay-soon' : 'due-soon'
  }
  return base
}

export const STATUS_STYLE = {
  paid:           { bar: 'bg-emerald-500', text: 'text-emerald-400', chip: 'bg-emerald-500/15 text-emerald-400', label: 'PAID' },
  received:       { bar: 'bg-emerald-500', text: 'text-emerald-400', chip: 'bg-emerald-500/15 text-emerald-400', label: 'RECEIVED' },
  credit:         { bar: 'bg-emerald-400', text: 'text-emerald-300', chip: 'bg-emerald-400/15 text-emerald-300', label: 'CREDIT' },
  overdue:        { bar: 'bg-red-500',     text: 'text-red-400',     chip: 'bg-red-500/15 text-red-400',         label: 'OVERDUE' },
  'due-soon':     { bar: 'bg-amber-400',   text: 'text-amber-300',   chip: 'bg-amber-400/15 text-amber-300',     label: 'DUE SOON' },
  'autopay-soon': { bar: 'bg-sky-400',     text: 'text-sky-300',     chip: 'bg-sky-400/15 text-sky-300',         label: 'AUTOPAY' },
  'autopay-late': { bar: 'bg-amber-500',   text: 'text-amber-300',   chip: 'bg-amber-400/15 text-amber-300',     label: 'CONFIRM?' },
  'needs-amount': { bar: 'bg-slate-700',   text: 'text-slate-400',   chip: 'bg-slate-500/15 text-slate-400',     label: 'NO AMOUNT' },
  upcoming:       { bar: 'bg-slate-600',   text: 'text-slate-400',   chip: 'bg-slate-500/15 text-slate-400',     label: 'UPCOMING' },
  expected:       { bar: 'bg-slate-600',   text: 'text-slate-400',   chip: 'bg-slate-500/15 text-slate-400',     label: 'EXPECTED' },
  'on-card':      { bar: 'bg-violet-400',  text: 'text-violet-300',  chip: 'bg-violet-400/15 text-violet-300',   label: 'ON CARD' },
  'not-due':      { bar: 'bg-slate-800',   text: 'text-slate-600',   chip: 'bg-slate-700/40 text-slate-500',     label: 'NOT DUE' },
}

// ------------------------------------------------------------------ categories
// Only the generic categories are named in code. A household's own groups -- a
// rental, a second home, anything with a real name -- are DATA. They live in the
// private database (the settings/categories document and the properties
// collection) and never in this file, which is public.
//
//   settings/categories = { groups: [{ name, emoji, rental }, ...] }   in display order
//
// A group listed there keeps its place in the order and its icon. Whether it
// counts as a rental is the property's own "Rental property" toggle wherever the
// property's record holds one (isRental true or false); the stored flag decides
// only for a group with no property record, or whose record holds no toggle (a
// rental that was sold and removed still counts its history as rental). A
// property that is not listed still gets a group of its own: default icon, and
// its own toggle.
const HEAD_CATEGORIES = ['Balance', 'Income', 'Transfer']
const TAIL_CATEGORIES = ['Large Purchase', 'Subscription', 'Credit Card', 'Bill']
const BASE_EMOJI = {
  Balance: '🏦', Income: '💰', Transfer: '🔄',
  'Large Purchase': '💸', Subscription: '📺', 'Credit Card': '💳', Bill: '🧾',
}
export const DEFAULT_GROUP_EMOJI = '🏠'

// The app's own categories, which a new category may not take in any spelling
// ("bill" next to "Bill" would split one category in two): the one meant, or null.
export const reservedCategory = (name) => {
  const n = String(name ?? '').trim().toLowerCase()
  return [...HEAD_CATEGORIES, ...TAIL_CATEGORIES].find((c) => c.toLowerCase() === n) ?? null
}

/**
 * A category typed into the bill sheet ("+ New category…"): the name to file
 * the bill under, or why it cannot be made. A category is only the name on the
 * bill; nothing else is stored. `listed` are the categories the list offers.
 *   blank     nothing typed
 *   balance   Balance is kept for bank and savings accounts
 *   listed    already a category (one of the app's own, or one in the list,
 *             in any spelling): `existing` is the one to pick
 */
export function newCategory(raw, listed) {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ')
  if (!name) return { problem: 'blank' }
  const reserved = reservedCategory(name)
  if (reserved === 'Balance') return { problem: 'balance' }
  const existing = reserved ?? listed.find((x) => x.toLowerCase() === name.toLowerCase())
  if (existing) return { problem: 'listed', existing }
  return { name }
}

/** Pure: the household's groups, in order, from the two places they are stored. */
export function resolveGroups({ properties = [], config = null } = {}) {
  const reserved = new Set([...HEAD_CATEGORIES, ...TAIL_CATEGORIES])
  const byName = new Map((properties || []).filter((p) => p?.name).map((p) => [p.name, p]))
  const out = []
  const seen = new Set()
  const add = (name, emoji, rental) => {
    if (!name || typeof name !== 'string' || reserved.has(name) || seen.has(name)) return
    seen.add(name)
    out.push({ name, emoji: emoji || DEFAULT_GROUP_EMOJI, rental: !!rental })
  }
  for (const g of Array.isArray(config?.groups) ? config.groups : []) {
    const prop = byName.get(g?.name)
    const rental = typeof prop?.isRental === 'boolean' ? prop.isRental
      : typeof g?.rental === 'boolean' ? g.rental : true
    add(g?.name, g?.emoji, rental)
  }
  for (const p of byName.values()) add(p.name, p.emoji, p.isRental !== false)
  return out
}

// Live bindings: every importer reads the current value at the moment it runs.
// configureCategories() is called by the data layer whenever the stored groups
// change, and the app re-mounts its views on the returned signature so nothing
// keeps a list it computed from the old ones.
export let GROUP_CATEGORIES = []      // every household group (shows its own net)
export let PROPERTY_CATEGORIES = []   // the groups that are rentals
export let CATEGORY_ORDER = [...HEAD_CATEGORIES, ...TAIL_CATEGORIES]
export let CATEGORY_EMOJI = { ...BASE_EMOJI }

export function configureCategories(input) {
  const groups = resolveGroups(input)
  GROUP_CATEGORIES = groups.map((g) => g.name)
  PROPERTY_CATEGORIES = groups.filter((g) => g.rental).map((g) => g.name)
  CATEGORY_ORDER = [...HEAD_CATEGORIES, ...GROUP_CATEGORIES, ...TAIL_CATEGORIES]
  CATEGORY_EMOJI = { ...BASE_EMOJI, ...Object.fromEntries(groups.map((g) => [g.name, g.emoji])) }
  return JSON.stringify(groups)
}
