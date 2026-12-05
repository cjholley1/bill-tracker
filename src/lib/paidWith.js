import { addMonths, MONTHS } from './dates'

// "Paid with": a bill that goes on one of the household's cards.
//
// A subscription charged to a card is paid twice in a ledger that also lists the
// card payment: once when it is ticked, and again inside the card payment the
// next month. The card payment is the figure that counts as money leaving the
// bank, because everything else bought on the card exists here only inside it.
// So a bill marked as paid with a card is still a bill (it comes due, can be
// ticked, shows its cost) but no total that means "money leaving the bank" or
// "what I still have to pay" counts it.
//
// What is stored, and where: one field on the BILL (the template), never on its
// month rows:
//   paidWith = { card: '<the card bill's key>' }                  on the card always
//   paidWith = { card: '<key>', since: { year, month } }          on the card from that month
// A bill paid from the bank has no field at all, which is every bill until one
// is marked. Unmarking removes the field again, so the document is as it was.
//
// How the screens learn it: the data layer reads every row through withCards()
// below, which adds `onCard: { key, name }` to the rows that go on a card. That
// field is never stored. Every figure decides from it.
//
// A mark only holds while it makes sense. If the card it points at is gone or no
// longer a card, or the bill itself is no longer a bill or is a card itself, the
// bill counts as paid from the bank again (every month of it) and its sheet says
// why (lapseText). A card made dormant does not rewrite the past. A card is paid
// in arrears: its payment in a month pays for what was charged the month before.
// So the bill stays on it through the month before the card's last payment (a
// row with an amount, not a refund), and counts as paid from the bank from the
// month of that last payment on (dormantText): the charge of that month is in no
// payment, so the bank carries it and nothing is lost. A later final payment the
// owner records moves both on by a month. Without the rows to look at (the
// forecast, the bills list) a dormant card's mark reads as lapsed: from here on
// it is the bank.

export const CARD_CATEGORY = 'Credit Card'

/** A card: a bill filed under Credit Card. */
export const isCard = (t) => !!t && t.type === 'Expense' && t.category === CARD_CATEGORY

/** A bill that may be put on a card: an expense that is not a card itself. */
export const canGoOnCard = (t) => !!t && t.type === 'Expense' && t.category !== CARD_CATEGORY

/** The cards a bill can be put on: live cards other than itself, in list order. */
export function cardChoices(templates, bill = null) {
  return (templates || []).filter((t) => isCard(t) && t.active !== false && t.key !== bill?.key)
}

// A month as one number, or null when `s` is not a real year and month.
const ymOf = (s) => (s && Number.isInteger(s.year) && Number.isInteger(s.month) && s.month >= 1 && s.month <= 12
  ? s.year * 12 + s.month : null)

/** Whether a stored "since" can be read: absent (always) or a real year and month. */
export const sinceReadable = (s) => s == null || ymOf(s) != null
const ymParts = (k) => { const year = Math.floor((k - 1) / 12); return { year, month: k - year * 12 } }

/**
 * The month of each of these cards' last payment, as a Map of key -> { year,
 * month }. Only a payment counts: a refund (a credit) is not one, and neither is
 * a row with no amount (a placeholder). A card missing from the map has no
 * payment at all.
 */
export function lastCardMonths(rows, cardKeys) {
  const want = new Set(cardKeys)
  const last = new Map()
  if (!want.size) return last
  for (const i of rows || []) {
    if (!want.has(i.templateKey) || i.isCredit || !i.amount) continue
    const k = i.year * 12 + i.month
    if (!(last.get(i.templateKey) >= k)) last.set(i.templateKey, k)
  }
  return new Map([...last].map(([key, k]) => [key, ymParts(k)]))
}

// The dormant cards the marks among these templates point at.
const dormantCardsOf = (templates, byKey) => [...new Set(templates
  .filter((t) => t.paidWith?.card && byKey.get(t.paidWith.card)?.active === false)
  .map((t) => t.paidWith.card))]

/**
 * What a bill's mark means today.
 *   { state: 'bank' }                                        no mark
 *   { state: 'card', card, since, until }                    counts on the card from since (null =
 *                                                            always) through until (null = for as
 *                                                            long as the card is live)
 *   { state: 'lapsed', why, cardKey, cardName }              marked, but counts as bank; why is
 *       'gone'        no bill has that key any more
 *       'dormant'     the card is dormant, and no month the mark covers comes before
 *                     the card's last payment (or no rows were given to look at)
 *       'not-a-card'  the card is no longer an expense in Credit Card (`detail`
 *                     'not-an-expense' when it is still in Credit Card)
 *       'unreadable'  the "since" stored is not a real year and month, so which
 *                     months it covers cannot be told
 *       'is-a-card'   this bill is in Credit Card itself (or points at itself)
 *       'not-a-bill'  this bill is no longer an expense
 * `byKey` is a Map of key -> template. `lastMonths` (lastCardMonths) is what a
 * dormant card is read against: on it through the month before its last
 * payment, so `until` is that month.
 */
