import { isAdhoc, planMonth } from './frequency'
import { cmpMonth, addMonths } from './dates'
import { accountKindOf, midx } from './projections'
import { plainNumber, parseAmount, amountProblem } from './money'
import { asBill } from './savings'
import { samePaidWith } from './paidWith'

// Expenses are stored negative, income/balances positive. Enforced at every
// write so a single bad row can never flip a month's net again.
export function signed(type, amount) {
  const n = Number(amount) || 0
  if (type === 'Expense') return -Math.abs(n)
  if (type === 'Income' || type === 'Balance') return Math.abs(n)
  return n // Transfer may legitimately be either direction
}

// Amounts are money: two figures that agree to the cent are the same figure.
// A stored sum can carry float noise (2048.2999999999997); a form shows it as
// 2048.30, and saving that unchanged is not an edit.
// Rounded on the size, the way a form shows it (amountText), so a negative
// figure at a half cent compares equal to its own text.
const cents = (n) => { const v = Number(n) || 0; return Math.sign(v) * Math.round(Math.abs(v) * 100) || 0 }

// The one rule for a figure's sign, used wherever a figure is stored: typed on
// a row or a bill, generated for a new month, or passed from a bill to its rows.
//   A balance or a transfer can go either way, so it is the number itself,
//   sign included, and its field shows the sign.
//   Anything else is typed and shown as a size. It keeps the direction already
//   recorded (`stored`), so an imported refund stays a refund and an untouched
//   save changes nothing; its type sets the direction only when no figure is
//   recorded yet.
export const signedAsTyped = (type) => type === 'Transfer' || type === 'Balance'
export function storedAmount(type, figure, stored = 0) {
  const n = Number(figure) || 0
  if (signedAsTyped(type)) return n
  const cur = Number(stored) || 0
  return (cents(cur) !== 0 ? Math.sign(cur) * Math.abs(n) : signed(type, n)) || 0   // never -0
}

/**
 * A new bill's document, as the New sheet writes it (DataContext addTemplate):
 * the defaults, then the sheet's fields, then the amount by the sign rule. It
 * sorts after every bill there is.
 */
// A bill's key, from its name: lower case, dashes. Empty for a name with no
// letter (a to z) or digit, which no bill can be stored under: the sheet asks
// for another name before it closes.
export const billKeyOf = (name) =>
  String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 56)

