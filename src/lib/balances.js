import { sumCents, parseAmount, amountProblem } from './money'
import { planInstanceEdit } from './writeGuards'
import { restoreFields } from './offerWrite'

// The month's account balances: the Accounts line on the summary and the
// "Balances on the 1st" sheet.

/**
 * A new bank or savings account, as a bill: the one shape every place that
 * makes an account writes (Projections' one-click savings account, and the
 * Account type in Bills & Income), filed under Balance. `kind` is 'checking'
 * or 'savings'.
 */
export const newAccountFields = (name, kind) => ({
  name, category: 'Balance', type: 'Balance',
  accountKind: kind, frequency: 'monthly', dueDay: 1, amount: 0,
})

/**
 * The month's balance rows, what they add up to, and how many are carried
 * forward. They come in the order the Grouped view's balances card shows them:
 * the month's own order, by due day (balances have none, so as they are).
 */
export function accountsOf(rows) {
  const list = rows.filter((i) => i.type === 'Balance').sort((a, b) => (a.dueDay ?? 99) - (b.dueDay ?? 99))
  return {
    rows: list,
    total: sumCents(list.map((i) => Number(i.amount) || 0)),   // every account, savings included
    toRecord: list.filter((i) => i.estimated).length,
  }
}

/**
 * What a balance row that is not recorded says it was carried from: the month
 * before, when that month holds a row of the same account. Null when nothing
 * was carried (a brand-new account's first month, or a gap): the sheet then
 * says "not recorded yet" rather than name a month the figure did not come from.
 */
export function carriedFrom(row, rows) {
  const prev = row.month === 1 ? { y: row.year - 1, m: 12 } : { y: row.year, m: row.month - 1 }
  return rows.some((r) => r.templateKey === row.templateKey && r.year === prev.y && r.month === prev.m) ? prev : null
}

/**
 * What one Save of the balances sheet writes. `rows` are the month's balance
 * rows; `entries` maps a row id to the text in its field. For each row:
 *   - a changed figure writes exactly what typing it into the row writes today
 *     (planInstanceEdit): the amount, estimated false, and the override flag;
 *   - a figure left as it was, on a row still marked carried forward, is
 *     confirmed: estimated false, and the override flag (a person decided this
 *     figure, so no later bill edit or fill-in may replace it). With
 *     `confirmed` (a Set of row ids) only the rows in it are; the rest stay
 *     carried forward and nothing is written for them;
 *   - a figure left as it was on a recorded row writes nothing;
 *   - a blank field writes nothing: that account is left exactly as it was;
 *   - text the field cannot read is a problem, and then nothing is written.
 * A negative figure is a figure (an overdrawn account).
 * Returns { problems: { id: 'unreadable' }, writes: [{ id, patch }] }.
 */
export function planBalancesSave(rows, entries, { confirmed } = {}) {
  const problems = {}
  const writes = []
  for (const i of rows) {
    const raw = String(entries?.[i.id] ?? '')
    if (raw.trim() === '') continue
    const bad = amountProblem(raw, { allowNegative: true })
    if (bad) { problems[i.id] = bad; continue }
    let patch = planInstanceEdit(i, { amount: parseAmount(raw) })
    if (!Object.keys(patch).length && i.estimated && (!confirmed || confirmed.has(i.id))) {
      patch = { estimated: false, ...(i.userOverride ? {} : { userOverride: true }) }
    }
    if (Object.keys(patch).length) writes.push({ id: i.id, patch })
  }
  return Object.keys(problems).length ? { problems, writes: [] } : { problems, writes }
}

/**
 * The figure one row of the balances sheet counts for in its Total: what Save
 * would store for it. A readable text with nothing flagged (a minus allowed, an
 * account can be overdrawn) counts as the figure it comes to; a blank, unreadable
 * or flagged text counts as the row's stored figure, which Save leaves as it is.
 */
export function balanceFigure(row, text) {
  const t = String(text ?? '')
  if (t.trim() !== '' && !amountProblem(t, { allowNegative: true })) return parseAmount(t)
  return Number(row.amount) || 0
}

/**
 * What Save will do with one row of the balances sheet, from the text in its
 * field, the text it opened with and whether its tick is set:
 *   'typed'    Save records the typed figure. For a carried-forward row that is
 *              any readable figure typed in place of the opening text, the
 *              carried figure written another way included: that confirms it,
 *              as a tick does. For a recorded row, only a different figure.
 *   'ticked'   a carried-forward row left as it opened, ticked: Save records it.
 *   'carried'  a carried-forward row Save leaves as it is (untouched, put back
 *              to its opening text, cleared, or text that cannot be read).
 *   'recorded' a recorded row Save leaves as it is.
 */
export function balanceRowState(row, text, openedText, ticked) {
  const t = String(text ?? '')
  const readable = t.trim() !== '' && !amountProblem(t, { allowNegative: true })
  if (readable && t !== openedText) {
    if (row.estimated) return 'typed'
    if (Object.keys(planInstanceEdit(row, { amount: parseAmount(t) })).length) return 'typed'
  }
  if (!row.estimated) return 'recorded'
  return ticked && t === openedText ? 'ticked' : 'carried'
}

/**
 * Hands one Save of the balances sheet to `store` (DataContext's rowStore, or
 * a stand-in in tests): every write of `planBalancesSave` in one batch, and
 * the Undo that puts each written field back exactly as stored, removing a
 * field the row never had. `byId` maps a row id to its stored document. A
 * write for a row that is not stored is refused before anything is written.
 * Returns { write, action } for offerWrite.
 */
export function saveBalancesWith(store, byId, writes) {
  if (!writes.length) throw new Error('saveBalances: nothing to write')
  for (const { id } of writes) {
    if (!byId.has(id)) throw new Error(`saveBalances: no stored row ${id}`)
  }
  const backs = writes.map(({ id, patch }) => ({ id, patch: restoreFields(byId.get(id), Object.keys(patch), store.deleted) }))
  const write = store.update(writes.map(({ id, patch }) => ({ id, patch })))
  return {
    write,
    action: {
      label: `Saved ${writes.length} ${writes.length === 1 ? 'balance' : 'balances'}`,
      at: Date.now(),
      undo: () => store.update(backs),
    },
  }
}
