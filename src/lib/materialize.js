// What opening a month writes, worked out without writing anything.
//
// The app keeps one row per bill and date at a fixed id. Opening a month makes
// the rows it lacks, fills in placeholders, moves untouched every-two-weeks rows
// to their date, and (in a future month) drops rows the schedule no longer
// wants. All of that is judged from what this device can see. When that view is
// not confirmed by the server (no signal, a stale cache, a slow first answer)
// the judgement can be wrong: a whole-document set at a row's id would replace
// a row another device already filled in. So the plan is only WRITTEN once the
// view is confirmed; until then its new rows are only SHOWN (see overlayRows),
// and a change to one of them writes just the fields that changed (rowIdFields).
import { cmpMonth, addMonths } from './dates'
import { planMonth, keptIds, instanceId, isAdhoc, occurrencesIn, isPartialRow } from './frequency'
import { accountKindOf } from './projections'
import { signed, storedAmount, amountFollowsTemplate } from './writeGuards'

// A new row, exactly as opening a month and the back-fill both write it.
export const newRow = (t, y, m, occ, seq, amount, estimated) => ({
  templateKey: t.key, year: y, month: m, seq,
  name: t.name, category: t.category, type: t.type,
  dueDay: occ.day ?? null, dueLabel: t.dueLabel || '',
  amount: storedAmount(t.type, amount), autopay: !!t.autopay,
  paid: false, userOverride: false, notes: '', estimated,
})

// How far ahead a month may be opened (and so paid ahead, lib/payAhead).
export const AHEAD_MONTHS = 18

// May month y/m be opened today: this month or later, and not past the limit.
// History is never rewritten.
export const canOpen = (y, m, today) =>
  cmpMonth(y, m, today.y, today.m) >= 0 && y * 12 + m <= today.y * 12 + today.m + AHEAD_MONTHS

// Whether opening its month adds a row for an occurrence (a slot of planMonth):
// no stored row is that occurrence, and no document holds its id (`hasId` asks
// every stored row, of any month). A row that is there is never written over.
export const addsRow = (slot, hasId) => !slot.row && !hasId(slot.id)

// The occurrences of bill t in month y/m that opening the month adds a row for.
// `monthRows` are the stored rows of that month.
export function newSlots(t, y, m, monthRows, hasId, today) {
  if (!t?.active || !canOpen(y, m, today)) return []
  return planMonth(t, y, m, monthRows).slots.filter((s) => addsRow(s, hasId))
}

// The figure and estimate mark a new row starts with. Balances carry the
// previous month's value forward as their default, and a savings account also
// picks up whatever was actually transferred in. Both are presumptions, so they
// are stamped `estimated` -- a presumed number and a recorded one must never
// look identical on screen. Typing a real figure clears the stamp.
// A brand-new account (no row in any earlier month) has no figure anyone typed,
// so its first row is a presumption even at $0: it reads "not recorded yet"
// until a balance is typed. An account with any earlier row is judged exactly
// as before.
function startingFigure(t, y, m, ctx) {
  const { byId, effectiveAmount, paidContribution } = ctx
  let amount = effectiveAmount(t)
  let estimated = false
  if (t.type === 'Balance') {
    const prev = addMonths(y, m, -1)
    const prevInst = byId.get(instanceId(t.key, prev.y, prev.m))
    if (prevInst) {
      // An overdrawn account stays overdrawn. A row that holds only a change made
      // while it was shown has the figure filling it in gives it.
      amount = isPartialRow(prevInst) && !('amount' in prevInst) ? startingFigure(t, prev.y, prev.m, ctx).amount : prevInst.amount
      estimated = true
      if (accountKindOf(t) === 'savings') amount += paidContribution(prev.y, prev.m)
    } else if (amount) {
      estimated = true   // filled in from the bill's own figure: still a presumption
    } else if (!hasEarlierRow(ctx.stored, t.key, y, m)) {
      estimated = true   // a brand-new account: nothing recorded yet
    }
  }
  return { amount, estimated }
}

// Whether bill `key` has a stored row in any month before y/m.
export const hasEarlierRow = (stored, key, y, m) =>
  stored.some((r) => r.templateKey === key && r.year * 12 + r.month < y * 12 + m)

/**
 * Every write opening month y/m calls for, in the order the app has always
 * written them. Nothing is written here.
 *   ctx: { templates, stored, byId, today, effectiveAmount, paidContribution }
 * Returns { ops: [{ kind: 'set'|'update'|'delete', id, data?, key }], creates }.
 * `key` names the op for "already sent" bookkeeping; `creates` is the new rows
 * ({ id, data }) on their own, which is what is shown while nothing is written.
 */