export function paidWithOf(bill, byKey, lastMonths = null) {
  const pw = bill?.paidWith
  if (!pw || typeof pw !== 'object' || !pw.card) return { state: 'bank' }
  const card = byKey.get(pw.card) || null
  const lapsed = (why) => ({ state: 'lapsed', why, cardKey: pw.card, cardName: card?.name || null })
  if (bill.type !== 'Expense') return lapsed('not-a-bill')
  if (bill.category === CARD_CATEGORY || pw.card === bill.key) return lapsed('is-a-card')
  if (!card) return lapsed('gone')
  if (!isCard(card)) {
    return { ...lapsed('not-a-card'), detail: card.category === CARD_CATEGORY ? 'not-an-expense' : 'not-in-credit-card' }
  }
  if (!sinceReadable(pw.since)) return lapsed('unreadable')
  const since = pw.since == null ? null : { year: pw.since.year, month: pw.since.month }
  if (card.active === false) {
    const last = lastMonths?.get(card.key)
    const until = last ? ymOf(last) - 1 : null
    if (until == null || (since && ymOf(since) > until)) return lapsed('dormant')
    return { state: 'card', card, since, until: ymParts(until) }
  }
  return { state: 'card', card, since, until: null }
}

/** Whether a row of month y/m falls on the card under a resolved 'card' state. */
export function onCardIn(state, y, m) {
  if (state?.state !== 'card') return false
  const k = y * 12 + m
  const from = ymOf(state.since), to = ymOf(state.until)
  return (from == null || k >= from) && (to == null || k <= to)
}

/**
 * What every marked bill's mark means, as a Map of key -> paidWithOf state, with
 * dormant cards read against `ledger` (their last month with a row). The one
 * place the screens resolve marks, so the money and the words use one test:
 * a bill is on its card in month y/m exactly when onCardIn(state, y, m).
 */
export function marksOf(templates, ledger) {
  const byKey = new Map((templates || []).map((t) => [t.key, t]))
  const dormant = dormantCardsOf(templates || [], byKey)
  const lastMonths = dormant.length ? lastCardMonths(ledger, dormant) : null
  const out = new Map()
  for (const t of templates || []) {
    if (t.paidWith) out.set(t.key, paidWithOf(t, byKey, lastMonths))
  }
  return out
}

/** The card a bill is on in month y/m, or null (see marksOf). */
export function cardIn(marks, key, y, m) {
  const s = marks.get(key)
  return onCardIn(s, y, m) ? s.card : null
}

/**
 * Whether a card has a payment (a row with an amount that is not a credit) in
 * any of these months. A bill on a card with none is in no card payment there.
 */
export function cardPaidIn(rows, cardKey, months) {
  const want = new Set(months.map(({ y, m }) => y * 12 + m))
  return (rows || []).some((i) => i.templateKey === cardKey && !i.isCredit && i.amount && want.has(i.year * 12 + i.month))
}

/**
 * The rows as the screens read them: every expense row of a bill on a card, from
 * the month its mark starts, gets `onCard: { key, name }` (the card). Charges,
 * extra charges and credits alike: a refund of something bought on a card goes
 * back on the card. Nothing is written. With no bill marked, the very same array
 * comes back, so nothing about the screens changes.
 * `ledger` is where a dormant card's last month is looked up: the rows given,
 * unless they are only part of the ledger (the Month screen's next-month rows).
 */
export function withCards(rows, templates, ledger = rows) {
  if (!rows || !templates) return rows
  const states = new Map([...marksOf(templates, ledger)].filter(([, s]) => s.state === 'card'))
  if (!states.size && !rows.some((i) => i.onCard)) return rows
  return rows.map((i) => {
    const s = states.get(i.templateKey)
    const want = !!s && i.type === 'Expense' && onCardIn(s, i.year, i.month)
    if (want) {
      if (i.onCard?.key === s.card.key && i.onCard.name === s.card.name) return i
      return { ...i, onCard: { key: s.card.key, name: s.card.name } }
    }
    if (!i.onCard) return i
    const { onCard, ...rest } = i
    return rest
  })
}

/**
 * Whether a row on a card has a card payment to be counted in: the card has a
 * payment (a row with an amount, not a refund) in the row's month or the next,
 * or the next month is not opened yet and the card is live with a usual amount,
 * so its payment is still to come. `rows` is the whole ledger, `card` the card's
 * bill. Every sentence about where a card bill's money is counted uses this one
 * test: the row's sheet, the Month line and After bills.
 */
export function cardHoldsRow(inst, rows, card) {
  const next = addMonths(inst.year, inst.month, 1)
  if (cardPaidIn(rows, inst.onCard.key, [{ y: inst.year, m: inst.month }, next])) return true
  const nextOpen = (rows || []).some((i) => i.year === next.y && i.month === next.m)
  return !nextOpen && !!card && card.active !== false && !!card.amount
}