export function newTemplateDoc(key, fields, templates) {
  const maxSort = Math.max(0, ...templates.map((t) => t.sortOrder ?? 0))
  const type = fields.type || 'Expense'
  return {
    key, active: true, autopay: false, notes: '', dueLabel: '', dueDay: null,
    frequency: 'monthly', nextDue: null, anchorDate: null, dueDay2: null,
    sortOrder: maxSort + 1, ...fields, amount: storedAmount(type, fields.amount ?? 0),
  }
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
      // A change of type re-signs the figure; otherwise its direction is kept.
      const type = fields.type || t.type
      const next = storedAmount(type, v, type === t.type ? t.amount : 0)
      if (cents(next) !== cents(t.amount)) changed.amount = next
    } else if (k === 'currentOverride') {
      // An untouched field sends back what the parser reads from the stored
      // figure, so that reading is "unchanged", even for a figure kept below a
      // cent. "Not set" is exactly what the forecast takes as not set: nothing
      // stored, or empty text. Anything else is "unchanged" only when the
      // forecast (which reads it as a number) and the sheet (which shows what
      // the parser reads) see the same figure; text from an import that the two
      // read differently is written on any save, a clear included.
      const raw = t[k]
      const unset = raw == null || raw === ''
      const was = unset ? null : parseAmount(String(raw))
      const agrees = was != null && (typeof raw === 'number' ? Number.isFinite(raw) : Math.abs(Number(raw) - was) <= 0.0051)
      const same = v == null ? unset : agrees && cents(v) === cents(was)
      if (!same) changed[k] = v
    } else if (k === 'paidWith') {
      // Which card a bill goes on (lib/paidWith.js). Judged on what the mark
      // says, so a form that re-sends it written another way, or "bank" for a
      // bill that never had one, is not an edit. Back to the bank is null.
      if (!samePaidWith(v, t[k])) changed[k] = v && v.card ? v : null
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
// What a saved change to a bill does to one of its unpaid rows from this month
// on. `changed` is what templateChanges returned; `appFigures` are the figures
// the app itself could have put in this row. The row takes the bill's new
// figure by the one sign rule (storedAmount): a balance or transfer as the bill
// holds it, anything else in the row's own direction, or the new type's when
// the type changed. A balance filled in this way is the app's figure, not a
// recorded one, so it carries the estimate mark.
export function billRowPatch(t, changed, i, appFigures) {
  const patch = {}
  for (const f of ['name', 'category', 'type', 'dueLabel', 'autopay']) {
    if (f in changed) patch[f] = changed[f]
  }
  // A figure that belongs to one month (typed, imported, or annotated) is
  // that month's record -- a template edit must never overwrite it.
  if ('amount' in changed && amountFollowsTemplate(i, appFigures)) {
    const type = changed.type || t.type
    patch.amount = storedAmount(type, changed.amount, 'type' in changed ? 0 : i.amount)
    if (type === 'Balance') patch.estimated = true
  }
  if ('dueDay' in changed && !i.userOverride) patch.dueDay = changed.dueDay
  return patch
}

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

// Which rows opening the app may mark paid by itself: autopay expenses whose
// day has passed -- this month's, and the month just ended's (every day of it
// has passed, including the last, which can never be "before today" in its own
// month). Older months are left alone: a payment that never went through must
// stay visible in the missed-bills banner. Never a row the owner decided by
// hand, never a row of a dormant bill, never a bill with no due day, and never
// a row carrying a note -- a note may be the reason it will not go through
// ("card expired"), and a wrong "paid" hides a missed payment, while an
// unmarked one only asks to be confirmed.
// The rows the autopay sweep ticks today. A payment into savings on the marked
// contribution is read as the bill it is (asBill), so it is ticked after its day
// like any autopay bill; other transfers never are.
export function autopayDue(instances, templates, contributionKeys, today) {
  const dormant = new Set(templates.filter((x) => !x.active).map((x) => x.key))
  return instances.filter((i) => autoMarkable(asBill(i, contributionKeys), today, dormant))
}

// The stored row for an extra entry against bill `t` in month y/m. `paid` is
// how the form left it: a one-off transfer is recorded as already done unless
// the owner says it is still to do; any other extra entry starts unpaid.
export function oneOffRow(t, y, m, { amount, dueDay, notes, isCredit, paid = false }) {
  return {
    templateKey: t.key, year: y, month: m, seq: 99,
    name: t.name, category: t.category, type: t.type,
    dueDay: dueDay ?? null, dueLabel: '', amount: isCredit ? Math.abs(amount) : storedAmount(t.type, amount),
    autopay: false, paid: !!paid, userOverride: true, adhoc: true,
    isCredit: !!isCredit, notes: notes || '',
  }
}

export function autoMarkable(i, today, dormantKeys) {
  if (i.type !== 'Expense' || !i.autopay || i.paid || i.userOverride || i.notes ||
      dormantKeys.has(i.templateKey) || i.dueDay == null || !i.amount) return false
  const prev = addMonths(today.y, today.m, -1)
  return (i.year === today.y && i.month === today.m && i.dueDay < today.day) ||
    (i.year === prev.y && i.month === prev.m)
}

// A schedule change (how often, next due, anchor date, days) leaves FUTURE rows
// the new schedule no longer wants. `t` is the bill as it will be saved; `rows`
// are its stored rows. Of the unwanted ones, only those the app filled in itself
// go (see dormantRemovable); a row with the owner's own figure, a note, a paid
// mark or an override stays and is counted. The current month is never touched.
// `expectedFor(row)` is every figure the app could have put in that row.
// Whether a saved change to a bill changes when its rows fall. A first nextDue
// on a bill that had none is the sheet filling a blank, not a new schedule.
const SCHEDULE_FIELDS = ['frequency', 'nextDue', 'anchorDate', 'dueDay', 'dueDay2']
export function scheduleChanged(t, changed) {
  return SCHEDULE_FIELDS.some((f) => f in changed && !(f === 'nextDue' && !t.nextDue))
}

export function staleScheduleRows(t, rows, today, expectedFor) {
  const removable = []
  let kept = 0
  if (t.active === false) return { removable, kept }
  const months = new Map()
  for (const r of rows) {
    if (r.templateKey !== t.key || cmpMonth(r.year, r.month, today.y, today.m) <= 0) continue
    const k = r.year * 12 + r.month
    if (!months.has(k)) months.set(k, [])
    months.get(k).push(r)
  }
  for (const list of months.values()) {
    for (const r of planMonth(t, list[0].year, list[0].month, list).leftover) {
      if (dormantRemovable(r, expectedFor(r))) removable.push(r)
      else kept++
    }
  }
  return { removable, kept }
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
    const cur = Number(inst.amount) || 0
    // A credit is stored positive whatever its type; the rest follow the one
    // sign rule above.
    const next = inst.isCredit ? Math.abs(n) : storedAmount(inst.type, n, cur)
    const same = inst.isCredit ? Math.abs(cents(n)) === Math.abs(cents(cur)) : cents(next) === cents(cur)
    if (!same) {
      patch.amount = next
      patch.estimated = false // a typed figure is recorded, not presumed
      byHand = true
    }
  }
  if ('paid' in fields && !!fields.paid !== !!inst.paid) { patch.paid = !!fields.paid; byHand = true }
  if ('dueDay' in fields && (fields.dueDay ?? null) !== (inst.dueDay ?? null)) {
    patch.dueDay = fields.dueDay ?? null
    // Marks the day as typed, so the 1st on a bill with no day of its own is
    // not read as the old default.
    if (patch.dueDay != null && !inst.dayByHand) patch.dayByHand = true
    byHand = true
  }
  if ('notes' in fields && (fields.notes || '') !== (inst.notes || '')) patch.notes = fields.notes || ''
  if (byHand && !inst.userOverride) patch.userOverride = true
  return patch
}