export function planMonthWrites(y, m, ctx) {
  const { templates, stored, byId, today, effectiveAmount } = ctx
  const ops = []
  const creates = []
  if (!canOpen(y, m, today)) return { ops, creates }
  const wanted = new Set()
  const monthRows = stored.filter((i) => i.year === y && i.month === m)

  for (const t of templates) {
    if (!t.active) continue
    for (const id of keptIds(t, y, m)) wanted.add(id)
    // Which stored row is each occurrence (see planMonth): ids and days already
    // stored are kept, and an occurrence with no row gets an id nobody holds.
    for (const slot of planMonth(t, y, m, monthRows).slots) {
      const { occ, id, idSeq, row: existing } = slot
      wanted.add(id)
      wanted.add(instanceId(t.key, y, m, occ.seq))

      if (!existing) {
        if (!addsRow(slot, (x) => byId.has(x))) continue // never write over a row that is there
        const { amount, estimated } = startingFigure(t, y, m, ctx)
        const data = newRow(t, y, m, occ, idSeq, amount, estimated)
        creates.push({ id, data })
        ops.push({ kind: 'set', id, data, key: `set:${id}` })
      } else if (isPartialRow(existing)) {
        // Made by a change to a row that was only shown (see rowIdFields); the
        // fields it lacks are filled in by fillPartialRows, not here.
        continue
      } else if (
        // Heal placeholders: a row imported at $0 that the user has never
        // touched, where we now know a real amount. This is what left
        // Aug-Dec 2026 showing "no bills due".
        !existing.amount && !existing.paid && !existing.notes &&
        !existing.userOverride && effectiveAmount(t)
      ) {
        const data = {
          amount: storedAmount(t.type, effectiveAmount(t)),
          dueDay: occ.day ?? existing.dueDay ?? null,
          healed: true,
          // A balance the app fills in was never recorded, so it carries the
          // estimate mark like any other presumed balance.
          ...(t.type === 'Balance' ? { estimated: true } : {}),
        }
        ops.push({ kind: 'update', id, data, key: `heal:${id}` })
      } else if (
        // An every-two-weeks row that nobody has touched takes its date's day
        // (it sat a day early, had none, or the anchor moved). A paid, noted,
        // hand-set or typed-into row keeps the day it has, and so does a row
        // whose figure is no longer the bill's own.
        (t.frequency || 'monthly') === 'biweekly' && occ.day != null && existing.dueDay !== occ.day &&
        !existing.paid && !existing.notes && !existing.userOverride &&
        amountFollowsTemplate(existing, [signed(t.type, t.amount), signed(t.type, effectiveAmount(t))])
      ) {
        ops.push({ kind: 'update', id, data: { dueDay: occ.day }, key: `day:${id}:${occ.day}` })
      }
    }
  }

  // Drop scheduled rows in FUTURE months that the schedule no longer wants
  // (e.g. a bill switched from monthly to annual). Never touches the current
  // month, anything paid, anything with notes, or a hand-added one-off.
  if (cmpMonth(y, m, today.y, today.m) > 0) {
    for (const i of monthRows) {
      if (i.paid || i.notes || i.userOverride || isAdhoc(i.id) || isPartialRow(i)) continue
      // Never remove a row that has money in it unless this code put it
      // there. A hand-typed amount is the user's, even without an override
      // flag (rows entered before overrides were tracked don't carry one).
      if (i.amount && !i.healed) continue
      if (!wanted.has(i.id)) ops.push({ kind: 'delete', id: i.id, key: `del:${i.id}` })
    }
  }
  return { ops, creates }
}

// ------------------------------------------------- rows that were only shown

// The fields that say which bill, month and slot a row is. They follow from its
// id, so writing them can never change what another device recorded.
export const rowIdFields = (inst) => ({
  templateKey: inst.templateKey, year: inst.year, month: inst.month, seq: inst.seq ?? 1,
})

export { isPartialRow }

// Never filled in on someone's behalf: a missing one reads as unpaid, no
// override, no note, and writing the default could undo another device's mark
// made in the same moment.
const LEFT_ALONE = new Set(['paid', 'userOverride', 'notes'])

/**
 * What each partial row lacks, worked out the way opening its month would have
 * made it: { id -> patch }. A row whose bill is unknown is left as it is.
 *   ctx: { templates, stored, byId, effectiveAmount, paidContribution }
 */
