// How a Yearly Matrix cell reads (views/Matrix.jsx matrixRows builds the cells).
// A cell is { rows: [{ row, bill }], ahead: [{ t, slot, bill }] }: its stored
// rows, and the rows opening a month nobody has opened would add.
import { cmpMonth, MONTHS_FULL } from './dates'
import { fmt, fmtExact, sumCents } from './money'

// What one row means for its month: what a bill cost, or an income brought in.
// A credit or refund counts the other way (money back on a bill).
export const valueOf = (bill) => (bill.isCredit ? -Math.abs(bill.amount) : Math.abs(bill.amount))

// What a month really cost (or brought in): every stored row, credits taken off.
export const cellTotal = (cell) => sumCents(cell.rows.map((e) => valueOf(e.bill)))
// What the rows of a month nobody has opened are expected to come to.
export const aheadTotal = (cell) => sumCents(cell.ahead.map((e) => valueOf(e.bill)))

// The average of what the months with stored rows really cost. Months not
// opened yet are not in it.
export function rowAverage(r) {
  const totals = Object.values(r.cells).filter((c) => c.rows.length).map(cellTotal)
  return totals.length ? sumCents(totals) / totals.length : 0
}

// The sign a figure carries: money back on a bill is "+", income gone back out "−".
const signOf = (n, type, unit = 1) => (n < 0 && Math.round(-n * unit) > 0 ? (type === 'Income' ? '−' : '+') : '')
// As the grid writes it, in whole dollars with no "$".
export const figure = (n, type) => `${signOf(n, type)}${Math.round(Math.abs(n))}`
// As the average writes it, in whole dollars.
export const money = (n, type) => `${signOf(n, type)}${fmt(n)}`
// As the panel writes it: the figure in full, cents when it has them ("$10.99", "$120").
export const moneyExact = (n, type) => `${signOf(n, type, 100)}${fmtExact(n)}`

const lateFor = (b, today) => cmpMonth(b.year, b.month, today.y, today.m) < 0 ||
  (cmpMonth(b.year, b.month, today.y, today.m) === 0 && (b.dueDay ?? 99) < today.day)

// The colour of stored rows: green all paid; violet owed on a card (never a late
// payment from the bank); red a bill past due and not paid (blue when it is on
// autopay); muted income and money back; grey still to come. A card mark covers
// whole months, so a month's rows are all on the card or none are.
export function toneOf(entries, today) {
  const open = entries.map((e) => e.bill).filter((b) => !b.paid)
  if (!open.length) return 'text-emerald-400'
  if (open.some((b) => b.onCard)) return 'text-violet-400'
  const owed = open.filter((b) => b.type === 'Expense' && valueOf(b) > 0 && lateFor(b, today))
  if (owed.some((b) => !b.autopay)) return 'text-red-400 font-bold'
  if (owed.length) return 'text-sky-400'
  if (open.every((b) => b.type === 'Income' || valueOf(b) < 0)) return 'text-slate-500'
  return 'text-slate-400'
}

// The rows a cell's figure and count describe: its stored rows when it has any
// (a row not made yet in a month already opened is in the sheet, to pay ahead),
// otherwise the rows opening the month would make.
export const shownOf = (cell) => (cell.rows.length ? cell.rows : cell.ahead)

// AVG as the grid writes it: a dash when no month has a stored row yet.
export const averageText = (r) =>
  (Object.values(r.cells).some((c) => c.rows.length) ? money(rowAverage(r), r.type) : '—')

// What a screen reader says for a cell: the bill, the month, its state and the
// figure in full, e.g. "Electric Co-op, January 2027, not opened yet, expected $138".
// The states follow the colours (toneOf): on a card before late, late before autopay.
export function cellLabel(name, m, year, cell, type, today) {
  const words = [name, `${MONTHS_FULL[m - 1]} ${year}`]
  const income = type === 'Income'
  const rows = shownOf(cell)
  if (!cell.rows.length) {
    words.push('not opened yet')
    const card = cell.ahead.find((e) => e.bill.onCard)?.bill.onCard
    if (card) words.push(`on ${card.name}`)
    words.push(`expected ${fmtExact(aheadTotal(cell))}`)
  } else {
    const n = rows.length, paid = rows.filter((e) => e.bill.paid).length
    const done = income ? 'received' : 'paid'
    words.push(paid === n ? done : paid ? `part ${done}, ${paid} of ${n} ${done}` : `not ${done}`)
    const open = rows.map((e) => e.bill).filter((b) => !b.paid)
    const card = open.find((b) => b.onCard)?.onCard
    const owed = open.filter((b) => b.type === 'Expense' && valueOf(b) > 0)
    if (card) words.push(`on ${card.name}`)
    else if (owed.some((b) => !b.autopay && lateFor(b, today))) words.push('late')
    else if (owed.some((b) => b.autopay)) words.push('autopay')
    const total = cellTotal(cell)
    words.push(total < 0 && Math.round(-total * 100) > 0 ? `${income ? 'minus' : 'money back'} ${fmtExact(total)}` : fmtExact(total))
  }
  if (rows.length > 1) words.push(`${rows.length} rows`)
  return words.join(', ')
}

// ✓ all paid, ◑ some, · none.
export function markOf(entries) {
  const paid = entries.filter((e) => e.bill.paid).length
  return paid === entries.length ? '✓' : paid ? '◑' : '·'
}
