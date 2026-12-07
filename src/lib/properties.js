// Properties: what the property card makes of the figures on a property's sheet,
// a new property with its rent bill, and a property that was sold. Pure: the
// writes are made in DataContext (addProperty, markPropertySold).
import { MONTHS_FULL, addMonths, cmpMonth, ordinalDay } from './dates'
import { fmt, fmtExact, sumCents, parseAmount, amountProblem } from './money'
import { reservedCategory } from './status'
import { newTemplateDoc, propertyFigure } from './writeGuards'
import { planMonthWrites } from './materialize'

// A figure on the sheet: a number when one is stored (a figure stored as text,
// "1200", is the same figure), null when none is.
const figure = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

/**
 * The management fee a month and how the line names it. Once a percentage of
 * the rent is set (managementFeePct) it is the fee: rent times the percentage,
 * to the cent, named with the percentage ("management (10%)"). Until then the
 * dollar fee entered before it (managementFee), as it always was.
 */
function feeOf(p, rent) {
  const pct = figure(p.managementFeePct)
  if (pct == null) return [figure(p.managementFee), 'management']
  return [Math.round(Math.round(rent * 100) * pct / 100) / 100, `management (${pct}%)`]
}

/**
 * What the sheet's rent, management fee and maintenance reserve come to, as one
 * line: "Planned: $1,800 rent − $180 management (10%) − $150 reserve = $1,470 a
 * month before the mortgage." Needs a rent above 0; only a fee or reserve above
 * 0 is taken off (the sheet refuses a negative one, so one stored before is left
 * out, never added). Null with no rent or a rent of 0.
 */
export function plannedLine(p) {
  const rent = figure(p.rentAmount)
  if (!(rent > 0)) return null
  const less = [feeOf(p, rent), [figure(p.maintenanceReserve), 'reserve']]
    .filter(([v]) => v > 0)
  if (!less.length) return `Planned: ${fmtExact(rent)} rent a month before the mortgage.`
  const net = sumCents([rent, ...less.map(([v]) => -v)])
  const sum = less.map(([v, what]) => ` − ${fmtExact(v)} ${what}`).join('')
  return `Planned: ${fmtExact(rent)} rent${sum} = ${net < 0 ? '−' : ''}${fmtExact(net)} a month before the mortgage.`
}

/** What came in, from the card's trailing-twelve-month figures (calc.propertyStats). */
export const cameInLine = (stats) => `Came in: ${fmt(stats.income / (stats.months || 12))} a month (last ${stats.months || 12}).`

/**
 * What the property's value has done since it was bought: the estimated value
 * less the purchase price, and that as a share of the price. Needs a purchase
 * price above 0 and an estimated value. Null otherwise.
 */
export function sinceBought(p) {
  const price = figure(p.purchasePrice)
  const value = figure(p.estValue)
  if (!(price > 0) || value == null) return null
  const gain = value - price
  return { gain, pct: Math.round((gain / price) * 100) }
}

/** The tile's figure and label: "+$45,000", "Since bought (+19%)". */
export function sinceBoughtTile(s) {
  const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '')
  return { value: `${sign(Math.round(s.gain))}${fmt(s.gain)}`, label: `Since bought (${sign(s.pct)}${Math.abs(s.pct)}%)` }
}

// ------------------------------------------------------------------- sold

/** The month a property was sold, when its record holds a readable one; else null. */
export function soldAtOf(p) {
  const s = p?.soldAt
  if (!s || !Number.isInteger(s.year) || !Number.isInteger(s.month) || s.month < 1 || s.month > 12) return null
  return { year: s.year, month: s.month }
}

/** Sold by `today`'s month: from its sale month on, a property sits in the Sold list. */
export function isSold(p, today) {
  const s = soldAtOf(p)
  return !!s && cmpMonth(s.year, s.month, today.y, today.m) <= 0
}

export const monthName = (s) => `${MONTHS_FULL[s.month - 1]} ${s.year}`

/** The twelve months before the sale month, as {y, m} (calc.propertyStats takes it as "today"). */
export const soldStatsFrom = (s) => ({ y: s.year, m: s.month, day: 1 })

