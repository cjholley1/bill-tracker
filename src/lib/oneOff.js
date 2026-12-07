import { amountProblem, parseAmount } from './money'
import { storedAmount } from './writeGuards'
import { CATEGORY_ORDER } from './status'
import { isAdhoc } from './frequency'

// A one-off row added from the Month screen's + button: a charge or a refund
// in one month that belongs to no bill.
//
// It is stored with exactly the fields of the one-off rows the app already
// adds against a bill (addAdhoc), so every reader that copes with those copes
// with this. The one difference is `templateKey: null`: there is no bill. The
// fields, and why each is there:
//   templateKey null     no bill: nothing that works per bill (schedules,
//                        dormancy, deletion of a bill, the subscription audit,
//                        a bill's history and baseline) ever picks it up
//   year, month          the month it belongs to
//   seq 99               as every one-off row; never a scheduled occurrence
//   name                 what it was, as typed
//   category             the group it counts in (totals, Plan, Trends)
//   type 'Expense'       a charge or a refund of one, as a one-off against a bill
//   dueDay               the day, or null for "sometime this month"
//   dueLabel ''          as every row
//   amount               a charge negative, a refund positive (as a credit is)
//   autopay false        it is never marked paid by itself
//   paid                 "already paid", or for a refund "already received";
//                        ticking the row changes it either way
//   userOverride true    typed by hand: no fill-in or schedule change touches it
//   adhoc true           a one-off: no schedule cleanup removes it
//   isCredit             true for a refund: it counts back, as every credit does
//   notes ''             as every row; the name already says what it was
// The id ends in _x<digits>, the one-off id form, which schedule cleanup and
// month generation already step over.

export const ONE_OFF_KEY = 'oneoff'

/** A fresh id for one sheet opening: the same opening always submits the same id. */
export const oneOffId = (y, m, stamp) => `${ONE_OFF_KEY}_${y}-${String(m).padStart(2, '0')}_x${stamp}`

/** The groups a one-off can go in: every group but balances, income and transfers. */
export const oneOffGroups = () => CATEGORY_ORDER.filter((c) => !['Balance', 'Income', 'Transfer'].includes(c))

export const daysIn = (y, m) => new Date(y, m, 0).getDate()

export const ONE_OFF_PROBLEMS = {
  name: 'Say what it was.',
  amount: 'Type an amount.',
  zero: 'Type an amount above zero.',
  unreadable: 'Not understood. Check the figure.',
  cents: 'Cents go to two places. Check the figure.',
  day: (max) => `A day from 1 to ${max}, or leave it blank.`,
  group: 'Pick a group.',
}

/**
 * What the Add sheet stores, or what stops it. `form` is
 * { kind: 'charge'|'refund', name, amount, day, category, paid } as typed.
 * Returns { problems: { field: message }, data } where data is null whenever
 * there is any problem: nothing is ever stored from a form it could not read.
 */
export function planOneOff(form, { y, m }) {
  const problems = {}
  const name = String(form.name ?? '').trim()
  if (!name) problems.name = ONE_OFF_PROBLEMS.name

  const raw = String(form.amount ?? '')
  const bad = amountProblem(raw)     // a minus is refused: the kind says which way it goes
  const amt = bad ? null : parseAmount(raw)
  if (raw.trim() === '') problems.amount = ONE_OFF_PROBLEMS.amount
  else if (bad) problems.amount = bad === 'negative' ? 'Type it without a minus sign: pick Refund instead.' : ONE_OFF_PROBLEMS[bad]
  else if (!amt) problems.amount = ONE_OFF_PROBLEMS.zero

  const max = daysIn(y, m)
  const dayText = String(form.day ?? '').trim()
  let dueDay = null
  if (dayText !== '') {
    const d = Number(dayText)
    if (!Number.isInteger(d) || d < 1 || d > max) problems.day = ONE_OFF_PROBLEMS.day(max)
    else dueDay = d
  }

  const category = form.category
  if (!category || !oneOffGroups().includes(category)) problems.group = ONE_OFF_PROBLEMS.group

  if (Object.keys(problems).length) return { problems, data: null }
  const refund = form.kind === 'refund'
  return {
    problems,
    data: {
      templateKey: null, year: y, month: m, seq: 99,
      name, category, type: 'Expense',
      dueDay, dueLabel: '',
      amount: refund ? Math.abs(amt) : storedAmount('Expense', Math.abs(amt)),
      autopay: false, paid: !!form.paid, userOverride: true, adhoc: true,
      isCredit: refund, notes: '',
    },
  }
}

/**
 * Hands a planned one-off to `store` (DataContext's rowStore, or a stand-in in
 * tests) as one new row with id `id`, and makes the Undo that deletes it.
 * `byId` maps a row id to its stored document: a row id that is already
 * stored, or anything that is not a no-bill one-off, is refused before
 * anything is written. The sheet makes one id per opening, so a second
 * submission of the same opening writes the same document, never a second one.
 * Returns { write, action } for offerWrite.
 */
export function addOneOffWith(store, byId, id, data) {
  if (!isAdhoc(id) || data?.templateKey !== null || !data.adhoc) throw new Error(`addOneOff: not a one-off row ${id}`)
  if (byId.has(id)) throw new Error(`addOneOff: ${id} is already stored`)
  const write = store.set(id, data)
  return { write, action: { label: `Added: ${data.name}`, at: Date.now(), undo: () => store.remove(id) } }
}