/**
 * The month's bills that go on cards, for the line that says where their money
 * went. A credit against one comes off. Rows with no amount are not counted.
 * With `holds` (a row -> boolean, cardHoldsRow), `loose` is the part whose card
 * has no payment to be counted in.
 */
export function cardBillsOf(rows, holds = () => true) {
  let count = 0, cents = 0, looseCount = 0, looseCents = 0
  for (const i of rows || []) {
    if (!i.onCard || i.type !== 'Expense' || !i.amount) continue
    const c = Math.round(Math.abs(i.amount) * 100)
    const loose = !holds(i)
    if (i.isCredit) { cents -= c; if (loose) looseCents -= c }
    else { cents += c; count++; if (loose) { looseCents += c; looseCount++ } }
  }
  return { count, amount: cents / 100, loose: { count: looseCount, amount: looseCents / 100 } }
}

// ------------------------------------------------------------------- the sheet

/**
 * The form's value as it is stored: null for the bank, else { card[, since] }. A
 * stored "since" that cannot be read is kept as it is, so saving the sheet never
 * quietly turns it into "always"; picking a month or "Since always" replaces it.
 */
export function paidWithValue(card, since) {
  if (!card) return null
  if (since == null) return { card }
  return ymOf(since) == null ? { card, since } : { card, since: { year: since.year, month: since.month } }
}

/** Whether two stored marks say the same thing (key order and absent vs null aside). */
export function samePaidWith(a, b) {
  const na = a && a.card ? a : null
  const nb = b && b.card ? b : null
  if (!na || !nb) return !na && !nb
  if (na.card !== nb.card) return false
  if (sinceReadable(na.since) && sinceReadable(nb.since)) return ymOf(na.since) === ymOf(nb.since)
  return JSON.stringify(na.since ?? null) === JSON.stringify(nb.since ?? null)
}

/**
 * The months the sheet offers for "on the card since": next month back to two
 * years ago, newest first. Not further ahead: the mark is about which months
 * already went on the card, and the one being switched now.
 */
export function sinceChoices(today, back = 24) {
  const out = []
  for (let k = 1; k >= -back; k--) {
    const { y, m } = addMonths(today.y, today.m, k)
    out.push({ year: y, month: m, label: `${MONTHS[m - 1]} ${y}` })
  }
  return out
}

/** Why a mark does not hold, in one sentence for the bill's sheet. */
export function lapseText(s) {
  const card = s.cardName || 'a card that is no longer in your bills'
  switch (s.why) {
    case 'gone': return 'It was marked as paid with a card that is no longer in your bills, so it counts as paid from the bank.'
    case 'dormant': return `It was marked as paid with ${card}, but that card is dormant and has no payment in your bills for a month the mark covers, so it counts as paid from the bank.`
    case 'not-a-card': return s.detail === 'not-an-expense'
      ? `It was marked as paid with ${card}, which is no longer an expense, so it counts as paid from the bank again.`
      : `It was marked as paid with ${card}, which is no longer in Credit Card, so it counts as paid from the bank again.`
    case 'unreadable': return `It was marked as paid with ${card}, but the month it is on the card since could not be read, so it counts as paid from the bank. Pick the month again (or Since always) to put it back on the card.`
    case 'is-a-card': return 'It was marked as paid with a card, but it is a card payment itself, so it counts as paid from the bank.'
    case 'not-a-bill': return 'It was marked as paid with a card, but it is no longer an expense, so it counts as paid from the bank.'
    default: return 'It counts as paid from the bank.'
  }
}

const monthName = (s) => `${MONTHS[s.month - 1]} ${s.year}`

/**
 * What the sheet says about a bill on a card that has since gone dormant (a
 * 'card' state with an `until`): which months stay on it, and that the rest is
 * the bank. Null for a live card.
 */
export function dormantText(s) {
  if (s?.state !== 'card' || !s.until) return null
  const last = ymParts(ymOf(s.until) + 1)
  return `${s.card.name} is dormant. Its last payment in your bills is in ${monthName(last)}, and it pays for the month before. `
    + `So through ${monthName(s.until)} this bill is counted once in its payments; from ${monthName(last)} on it counts as paid from the bank.`
}

/** What a card's own sheet says about the bills on it while it is dormant. */
export function dormantCardText(last) {
  if (!last) return 'While this card is dormant they count as paid from the bank: it has no payment in your bills.'
  const before = ymParts(ymOf(last) - 1)
  return `While this card is dormant, they count on it through ${monthName(before)}, the month its last payment (${monthName(last)}) pays for, and as paid from the bank from ${monthName(last)} on.`
}

/** The short tag the bills list shows for a mark that does not hold. */
export const LAPSE_TAG = {
  gone: 'CARD GONE', dormant: 'CARD DORMANT', 'not-a-card': 'NOT A CARD',
  'is-a-card': 'CARD ON CARD', 'not-a-bill': 'NOT A BILL', unreadable: 'MARK UNREADABLE',
}