// The payload that puts a deleted document back: exactly its stored fields, no
// id (the id is the path, and Firestore rejects an undefined field). A row as
// the screens read it may carry onCard (lib/paidWith.js) or offSchedule
// (lib/offSchedule.js), which are never stored, so they are dropped too: a row
// written back from a read copy stays as stored.
export function withoutId(d) {
  const { id, onCard, offSchedule, ...rest } = d
  return rest
}

// What saving the property sheet changes, and which figures it cannot take.
// Only a field that differs is written: a save with nothing changed writes
// nothing, a stored 0 stays 0, and a figure the form cannot take is reported so
// the save is refused instead of storing "not set" or another number over it.
// The management fee is typed as a percentage of the rent (managementFeePct). The
// dollar fee entered before it (managementFee) is not a field of the sheet: no save
// ever writes, converts or clears it.
const PROPERTY_NUMBERS = ['interestRate', 'managementFeePct', 'maintenanceReserve', 'rentAmount',
  'purchasePrice', 'estValue', 'mortgageBalance', 'cashInvested']
const PROPERTY_TEXT = ['mortgageHolder', 'insuranceCarrier', 'notes']
// The money figures, read as a money field reads everywhere else (lib/money). The
// fee percentage and the interest rate are rates: plain figures read exactly as
// typed, any places, no sums.
export const PROPERTY_MONEY = ['maintenanceReserve', 'rentAmount', 'purchasePrice', 'estValue', 'mortgageBalance', 'cashInvested']

