import { cmpMonth } from './dates.js'

// Status codes drive the bold color coding everywhere:
//   paid          green   -- done
//   overdue       red     -- manual bill, past due, unpaid
//   due-soon      amber   -- manual bill, due within 3 days
//   autopay-soon  blue    -- autopay debiting within 3 days (bank watch)
//   autopay-late  blue    -- autopay whose date passed but not confirmed
//   upcoming      gray    -- not due yet
//   received      green   -- income, received
//   expected      gray    -- income, not yet received
//   credit        green   -- a refund/credit against a bill
//   not-due       gray    -- scheduled bill that simply isn't due this month
export function instanceStatus(inst, y, m, today) {
  if (inst?.isCredit) return 'credit'
  const rel = cmpMonth(y, m, today.y, today.m)
  if (inst.type === 'Income') return inst.paid ? 'received' : 'expected'
  if (inst.type !== 'Expense') return inst.paid ? 'paid' : 'upcoming'
  if (inst.paid) return 'paid'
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

export const STATUS_STYLE = {
  paid:           { bar: 'bg-emerald-500', text: 'text-emerald-400', chip: 'bg-emerald-500/15 text-emerald-400', label: 'PAID' },
  received:       { bar: 'bg-emerald-500', text: 'text-emerald-400', chip: 'bg-emerald-500/15 text-emerald-400', label: 'RECEIVED' },
  credit:         { bar: 'bg-emerald-400', text: 'text-emerald-300', chip: 'bg-emerald-400/15 text-emerald-300', label: 'CREDIT' },
  overdue:        { bar: 'bg-red-500',     text: 'text-red-400',     chip: 'bg-red-500/15 text-red-400',         label: 'OVERDUE' },
  'due-soon':     { bar: 'bg-amber-400',   text: 'text-amber-300',   chip: 'bg-amber-400/15 text-amber-300',     label: 'DUE SOON' },
  'autopay-soon': { bar: 'bg-sky-400',     text: 'text-sky-300',     chip: 'bg-sky-400/15 text-sky-300',         label: 'AUTOPAY' },
  'autopay-late': { bar: 'bg-sky-600',     text: 'text-sky-400',     chip: 'bg-sky-500/15 text-sky-400',         label: 'AUTOPAY' },
  upcoming:       { bar: 'bg-slate-600',   text: 'text-slate-400',   chip: 'bg-slate-500/15 text-slate-400',     label: 'UPCOMING' },
  expected:       { bar: 'bg-slate-600',   text: 'text-slate-400',   chip: 'bg-slate-500/15 text-slate-400',     label: 'EXPECTED' },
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
// A group listed there is used as written. A property that is not listed still
// gets a group of its own: default icon, and its own "Rental property" toggle
// decides whether it counts as a rental.
const HEAD_CATEGORIES = ['Balance', 'Income', 'Transfer']
const TAIL_CATEGORIES = ['Large Purchase', 'Subscription', 'Credit Card', 'Bill']
const BASE_EMOJI = {
  Balance: '🏦', Income: '💰', Transfer: '🔄',
  'Large Purchase': '💸', Subscription: '📺', 'Credit Card': '💳', Bill: '🧾',
}
export const DEFAULT_GROUP_EMOJI = '🏠'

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
    add(g?.name, g?.emoji, typeof g?.rental === 'boolean' ? g.rental : prop ? prop.isRental !== false : true)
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
