// The Month screen's Checking card (components/CheckingMonth): what the checking
// accounts hold from the 1st of a month to its end if nothing but the bills and
// the income on record moved. Display only; nothing here is stored.
//
// The line is the Month screen's own arithmetic (lib/afterBills, 'spendable')
// laid out day by day, with three things read differently, each said on the card:
//   - A card payment is split. The part that holds last month's bills marked as
//     paid with that card is a step on the line. The rest went on everyday
//     things (groceries, fuel), so it is not a bill: it is drawn under the line,
//     inside the zone the envelopes allow.
//   - A debt payment due on the 1st goes out a few days early, so the balances
//     recorded on the 1st no longer hold it. This month's are not steps; next
//     month's are, EARLY_DAYS before the month ends.
//   - In the month in progress a live, regular bill or income with no figure yet is drawn
//     at its usual (lib/billHistory), and named as a guess.
// With those put back, the line ends on After bills to the cent (reconcile).
import { afterBills, rowKind } from './afterBills'
import { isCard } from './paidWith'
import { towardSavings } from './savings'
import { isDebtPayment } from './debt'
import { billHistory } from './billHistory'
import { addMonths, cmpMonth } from './dates'
import { isEpisodic } from './projections'
import { sumCents } from './money'

/** A debt payment due on the 1st is drawn this many days before the month ends. */
export const EARLY_DAYS = 2

const amt = (i) => Number(i.amount) || 0
const isTransfer = (i) => i.type !== 'Balance' && (i.type === 'Transfer' || i.category === 'Transfer')
const daysIn = (y, m) => new Date(y, m, 0).getDate()
const order = (a, b) => a.day - b.day || Number(a.future) - Number(b.future) || b.delta - a.delta
const neg = (xs) => xs.map((x) => -x)

/**
 * One month of the line. `instances` are the rows as the screens read them
 * (DataContext: read days, cards and schedule applied), `today` is { y, m, day }.
 *
 * { ok: false, why }   'not-begun' or 'no-balance' (no checking balance on record)
 * { ok: true, ... }
 *   y, m, days   the month and how many days it has
 *   rel          -1 finished, 0 in progress
 *   today        the day the line is solid up to (the last day of a finished month)
 *   start        the checking balances on the 1st; `accounts` of them, `carried` not yet recorded
 *   events       each step, in order: { id, day, delta, name, kind, future, paid, due,
 *                guess?, held?, everyday?, nextMonth? }
 *                  kind      'income' | 'bill' | 'savings' | 'card'
 *                  future    still to come (drawn after today)
 *                  due       the day on the row, or null
 *                  guess     true when the figure is the bill's usual, not a figure on record
 *                  held      a card payment's share that is bills marked as paid with it
 *                  everyday  the rest of a card payment
 *                  nextMonth a debt payment due on the 1st of next month
 *   early        { own, count, moved, movedCount, day, standIn }: this month's debt payments due
 *                on the 1st left out, next month's drawn on `day` (blank: those with no figure yet, not drawn); standIn when next month has no
 *                rows yet and this month's figures are used
 *   toSavings    what goes into savings this month
 *   cardTotal    this month's card payments; cardEveryday the part that is everyday spending
 *   onCards      bills marked as paid with a card this month (in next month's card payment)
 *   noFigure     rows of the month in progress with no figure and no usual to draw them at: not in the line
 *   notes        what was guessed: [{ name, what: 'amount'|'no-date'|'past-due', figure?, of?, due? }]
 *   landed       what checking held on the 1st of the next month, when every balance there is recorded
 *   afterBills   the Month screen's figure for this month, for reconcile
 */
// The rows the early rule is about: a debt payment due on the 1st. A card being paid down is not one of them:
// its payment is a card payment, split and drawn in its own month like any other card's.
const isEarly = (i, t) => i.type === 'Expense' && !i.isCredit && !isTransfer(i) && i.dueDay === 1 && isDebtPayment(t) && !isCard(t)