/**
 * One figure of the property sheet as typed: { value, problem }. value is the
 * number to store (null for blank); problem is 'unreadable' or, for a money
 * figure, 'cents' (a plain figure with more than two places after the point:
 * it would be stored as typed, not to the cent), or for the fee percentage
 * 'over' (above 100). The fee percentage takes no dollar sign: a "$" there is
 * a dollar figure typed in the wrong field. A money figure takes what it
 * always took (digits, $, thousands commas, a minus, a %), stored as before, and
 * also a sum, whose answer to the cent is stored. A minus is a matter for the
 * caller (negativeCosts).
 */
export function propertyFigure(k, raw) {
  const text = String(raw ?? '')
  const plain = plainNumber(text)
  if (k === 'managementFeePct') {
    if (plain === undefined || text.includes('$')) return { value: undefined, problem: 'unreadable' }
    return plain > 100 ? { value: undefined, problem: 'over' } : { value: plain, problem: null }
  }
  if (!PROPERTY_MONEY.includes(k)) return plain === undefined ? { value: undefined, problem: 'unreadable' } : { value: plain, problem: null }
  if (plain !== undefined) return plain != null && /\.\d{3}/.test(text) ? { value: undefined, problem: 'cents' } : { value: plain, problem: null }
  const problem = amountProblem(text, { allowNegative: true })
  return problem ? { value: undefined, problem } : { value: parseAmount(text), problem: null }
}

export function propertyChanges(p, form) {
  const patch = {}
  const unreadable = []
  const cents = []
  const over = []
  for (const k of PROPERTY_NUMBERS) {
    // A money figure as it opened, while nobody types in it, is never flagged for
    // its places or rewritten (whatever was stored); text that is no figure at
    // all is still flagged, as it always was.
    const untouched = PROPERTY_MONEY.includes(k) && String(form[k] ?? '') === String(p[k] ?? '')
    const { value, problem } = propertyFigure(k, form[k])
    if (untouched) { if (problem === 'unreadable') unreadable.push(k); continue }
    // A figure stored as text ("1200") is the same figure, not an edit.
    const cur = p[k] == null || p[k] === '' ? null : Number(p[k])
    if (problem === 'cents') cents.push(k)
    else if (problem === 'over') over.push(k)
    else if (problem) unreadable.push(k)
    else if (value !== cur) patch[k] = value
  }
  for (const k of PROPERTY_TEXT) if ((form[k] || '') !== (p[k] || '')) patch[k] = form[k] || ''
  if (!!form.isRental !== !!p.isRental) patch.isRental = !!form.isRental
  return { patch, unreadable, cents, over }
}

// ------------------------------------------------------------------ missions

// What the mission sheet may save, and why not when it may not. `form` is the
// sheet's own state (description, targetAmount text, year, month); `g` is the
// stored mission when editing, null for a new one.
//   * A new mission needs a name, a target above zero, and a month that has not
//     passed (it would be settled the moment it was saved).
//   * An existing mission is held to the same name and target, but a month
//     already in the past is fine: it is that mission's own date, and an
//     achieved or lapsed record must stay editable. A mission whose stored name
//     is already blank is not blocked from other edits.
// Returns { problems, fields }: problems is { description, amount, month } with
// a code for each thing that is wrong; fields is what to write, only when
// nothing is wrong. Re-dating a resolved mission into the present or future puts
// it back in play (status active, ticked, no resolved time).
export function planMissionSave(form, today, g = null) {
  const problems = {}
  const name = String(form.description ?? '').trim()
  if (!name && (!g || String(g.description ?? '').trim())) problems.description = 'blank'

  const raw = String(form.targetAmount ?? '')
  const bad = amountProblem(raw)
  const target = parseAmount(raw)
  if (bad) problems.amount = bad
  else if (target == null) problems.amount = 'blank'
  else if (!(target > 0)) problems.amount = 'zero'

  const year = Number(form.year), month = Number(form.month)
  const past = cmpMonth(year, month, today.y, today.m) < 0
  if (!g && past) problems.month = 'past'

  if (Object.keys(problems).length) return { problems, fields: null }

  const fields = { description: name, targetAmount: target, targetDate: { year, month } }
  if (g) {
    const moved = g.targetDate?.year !== year || g.targetDate?.month !== month
    if (moved && (g.status || 'active') !== 'active' && !past) {
      Object.assign(fields, { status: 'active', checked: true, resolvedAt: null })
    }
  }
  return { problems, fields }
}

