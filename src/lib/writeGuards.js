import { isAdhoc } from './frequency'
import { accountKindOf } from './projections'

// Expenses are stored negative, income/balances positive. Enforced at every
// write so a single bad row can never flip a month's net again.
export function signed(type, amount) {
  const n = Number(amount) || 0
  if (type === 'Expense') return -Math.abs(n)
  if (type === 'Income' || type === 'Balance') return Math.abs(n)
  return n // Transfer may legitimately be either direction
}

// Forms show an amount without its sign, so "typed the same figure" has to be
// judged on what would be stored. A Transfer's direction is not shown in the
// form, so for a Transfer the same size counts as the same figure.
function sameAmount(type, typed, stored) {
  const next = signed(type, typed)
  const cur = Number(stored) || 0
  if (next === cur) return true
  return type === 'Transfer' && Math.abs(next) === Math.abs(cur)
}

const FLAGS = ['autopay', 'active', 'episodic']

// Fields an older document may not carry, and the value the app already
// assumes for it. The form always re-sends that value; writing it back is not
// an edit, and would turn "never set" into "set" on a save that changed nothing.
const ASSUMED = {
  frequency: (t) => t.frequency || 'monthly',
  accountKind: (t) => accountKindOf(t),
}

// What a template save actually changes. A field the form re-sent with the same
// value is not a change: otherwise flipping one toggle counts as an amount edit
// and every future row is rewritten.
export function templateChanges(t, fields) {
  const changed = {}
  for (const [k, v] of Object.entries(fields)) {
    if (k === 'amount') {
      if (!sameAmount(fields.type || t.type, v, t.amount)) changed.amount = signed(fields.type || t.type, v)
    } else if (k in ASSUMED && t[k] == null) {
      // Judged against what the app would assume AFTER this save: a rename can
      // change the assumed account kind, and the kind the form showed must hold.
      if (v !== ASSUMED[k]({ ...t, ...fields, [k]: undefined })) changed[k] = v
    } else if (FLAGS.includes(k)) {
      if (!!v !== !!t[k]) changed[k] = v
    } else if (JSON.stringify(v) !== JSON.stringify(t[k] ?? null)) {
      changed[k] = v
    }
  }
  // The label is derived from the day by the form; with the day unchanged it
  // is not an edit, and must not be rewritten onto every future row.
  if (!('dueDay' in changed)) delete changed.dueLabel
  return changed
}

// Going dormant removes only the future rows the app itself would put back
// unchanged on reactivation. A row that carries something the user put there
// (a typed or imported figure that is not the template's, a note, a paid mark,
// the override flag) is kept. `expected` is every amount the app could have
// filled in: the template's old and new figure and its history-based figure.
export function dormantRemovable(i, expected) {
  if (i.paid || i.notes || i.userOverride || isAdhoc(i.id)) return false
  if (!i.amount || i.healed || i.estimated) return true
  return expected.some((e) => Math.abs(e) === Math.abs(i.amount))
}

// A new template amount reaches only the rows the app itself filled in: empty,
// healed or presumed figures, or a figure that still equals what the template
// said before. A row holding any other figure (typed, or imported from the old
// spreadsheet) or a note is that month's own record and keeps it.
export function amountFollowsTemplate(i, expected) {
  if (i.userOverride || i.notes) return false
  if (!i.amount || i.healed || i.estimated) return true
  return expected.some((e) => Math.abs(e) === Math.abs(i.amount))
}

// A bill whose template carries no figure is filled in from its own history,
// and that figure moves as each month's actual is recorded. So a row may hold
// any figure the bill had in an EARLIER month and still be the app's guess.
// `pastRows` are the bill's rows up to the current month.
// Only the twelve months before the row count, and never a one-off extra
// charge: an old or unusual figure matching by coincidence must not make an
// imported row look like the app's guess.
export function earlierFigures(i, pastRows) {
  const at = i.year * 12 + i.month
  return pastRows
    .filter((p) => p.amount && !p.isCredit && !isAdhoc(p.id))
    .filter((p) => { const m = p.year * 12 + p.month; return m < at && m >= at - 12 })
    .map((p) => p.amount)
}

// Which rows opening the app may mark paid by itself: this month's autopay
// expenses whose day has passed. Never a row the owner decided by hand, never a
// row of a dormant bill, and never a row carrying a note -- a note may be the
// reason it will not go through ("card expired"), and a wrong "paid" hides a
// missed payment, while an unmarked one only asks to be confirmed.
export function autoMarkable(i, today, dormantKeys) {
  return i.year === today.y && i.month === today.m && i.type === 'Expense' &&
    !!i.autopay && !i.paid && !i.userOverride && !i.notes &&
    !dormantKeys.has(i.templateKey) &&
    i.dueDay != null && i.dueDay < today.day && !!i.amount
}

// What a hand edit of one row actually changes. `patch` is the only thing
// written. userOverride is set only when a figure, due day or paid mark was
// decided by hand; a note, or a save with nothing different, sets nothing and
// never clears an existing flag.
export function planInstanceEdit(inst, fields) {
  const patch = {}
  let byHand = false
  if ('amount' in fields) {
    const n = Number(fields.amount) || 0
    // A credit is stored positive whatever its type, so it keeps its sign.
    const same = inst.isCredit
      ? Math.abs(n) === Math.abs(Number(inst.amount) || 0)
      : sameAmount(inst.type, n, inst.amount)
    if (!same) {
      patch.amount = inst.isCredit ? Math.abs(n) : signed(inst.type, n)
      patch.estimated = false // a typed figure is recorded, not presumed
      byHand = true
    }
  }
  if ('paid' in fields && !!fields.paid !== !!inst.paid) { patch.paid = !!fields.paid; byHand = true }
  if ('dueDay' in fields && (fields.dueDay ?? null) !== (inst.dueDay ?? null)) {
    patch.dueDay = fields.dueDay ?? null
    byHand = true
  }
  if ('notes' in fields && (fields.notes || '') !== (inst.notes || '')) patch.notes = fields.notes || ''
  if (byHand && !inst.userOverride) patch.userOverride = true
  return patch
}

// The payload that puts a deleted document back: exactly its stored fields, no
// id (the id is the path, and Firestore rejects an undefined field).
export function withoutId(d) {
  const { id, ...rest } = d
  return rest
}