export function checkingMonth({ instances, templates, today, y, m }) {
  const rel = cmpMonth(y, m, today.y, today.m)
  const byKey = new Map((templates || []).map((t) => [t.key, t]))
  const kindOf = rowKind(byKey)
  const list = (instances || []).filter((i) => i.year === y && i.month === m)
  const ab = afterBills(list, { kindOf, rel })
  if (!ab.show) return { ok: false, why: ab.why, y, m }
  const days = daysIn(y, m)
  const now = rel < 0 ? days : Math.min(today.day, days)
  const prev = addMonths(y, m, -1), next = addMonths(y, m, 1)

  // What each card payment holds: last month's bills marked as paid with that card.
  const heldBy = new Map()
  for (const i of instances) {
    if (!i.onCard || i.year !== prev.y || i.month !== prev.m || i.type !== 'Expense' || !amt(i)) continue
    heldBy.set(i.onCard.key, (heldBy.get(i.onCard.key) || 0) + (i.isCredit ? -1 : 1) * Math.abs(amt(i)))
  }

  const events = [], notes = []
  let onCards = 0, noFigure = 0
  for (const i of list) {
    if (i.type === 'Balance') continue
    const t = byKey.get(i.templateKey)
    if (i.onCard && i.type === 'Expense') { if (amt(i) && !i.isCredit) onCards++; continue }
    let amount = amt(i), guess = false
    // A debt payment due on the 1st is not on this month's line at all (below), so it is never guessed.
    const early = isEarly(i, t)
    // Only a live bill with a rhythm is guessed: one that is switched off, or comes when the owner says
    // (a one-off, an episodic bill), has no figure to expect, so its empty row is no part of the line.
    if (rel === 0 && !amount && !i.paid && (i.type === 'Expense' || i.type === 'Income') && !i.isCredit && !isTransfer(i)
      && !early && t && t.active !== false && !isEpisodic(t)) {
      const usual = billHistory(i, instances)
      if (usual?.usual) { amount = Math.round(usual.usual * 100) / 100; guess = true; notes.push({ name: i.name, what: 'amount', figure: Math.abs(amount), of: usual.recent.length }) }
      else noFigure++
    }
    if (!amount) continue
    let delta, kind
    if (isTransfer(i)) { delta = -towardSavings(amount); kind = 'savings' }
    else if (i.type === 'Income') { delta = Math.abs(amount); kind = 'income' }
    else if (i.type === 'Expense') { delta = i.isCredit ? Math.abs(amount) : -Math.abs(amount); kind = isCard(t) ? 'card' : 'bill' }
    else continue
    const due = i.dueDay ? Math.min(i.dueDay, days) : null
    let day = due, future = false
    if (rel === 0) {
      if (i.paid) { if (day == null || day > now) day = now }   // already through: no later than today
      else {
        future = true
        if (day == null) { day = days; notes.push({ name: i.name, what: 'no-date' }) }
        else if (day < now) { day = Math.min(now + 1, days); notes.push({ name: i.name, what: 'past-due', due }) }   // due today is still today's
      }
    } else if (day == null) day = days
    const ev = { id: i.id, day, delta, name: i.name, kind, future, paid: !!i.paid, due }
    if (guess) ev.guess = true
    if (kind === 'card' && delta < 0) ev.cardKey = i.templateKey
    if (kind === 'bill' && delta < 0 && early) ev.early = true
    events.push(ev)
  }
  // Each card's bills are held once: its payments take them in the order they go out, and what a payment
  // holds beyond them is everyday spending.
  for (const ev of events.filter((e) => e.cardKey != null).sort(order)) {
    const left = Math.max(0, heldBy.get(ev.cardKey) || 0)
    ev.held = Math.min(-ev.delta, left)
    ev.everyday = sumCents([-ev.delta, -ev.held])
    heldBy.set(ev.cardKey, sumCents([left, -ev.held]))
    delete ev.cardKey
  }

  // Debt payments due on the 1st: this month's out, next month's in.
  const own = events.filter((e) => e.early)
  const nextEarly = instances.filter((i) => i.year === next.y && i.month === next.m && !i.onCard && isEarly(i, byKey.get(i.templateKey)))
  const nextRows = nextEarly.filter((i) => amt(i))
  // This month's figures stand in only while next month has no rows at all. Once it has them, a debt with no
  // row there is over, and one with no figure there is not drawn.
  const standIn = own.length > 0 && !instances.some((i) => i.year === next.y && i.month === next.m)
  const earlyDay = Math.max(1, days - EARLY_DAYS)
  const moved = (standIn ? own.map((e) => ({ id: e.id, name: e.name, size: -e.delta, paid: false }))
    : nextRows.map((i) => ({ id: i.id, name: i.name, size: Math.abs(amt(i)), paid: !!i.paid })))
    .map((x) => {
      const through = rel < 0 || (x.paid && !standIn)
      const future = !through
      const day = through ? Math.min(earlyDay, now) : earlyDay > now ? earlyDay : Math.min(now + 1, days)
      return { id: `next:${x.id}`, day, delta: -x.size, name: x.name, kind: 'bill', future, paid: through, ticked: x.paid, due: 1, nextMonth: true }
    })
  const kept = [...events.filter((e) => !e.early), ...moved].sort(order)

  const nextBalances = instances.filter((i) => i.year === next.y && i.month === next.m && i.type === 'Balance' && kindOf(i) !== 'savings')
  const landed = nextBalances.length && nextBalances.every((i) => !i.estimated) ? sumCents(nextBalances.map(amt)) : null

  return {
    ok: true, y, m, days, rel, today: now,
    start: ab.start, accounts: list.filter((i) => i.type === 'Balance' && kindOf(i) !== 'savings').length, carried: ab.carried,
    events: kept,
    early: { own: sumCents(own.map((e) => -e.delta)), count: own.length, moved: sumCents(moved.map((e) => -e.delta)), movedCount: moved.length, day: earlyDay, standIn, blank: nextEarly.length - nextRows.length },
    toSavings: sumCents(kept.filter((e) => e.kind === 'savings' && e.delta < 0).map((e) => -e.delta)),
    cardTotal: sumCents(kept.filter((e) => e.kind === 'card' && e.delta < 0).map((e) => -e.delta)),
    cardEveryday: sumCents(kept.map((e) => e.everyday || 0)),
    onCards, noFigure, notes, landed, afterBills: ab.value,
  }
}