// Leaving the list of missions that count: an active or a lapsed one can be
// dropped. It is unticked and stamped with when it was dropped.
export const missionDropFields = (now) => ({ status: 'abandoned', checked: false, resolvedAt: now })
export const canDropMission = (g) => ['active', 'lapsed'].includes(g.status || 'active')

// Putting a dropped mission back in play. It counts again (ticked) only if its
// month has not passed; a past-dated one comes back unticked, where the row
// asks for a new date, rather than being settled by the app the moment it is
// back.
export const canRestoreMission = (g) => g.status === 'abandoned'
export function missionRestoreFields(g, today) {
  const past = !!g.targetDate && cmpMonth(g.targetDate.year, g.targetDate.month, today.y, today.m) < 0
  return { status: 'active', checked: !past, resolvedAt: null }
}

// Marking a mission achieved by hand ("Mission accomplished"): one finished
// early, or paid for some way the savings balance does not show. It stores
// exactly what the app's own settlement below stores for an achieved mission,
// the same three fields in the same order, so the two cannot be told apart and
// nothing judges it again (the settlement only looks at ticked, active ones).
export const canAccomplishMission = (g) => ['active', 'lapsed'].includes(g.status || 'active')
export const missionAccomplishedFields = (now) => ({ checked: false, status: 'achieved', resolvedAt: now })

// The way back for an achieved mission whose month has not passed (or that has
// no month), once its Undo has gone. The app only ever settles a mission after
// its month, so such a mission was marked by hand. It goes back ticked and
// active (missionRestoreFields). One whose month has passed stays a record; its
// sheet says to move the date forward, which planMissionSave turns into a return.
export const canReopenAchievedMission = (g, today) => g.status === 'achieved' &&
  (!g.targetDate || cmpMonth(g.targetDate.year, g.targetDate.month, today.y, today.m) >= 0)

// What the app does by itself to a mission whose month has passed: a ticked,
// active one is settled to achieved or lapsed by comparing the savings balance
// recorded at its month with its target, and unticked. With no balance on record
// there is nothing to judge it on and it is left alone. `savingsAt(y, m)` gives
// that balance or null. Returns what to write, or null when nothing happens.
// The effect in DataContext writes exactly this; the Undo below is planned from
// it, so the two cannot drift apart.
export function missionSettlement(g, today, savingsAt, now) {
  if (!(g.checked && g.status === 'active' && g.targetDate)) return null
  if (midx(g.targetDate.year, g.targetDate.month) >= midx(today.y, today.m)) return null
  const bal = savingsAt(g.targetDate.year, g.targetDate.month)
  if (bal == null) return null
  return { checked: false, status: bal >= g.targetAmount ? 'achieved' : 'lapsed', resolvedAt: now }
}

// Undo for a mission edit. `g` is the mission as stored, `fields` what the tap
// writes. If the app will settle the mission as a result of that write (the
// ticked, active, past-dated case above), Undo must put back what the app
// writes too, or the mission stays settled. So: `keys` are the edited fields plus
// checked, status and resolvedAt in that case, and Undo restores each exactly as
// stored. `offer` is false only for a plain tick or untick that nothing settles:
// the tap itself reverses it.
export function missionEditUndo(g, fields, today, savingsAt) {
  const keys = Object.keys(fields)
  const settles = missionSettlement({ ...g, ...fields }, today, savingsAt, 0)
  if (settles) for (const k of Object.keys(settles)) if (!keys.includes(k)) keys.push(k)
  const plainTick = keys.length === 1 && keys[0] === 'checked'
  return { offer: !plainTick, keys }
}