export function fillPartialRows(ctx) {
  const out = new Map()
  const { templates, stored } = ctx
  for (const r of stored) {
    if (!isPartialRow(r) || r.year == null || r.month == null) continue
    const t = templates.find((x) => x.key === r.templateKey)
    if (!t) continue
    const monthRows = stored.filter((i) => i.year === r.year && i.month === r.month)
    const slot = planMonth(t, r.year, r.month, monthRows).slots.find((s) => s.id === r.id)
    const occ = slot?.occ || occurrencesIn(t, r.year, r.month).find((o) => o.seq === (r.seq ?? 1)) || { day: null }
    const { amount, estimated } = startingFigure(t, r.year, r.month, ctx)
    const full = newRow(t, r.year, r.month, occ, r.seq ?? 1, amount, estimated)
    const patch = {}
    for (const [k, v] of Object.entries(full)) if (!(k in r) && !LEFT_ALONE.has(k)) patch[k] = v
    if (Object.keys(patch).length) out.set(r.id, patch)
  }
  return out
}

/**
 * What the screens show: the stored rows, each partial row read with what it
 * lacks filled in, and the month's new rows that are not written yet. A partial
 * row whose bill this device does not have cannot be filled in; it reads with
 * its bill's key as its name, so no screen meets a row without one. Nothing
 * here is written.
 */
export function overlayRows(stored, fills, creates) {
  const have = new Set(stored.map((r) => r.id))
  const read = (r) => (fills.has(r.id) ? { ...fills.get(r.id), ...r } : isPartialRow(r) ? { ...r, name: r.templateKey } : r)
  const rows = fills.size || stored.some(isPartialRow) ? stored.map(read) : stored
  const extra = creates.filter((c) => !have.has(c.id)).map((c) => ({ id: c.id, ...c.data }))
  return extra.length ? [...rows, ...extra] : rows
}

// Ids of the rows on screen that hold planned figures rather than the server's:
// new rows not written yet, and rows that hold only a change made while shown
// and are still to be filled in (`fills`, from fillPartialRows). A partial row
// whose bill this device lacks is never filled in, and is not counted. On a view
// the server has confirmed there are none to speak of: the new rows and the
// filling-in are written at once (no notice that would only flash). Nor are rows
// whose writing this device has already sent (`sent`: op keys, refused ones left
// out): their view is unconfirmed only until the server acknowledges them, and the
// SDK may say so before the rows themselves show up.
export function plannedIds(stored, creates, fills, confirmed, sent = new Set()) {
  if (confirmed) return new Set()
  const out = new Set(stored.filter((r) => isPartialRow(r) && fills.has(r.id) && !sent.has(fillKey(r.id, fills.get(r.id)))).map((r) => r.id))
  const have = new Set(stored.map((r) => r.id))
  for (const c of creates) if (!have.has(c.id) && !sent.has(`set:${c.id}`)) out.add(c.id)
  return out
}

/** The op key of filling in a partial row (opsToSend's bookkeeping). */
export const fillKey = (id, data) => `fill:${id}:${Object.keys(data).sort().join(',')}`

/**
 * Which planned ops to send now. `sent` holds the keys sent earlier that have
 * not shown up in the view yet (they are dropped from it once the plan no longer
 * calls for them); `refused` holds keys the server turned down, which are not
 * tried again.
 */
export function opsToSend(ops, { sent, refused }) {
  const planned = new Set(ops.map((o) => o.key))
  for (const k of [...sent]) if (!planned.has(k)) sent.delete(k)
  return ops.filter((o) => !sent.has(o.key) && !refused.has(o.key))
}

// Whether a listener's latest answer may be judged as the server's: not from
// the cache, and holding no change of ours the server has not acknowledged.
// The SDK calls a query current while a document it holds only through our own
// pending write still lacks the server's version, so fromCache alone is not
// enough. `m` is { fromCache, pending } from snapshot metadata, or undefined
// before the first answer.
export const isConfirmed = (m) => !!m && m.fromCache === false && m.pending === false

// What each kind of write is judged from, and so which listeners must be
// confirmed before it goes: opening a month and the rows a bill edit changes
// need the rows and the bills; settling missions also needs the missions, and
// the autopay sweep needs the settings that switch it on. Adding a property
// picks ids no property, bill or row holds, so it needs all three.
export const VIEW_FOR = {
  rows: ['instances', 'templates'],
  newProperty: ['instances', 'templates', 'properties'],
  missions: ['instances', 'templates', 'missions'],
  autoMark: ['instances', 'templates', 'prefs'],
}
export const viewConfirmed = (meta, labels) => labels.every((l) => isConfirmed(meta[l]))