// The sheet's fee percentage and reserve are costs: a minus sign there is refused.
const COSTS = ['managementFeePct', 'maintenanceReserve']
/** The sheet's cost fields holding a negative figure (`form` holds the text typed). */
export const negativeCosts = (form) => COSTS.filter((k) => propertyFigure(k, form[k]).value < 0)

/**
 * The line under the sheet's fee percentage while a dollar fee entered before it
 * is stored: "Earlier entered as $150 a month.", and once a percentage is set
 * (typed or stored, `pctSet`) also that it is no longer used. Text stored there
 * that is no figure is shown as it is. Null when none is stored.
 */
export function earlierFeeLine(stored, pctSet) {
  if (stored == null || stored === '') return null
  const v = figure(stored)
  const was = v == null ? `Earlier entered as “${stored}”.` : `Earlier entered as ${v < 0 ? '−' : ''}${fmtExact(v)} a month.`
  return pctSet ? `${was} No longer used: the percentage is.` : was
}

/** The live bills still filed under a property's name. */
export const liveBillsOf = (p, templates) => templates.filter((t) => t.active && t.category === p.name)

/**
 * The months a sale may be dated: this month and the 59 before it, newest
 * first. A sale is recorded once it has happened.
 */
export function saleMonths(today) {
  const out = []
  for (let k = 0; k < 60; k++) {
    const { y, m } = addMonths(today.y, today.m, -k)
    out.push({ year: y, month: m })
  }
  return out
}

// --------------------------------------------------------------- adding one

// Ids are kept to this many characters, like a bill's key.
const ID_MAX = 56
const trimTo = (s, n) => s.slice(0, n).replace(/-+$/, '')

/** A document id from a name, like a bill's key: lower case, dashes, never one at either end. */
export const slugOf = (name) =>
  trimTo(String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, ''), ID_MAX) || 'property'

/** A rent bill's key: the property's slug, cut so "-rent" always ends it. */
export const rentKeyOf = (name) => `${trimTo(slugOf(name), ID_MAX - 5)}-rent`

/** The bill key a row's id is made from: "power_2026-12", "power_2026-12_2" and "power_2026-12_x9" are power's. */
export const keyOfRowId = (id) => /^(.+)_\d{4}-\d{2}(?:_.*)?$/.exec(String(id))?.[1] ?? null