/**
 * The line through the month, as points to draw and one group per step.
 *   points  [{ u, top, card }]: u runs 0 (the 1st, start of day) to `days`; `top` is the bills line,
 *           `card` the everyday spending the card payments so far carry (drawn `card` under `top`)
 *   groups  [{ u, day, future, events, after, afterCard }]: the steps that share a day
 *   split   where "today" falls on u (the right edge of a finished month)
 *   end     where the bills line ends
 */
export function lineOf(d) {
  const split = d.rel === 0 ? Math.min(d.today, d.days - 0.5) : d.days
  const uOf = (day, future) => (d.rel !== 0 ? day - 0.5
    : future ? Math.min(d.days - 0.1, Math.max(day - 0.5, split + 0.25)) : Math.min(day - 0.5, split - 0.25))
  const points = [{ u: 0, top: d.start, card: 0 }]
  const groups = []
  let v = d.start, card = 0
  const seen = new Set()
  for (const e of d.events) {
    const key = `${e.day}:${e.future}`
    if (seen.has(key)) continue
    seen.add(key)
    const es = d.events.filter((x) => x.day === e.day && x.future === e.future)
    const u = uOf(e.day, e.future)
    points.push({ u, top: v, card })
    for (const x of es) {
      v = sumCents([v, x.everyday != null ? -x.held : x.delta])
      if (x.everyday) card = sumCents([card, x.everyday])
    }
    points.push({ u, top: v, card })
    groups.push({ u, day: e.day, future: e.future, events: es, after: v, afterCard: sumCents([v, -card]) })
  }
  points.push({ u: d.days, top: v, card })
  return { points, groups, split, end: v }
}

/**
 * The line's end, read back as the Month screen's After bills: card payments
 * whole again, the early debt payments back in their own month, guesses out.
 * Equal to d.afterBills to the cent, always (tested); the card rests on it.
 */
export function reconcile(d) {
  const guessed = d.events.filter((e) => e.guess).map((e) => e.delta)
  return sumCents([lineOf(d).end, -d.cardEveryday, -d.early.own, d.early.moved, ...neg(guessed)])
}

/**
 * The green zone: the envelopes in dollars. `figures` is the Plan tab's typical
 * month (lib/projections planFigures), `envelopes` the Plan's list. What a
 * typical month leaves after bills and the savings contribution, with the
 * cards' everyday spending not counted as a bill (it is what the envelopes are
 * for), times the envelopes' share.
 * { ok: false } with no typical month; else { ok, zone, left, pct, cardEveryday }.
 */
export function zoneOf(figures, envelopes) {
  if (!figures) return { ok: false }
  const pct = (envelopes || []).reduce((s, e) => s + (Number(e.pct) || 0), 0)
  const held = Math.max(0, (figures.onCards?.value || 0) - (figures.onCards?.unpaid?.value || 0))
  const cardEveryday = Math.max(0, (figures.cardPayments || 0) - held)
  const left = Math.max(0, figures.remainder - (figures.committed || 0)) + cardEveryday
  return { ok: true, zone: Math.round(left * pct) / 100, left: Math.round(left * 100) / 100, pct, cardEveryday: Math.round(cardEveryday * 100) / 100 }
}

/**
 * What the card says about the month. `zone` is zoneOf's dollars, or null.
 *   verdict  'ok' | 'watch' | 'act' | null (nothing to judge yet)
 *   state    'in-zone' | 'below' | 'above' | 'on-pace' | 'ahead' | 'landed' | 'open'
 *   plus the figures the sentence needs
 */
export function readingOf(d, zone) {
  const { end, split } = lineOf(d)
  if (d.landed != null) {
    const spent = sumCents([end, -d.landed])
    if (zone == null) return { verdict: null, state: 'landed', landed: d.landed, spent }
    const floor = sumCents([end, -zone])
    if (d.landed > end + 0.5) return { verdict: 'act', state: 'above', landed: d.landed, by: sumCents([d.landed, -end]) }
    if (d.landed < floor - 0.5) return { verdict: 'act', state: 'below', landed: d.landed, by: sumCents([floor, -d.landed]), spent, zone }
    return { verdict: 'ok', state: 'in-zone', landed: d.landed, spent, zone }
  }
  const soFar = sumCents(d.events.filter((e) => !e.future).map((e) => e.everyday || 0))
  if (zone == null || d.rel !== 0 || !(soFar > 0)) return { verdict: null, state: 'open' }
  const allowed = Math.round(zone * split / d.days * 100) / 100
  return { verdict: soFar <= allowed ? 'ok' : 'watch', state: soFar <= allowed ? 'on-pace' : 'ahead', soFar, allowed, day: d.today }
}

/** The green zone's lower edge under a point of the line: it opens evenly, from nothing at the start of the 1st to its full depth at month end. */
export const zoneFloor = (p, depth, days) => p.top - depth * p.u / days