/** `base`, or base-2, base-3, ... the first one `taken` does not hold. */
export function uniqueId(base, taken) {
  if (!taken.has(base)) return base
  let n = 2
  while (taken.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

/**
 * What adding a property writes, or why it cannot be added.
 *   form: { name, isRental, rent (text), dueDay (text) }
 *   ctx:  { properties, templates, stored, today }
 * Returns { problems } (name: blank | reserved | taken; rent: unreadable |
 * negative | zero; dueDay: range) or { property: { id, data }, bill, row }:
 * the property as { name, isRental }; for a rental with a rent, its rent bill
 * (the shape addTemplate writes for a bill made on the New sheet) and that
 * bill's row for this month, exactly as opening the month would write it.
 */
export function planNewProperty(form, { properties, templates, stored, today }) {
  const problems = {}
  const name = String(form.name ?? '').trim().replace(/\s+/g, ' ')
  if (!name) problems.name = 'blank'
  else if (reservedCategory(name)) problems.name = 'reserved'
  else if (properties.some((p) => String(p.name ?? '').toLowerCase() === name.toLowerCase())) problems.name = 'taken'

  const isRental = !!form.isRental
  const rentText = isRental ? String(form.rent ?? '').trim() : ''
  const rent = rentText ? parseAmount(rentText) : null
  if (rentText) {
    const bad = amountProblem(rentText)
    if (bad) problems.rent = bad
    else if (!(rent > 0)) problems.rent = 'zero'
  }
  const dayText = isRental && rentText ? String(form.dueDay ?? '').trim() : ''
  const day = dayText ? Number(dayText) : null
  if (dayText && !(Number.isInteger(day) && day >= 1 && day <= 31)) problems.dueDay = 'range'
  if (Object.keys(problems).length) return { problems }

  const id = uniqueId(slugOf(name), new Set(properties.map((p) => p.id)))
  const out = { property: { id, data: { name, isRental } }, bill: null, row: null }
  if (!rentText) return out

  // The rent bill, as the New sheet makes an income bill (addTemplate). Its key
  // is one no bill, no row's bill and no stored row's id uses, so neither the
  // bill nor its row can be written over a document that is there: a row whose
  // id names a key (even one stored under another bill) holds that key.
  const usedKeys = new Set([...templates.map((t) => t.key), ...stored.map((r) => r.templateKey), ...stored.map((r) => keyOfRowId(r.id))])
  const key = uniqueId(rentKeyOf(name), usedKeys)
  const data = newTemplateDoc(key, {
    name: `${name} Rent`, category: name, type: 'Income', amount: rent,
    dueDay: day, dueLabel: day ? ordinalDay(day) : '', dueDay2: null,
    autopay: false, active: true, frequency: 'monthly', anchorDate: null, nextDue: null,
    episodic: false, currentOverride: null,
  }, templates)
  out.bill = { key, data }
  // This month's row, exactly as opening the month writes it for this bill. It
  // is an income bill, so opening asks for no savings contribution.
  const [create] = planMonthWrites(today.y, today.m, {
    templates: [data], stored: [], byId: new Map(), today, effectiveAmount: (t) => t.amount,
  }).creates
  out.row = create || null
  return out
}

export const NEW_PROPERTY_PROBLEM = {
  name: { blank: 'Give the property a name.', reserved: 'That name is one of the app\'s own categories. Pick another.', taken: 'A property of that name is already listed.' },
  rent: { unreadable: 'Not understood. Check the figure.', cents: 'Cents go to two places. Check the figure.', negative: 'Type it without a minus sign.', zero: 'Leave it blank if there is no rent yet.' },
  dueDay: { range: 'A day from 1 to 31, or blank.' },
  connection: { unconfirmed: 'Adding a property needs a connection: this phone\'s copy of your properties and bills is not confirmed by the server yet. Nothing was added; try again with signal.' },
}

/** Whether the record holds a rent figure, 0 included (the card's "Came in" line shows for a rental with one). */
export const hasRentFigure = (p) => figure(p.rentAmount) != null

// What the sheet says before adding when bills are already filed under the
// name typed: they will count under the new property (its card, the portfolio
// figures). Nothing is stored for it. Null when none are.
export function billsFiledUnder(name, templates) {
  const n = String(name ?? '').trim().replace(/\s+/g, ' ')
  if (!n) return null
  const count = templates.filter((t) => t.category === n).length
  if (!count) return null
  return count === 1
    ? `1 bill is already filed under ${n}. Its figures will count under this property.`
    : `${count} bills are already filed under ${n}. Their figures will count under this property.`
}

// A document as it reads now (with its id) holds exactly `data`.
const asMade = (cur, data) => {
  const { id, ...rest } = cur
  const keys = Object.keys(rest)
  return keys.length === Object.keys(data).length && keys.every((k) => JSON.stringify(rest[k]) === JSON.stringify(data[k]))
}

/**
 * Whether the Undo of an add (planNewProperty's `plan`) may run, judged from
 * the documents as they read when it is tapped. It removes only what the add
 * made, and only while each is still as made: not once the property was saved,
 * the bill edited, the row ticked, typed or noted, or another row of the bill
 * made (another month opened). A document already gone is no obstacle.
 * Returns null when it may, else the reason in words.
 */
export function undoOfAddBlocked(plan, { properties, templates, stored }) {
  const { property, bill, row } = plan
  const p = properties.find((x) => x.id === property.id)
  if (p && !asMade(p, property.data)) return 'The property was changed since.'
  if (!bill) return null
  const t = templates.find((x) => x.id === bill.key)
  if (t && !asMade(t, bill.data)) return 'Its rent bill was changed since.'
  const rows = stored.filter((r) => r.templateKey === bill.key || r.id === row?.id)
  if (rows.some((r) => r.id !== row?.id)) return 'Its rent bill has another month\'s row now.'
  if (rows.some((r) => !asMade(r, row.data))) return 'Its rent for this month was ticked or changed since.'
  return null
}
