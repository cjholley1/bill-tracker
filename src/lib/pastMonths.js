// Past months: a bill's months from before the app had it, typed in from its
// sheet and saved as paid rows. Nothing here writes; DataContext addPastMonths
// writes what pastRowsToWrite returns, and its Undo deletes exactly those ids.
//
// Which months are listed: every month from the one chosen as the start up to
// last month that the bill's schedule names, read as if the bill were live (a
// dormant bill's past is filled in like any other):
//   - monthly: every month;
//   - quarterly, every 6 months, annual: the months its next due month names,
//     stepped by the interval backwards as well as forwards (the cycle the app
//     already counts as due, so every row lands on the schedule);
//   - every two weeks: each of its dates (from the anchor date) is a line;
//   - twice a month: both of its days are lines.
// Not offered: accounts (their figures are balances typed in Balances), and
// one-off or "When I say" bills, which have no schedule to list months from.
// A bill due every few months with no next due month, or every two weeks with
// no anchor date, is offered but lists nothing until that is set: the app never
// guesses a schedule.
//
// A month that already holds any row of the bill (one-offs included) is shown
// as it is and nothing is written to it.
import { occurrencesIn, isIntervalFreq, freqEvery, instanceId } from './frequency'
import { newRow } from './materialize'
import { addMonths, MONTHS, ordinalDay } from './dates'
import { parseAmount, amountProblem, amountText, fmtExact } from './money'
import { directionOf, storedTransfer } from './savings'
import { TX_LIMIT_MS } from './txLimit'
import { limitResetText } from './usageLimit'

// How the four Past months transactions (Save, its Undo, Remove, its Undo) can end with no result,
// in words shared by the sheet and the app's notice (DataContext txEnd gives the status):
//   'slow'     no answer within TX_LIMIT_MS and nothing had been sent, so nothing was changed
//   'limit'    the database's usage limit was reached and nothing had been sent; `at` is when
//   'unsure'   something was sent and no answer says whether it was applied; `why` says what
//              ended the wait: 'lost' (the connection), 'slow' (the time limit) or 'limit'
export const TX_LIMIT_S = TX_LIMIT_MS / 1000
export const SLOW_WORDS = `${TX_LIMIT_S} seconds passed with no answer from the server, so the app stopped waiting.`
export const LIMIT_WORDS = "the database's usage limit was reached"
/** "the connection was lost after Save was sent", and so on, for `why`. */
export function unsureCause(why, what) {
  if (why === 'slow') return `no answer came within ${TX_LIMIT_S} seconds after ${what} was sent`
  if (why === 'limit') return `${LIMIT_WORDS} while ${what} was being sent`
  return `the connection was lost after ${what} was sent`
}
/** The reset sentence after a not-sure answer that ended on the usage limit, with its leading space. */
export const unsureTail = ({ why, at }) => (why === 'limit' ? ` ${limitResetText(at)}` : '')

// How far back a start can be chosen: 36 months before this month, so three
// whole years end at last month. One Save is one transaction, and the busiest
// schedule (every two weeks) has at most 79 dates in that span, well inside
// Firestore's 500 writes to a transaction (79 reads, then 79 writes). It is
// also about as long as a list can be and still be checked line by line on a
// phone.
export const PAST_YEARS = 3
export const PAST_MONTHS_BACK = PAST_YEARS * 12

const idx = (y, m) => y * 12 + (m - 1)
const validMonth = (nd) => !!nd && Number.isInteger(nd.year) && Number.isInteger(nd.month) && nd.month >= 1 && nd.month <= 12

// Whether the sheet offers Past months for bill t: 'yes', 'no' (not offered:
// the entry is not shown), or why it lists nothing yet ('nextDue', 'anchor').
export function pastMonthsOffer(t) {
  if (!t || t.type === 'Balance') return 'no'
  const f = t.frequency || 'monthly'
  if (f === 'oneoff' || f === 'manual') return 'no'
  if (isIntervalFreq(f) && !validMonth(t.nextDue)) return 'nextDue'
  if (f === 'biweekly' && !t.anchorDate) return 'anchor'
  return 'yes'
}

// The first and last month a start can be: { first, last } as { y, m }.
export function pastSpan(today) {
  return { first: addMonths(today.y, today.m, -PAST_MONTHS_BACK), last: addMonths(today.y, today.m, -1) }
}

// The months a start can be chosen from, newest first.
export function startChoices(today) {
  const { first, last } = pastSpan(today)
  const out = []
  for (let i = idx(last.y, last.m); i >= idx(first.y, first.m); i--) out.push({ y: Math.floor(i / 12), m: (i % 12) + 1 })
  return out
}

// The bill's dates in month y/m as its schedule names them, read as if it were
// live; an interval bill's cycle runs backwards from its next due month too.
export function scheduleIn(t, y, m) {
  const live = { ...t, active: true }
  const f = t.frequency || 'monthly'
  if (isIntervalFreq(f)) {
    if (!validMonth(t.nextDue)) return []
    const every = freqEvery(f)
    const diff = idx(y, m) - idx(t.nextDue.year, t.nextDue.month)
    if (((diff % every) + every) % every !== 0) return []
    return occurrencesIn({ ...live, nextDue: { year: y, month: m } }, y, m)
  }
  return occurrencesIn(live, y, m)
}

const monthWord = (y, m) => `${MONTHS[m - 1][0]}${MONTHS[m - 1].slice(1).toLowerCase()} ${y}`
export const monthLabel = monthWord

/**
 * The lines from `start` ({ y, m }) to last month. `rows` are the rows as read
 * (every stored row). Each line is one of
 *   { kind: 'held', y, m, rows }   the month already holds rows of the bill
 *   { kind: 'new', id, y, m, seq, day, label }   a date that can be filled in
 * Newest last. A start before the allowed span is taken from the span's start.
 */
export function pastLines(t, start, today, rows) {
  if (!start || pastMonthsOffer(t) !== 'yes') return []
  const { first, last } = pastSpan(today)
  const from = Math.max(idx(start.y, start.m), idx(first.y, first.m))
  const mine = (rows || []).filter((r) => r.templateKey === t.key)
  const ids = new Set((rows || []).map((r) => r.id))
  const many = ['biweekly', 'semimonthly'].includes(t.frequency)
  const out = []
  for (let i = from; i <= idx(last.y, last.m); i++) {
    const y = Math.floor(i / 12), m = (i % 12) + 1
    const occ = scheduleIn(t, y, m)
    if (!occ.length) continue
    const held = mine.filter((r) => r.year === y && r.month === m)
    if (held.length) { out.push({ kind: 'held', y, m, rows: held }); continue }
    for (const o of occ) {
      const id = instanceId(t.key, y, m, o.seq)
      if (ids.has(id)) continue // never: an id names its month. Kept as a guard.
      out.push({ kind: 'new', id, y, m, seq: o.seq, day: o.day,
        label: many && o.day ? `${monthWord(y, m)} · ${ordinalDay(o.day).toLowerCase()}` : monthWord(y, m) })
    }
  }
  return out
}

/**
 * The months from `start` to last month (within the span pastLines lists) that hold a row of bill t
 * off its schedule (lib/offSchedule marks it, set aside or counted), in order, in words. Past months
 * never lists such a month, as the schedule does not name it.
 */
export function pastOffMonths(t, start, today, rows) {
  if (!start || pastMonthsOffer(t) !== 'yes') return []
  const { first, last } = pastSpan(today)
  const from = Math.max(idx(start.y, start.m), idx(first.y, first.m))
  const at = [...new Set((rows || []).filter((r) => r.templateKey === t.key && r.offSchedule)
    .map((r) => idx(r.year, r.month)).filter((i) => i >= from && i <= idx(last.y, last.m)))]
  return at.sort((a, b) => a - b).map((i) => monthWord(Math.floor(i / 12), (i % 12) + 1))
}

// The figure a line starts with: what a new row of the bill starts with
// (DataContext effectiveAmount), as a size. A bill with none starts its lines
// empty, never at 0: a $0 payment is never written unless typed and refused.
export const usualText = (figure) => (Number(figure) ? amountText(Number(figure)) : '')

// What is wrong with a kept line's text, or null: blank is not read as 0, and
// 0 is not a payment (a month with nothing paid is left out instead).
export function lineProblem(text) {
  if (String(text ?? '').trim() === '') return 'blank'
  const problem = amountProblem(text)
  if (problem) return problem
  return parseAmount(String(text)) === 0 ? 'zero' : null
}

// Which way a transfer's rows go ('to' savings or 'from' it), from the bill:
// its own figure, or else the figure its new rows start with (`usual`,
// DataContext effectiveAmount). Null when neither says: a transfer with no
// figure does not say which way it goes, and it is never guessed.
export const transferDirection = (t, usual) => directionOf(t.amount) || directionOf(usual)

// The stored figure for a size typed on a line: an expense is stored negative
// and income positive (storedAmount, through newRow); a transfer goes the
// bill's way (lib/savings).
const figureFor = (t, size, direction) => (t.type === 'Transfer' ? storedTransfer(direction, size) : size)

/**
 * The rows Save writes: one per kept 'new' line, exactly as opening its month
 * would make it (newRow, not estimated), paid, and marked as a person's own
 * figure (userOverride). `pick(line)` gives { keep, text } for a line;
 * `usual` is the figure its new rows start with (for a transfer's way).
 * Returns [{ id, data }] or null when a kept line's figure cannot be read, or
 * a transfer does not say which way it goes.
 */
export function pastRowsToWrite(t, lines, pick, usual = t.amount) {
  const direction = t.type === 'Transfer' ? transferDirection(t, usual) : null
  if (t.type === 'Transfer' && !direction) return null
  const out = []
  for (const line of lines) {
    if (line.kind !== 'new') continue
    const { keep, text } = pick(line)
    if (!keep) continue
    if (lineProblem(text)) return null
    const size = Math.abs(parseAmount(String(text)))
    const data = { ...newRow(t, line.y, line.m, { day: line.day }, line.seq, figureFor(t, size, direction), false), paid: true, userOverride: true }
    out.push({ id: line.id, data })
  }
  return out
}

// The rows of `planned` that may still be written against `rows` as read now:
// none whose id is taken, and none in a month that holds a row of the bill
// since the sheet listed it.
export function stillFree(planned, rows) {
  const ids = new Set((rows || []).map((r) => r.id))
  const heldMonths = new Set((rows || []).filter((r) => planned.some((p) => p.data.templateKey === r.templateKey))
    .map((r) => `${r.templateKey}:${r.year}-${r.month}`))
  return planned.filter((p) => !ids.has(p.id) && !heldMonths.has(`${p.data.templateKey}:${p.data.year}-${p.data.month}`))
}

// Whether a stored row is exactly the entry a Save asked for (`data`, as pastRowsToWrite made
// it): the same fields with the same values, its id aside. Such a row is the Save's own, or one
// another phone wrote just the same; either way the month holds what was asked.
export function asAsked(row, data) {
  if (!row || !data) return false
  const norm = (v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).filter((k) => k !== 'id' && v[k] !== undefined).sort().map((k) => [k, norm(v[k])]))
    : Array.isArray(v) ? v.map(norm) : v)
  return JSON.stringify(norm(row)) === JSON.stringify(norm(data))
}

// What a Remove on a Past months line came to (DataContext removePastEntry), said of month `label`;
// `now` is what the month's entry reads now when it was changed elsewhere (or null). `sent`: a try
// of this Remove staged its delete and the SDK ran it again (its commit turned down because another phone
// changed the row meanwhile, or its answer lost), so what is there now may be that try's doing or another
// phone's, and the words claim neither. Null for a Remove that took the entry (its Undo says so).
// 'busy': a Remove of the same entry made before (from an earlier opening of the sheet) is still
// waiting for its answer, which comes within the time limit; this one sent nothing.
export function removeText({ status, sent = false, now = null, why = 'lost', at = Date.now() }, label) {
  const reads = now ? ` and now reads ${now}` : ''
  if (status === 'gone') return sent
    ? `The entry for ${label} is no longer there. This phone cannot tell whether this Remove took it or another phone did, so there is no Undo for it.`
    : `Nothing removed: the entry for ${label} is no longer there.`
  if (status === 'changed') return sent
    ? `${label} holds an entry another phone changed or wrote${now ? `: ${now}` : ''}. It is left as it is.`
    : `Not removed: the entry for ${label} was changed on another phone${reads}, so it is left as it is.`
  if (status === 'offline') return 'Not removed: there is no connection to the server. An entry is removed only while the server can check that it is still just as you asked for it, so Remove is not kept to send later. Tap Remove again once you have signal.'
  if (status === 'unsure') return `Not sure it was removed: ${unsureCause(why, 'Remove')}, so this phone cannot tell whether the server took it. Once there is signal, ${label} shows what is there.${unsureTail({ why, at })}`
  if (status === 'slow') return `Not removed: ${SLOW_WORDS} Remove had not been sent yet, so nothing was changed. Tap Remove again.`
  if (status === 'limit') return `Not removed: ${LIMIT_WORDS}, so nothing was changed. ${limitResetText(at)} Tap Remove again after that.`
  if (status === 'busy') return `Not sent: a Remove of this entry made before is still waiting for the server's answer, for at most ${TX_LIMIT_S} seconds more. What it came to is said once it is in.`
  if (status === 'refused') return 'Not removed: the server refused it, so nothing was changed.'
  if (status === 'failed') return 'Not removed: it went wrong on this phone before it was sent, so nothing was changed.'
  return null
}

// An entry in words: its figure and whether it is marked. "$85, paid"
export const entryText = (r, isIncome = false) => `${'amount' in r ? fmtExact(r.amount) : 'no figure'}, ${r.paid ? (isIncome ? 'received' : 'paid') : 'not marked paid'}`

// What an Undo of such a Remove came to, when it did not put the entry back (DataContext). `row` is
// the entry removed. The words never send the person to an Undo: the bar does not stay up, so they
// say what can be done instead (save the month again from Past months).
export function removeUndoText({ status, why = 'lost', at: when = Date.now() }, name, label, row = null) {
  const at = row && 'amount' in row ? ` at ${fmtExact(row.amount)}` : ''
  const again = `To put it back, open Past months of the bill once you have signal, keep ${label}${at} and Save.`
  if (status === 'occupied') return `Not put back: ${label} of ${name} has an entry again, so the removed one is not written over it. It is left as it is.`
  if (status === 'offline') return `Not undone: there is no connection to the server, so the entry for ${label} of ${name} is still removed. Nothing was kept to send later. ${again}`
  if (status === 'unsure') return `Not sure the entry for ${label} of ${name} was put back: ${unsureCause(why, 'Undo')}. Once there is signal, Past months of the bill shows what is there; if ${label} is listed to fill in, it is not back. ${again}${unsureTail({ why, at: when })}`
  if (status === 'slow') return `Not undone: ${SLOW_WORDS} The Undo had not been sent yet, so the entry for ${label} of ${name} is still removed. ${again}`
  if (status === 'limit') return `Not undone: ${LIMIT_WORDS}, so the entry for ${label} of ${name} is still removed. ${limitResetText(when)} ${again}`
  if (status === 'refused') return `Not undone: the server refused it, so the entry for ${label} of ${name} is still removed.`
  if (status === 'failed') return `Not undone: it went wrong on this phone before it was sent, so the entry for ${label} of ${name} is still removed.`
  return null
}

// What the Undo of a Past months Save came to, when it did not simply take out every entry it
// wrote (DataContext addPastMonths). `written`: [{ id, data }] the Save wrote. `o`:
//   { status: 'done', removed, left, gone, sent }  removed: taken out; left: [{ ...row, now }] changed
//       since the Save wrote them, left as they are; gone: already not there. `sent`: an earlier try
//       of this Undo staged its deletes and the SDK ran it again, so a row gone may be its doing.
//   { status: 'offline' | 'unsure' | 'slow' | 'limit' | 'refused' | 'failed', why, at }
// Null when every entry was taken out. As with Remove, the words never send the person to an Undo.
export function undoSaveText(o, name, written, isIncome = false) {
  const n = written.length
  const entries = `the ${n === 1 ? 'past entry' : `${n} past entries`} of ${name}`
  const are = n === 1 ? 'is' : 'are'
  const where = 'Once you have signal, open Past months of the bill: until this app is closed, a month still holding the entry this Save wrote has Remove beside it.'
  if (o.status === 'offline') return `Not undone: there is no connection to the server, so ${entries} ${are} still in. Nothing was kept to send later. ${where}`
  if (o.status === 'unsure') return `Not sure ${entries} ${n === 1 ? 'was' : 'were'} taken out: ${unsureCause(o.why, 'Undo')}, so this phone cannot tell whether the server took it. ${where}${unsureTail({ why: o.why, at: o.at ?? Date.now() })}`
  if (o.status === 'slow') return `Not undone: ${SLOW_WORDS} The Undo had not been sent yet, so ${entries} ${are} still in. ${where}`
  if (o.status === 'limit') return `Not undone: ${LIMIT_WORDS}, so ${entries} ${are} still in. ${limitResetText(o.at ?? Date.now())} ${where}`
  if (o.status === 'refused') return `Not undone: the server refused it, so ${entries} ${are} still in.`
  if (o.status === 'failed') return `Not undone: it went wrong on this phone before it was sent, so ${entries} ${are} still in.`
  const { removed = [], left = [], gone = [], sent = false } = o
  if (!left.length && !gone.length) return null
  const label = (r) => monthWord(r.data.year, r.data.month)
  const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)
  const parts = [`Undo of the past entries of ${name}:`]
  if (removed.length) parts.push(`${list(removed.map(label))} taken out.`)
  else if (!sent) parts.push('nothing taken out.')
  if (left.length) parts.push(`Left as ${left.length === 1 ? 'it is' : 'they are'}, changed since this Save wrote ${left.length === 1 ? 'it' : 'them'}: ${list(left.map((r) => `${label(r)} (now ${entryText(r.now, isIncome)})`))}.`)
  if (gone.length) {
    const one = gone.length === 1
    parts.push(sent
      ? `${list(gone.map(label))} ${one ? 'is' : 'are'} no longer there; this phone cannot tell whether this Undo took ${one ? 'it' : 'them'} or another phone did.`
      : `${list(gone.map(label))} ${one ? 'was' : 'were'} already gone.`)
  }
  return parts.join(' ')
}

// The months of rows ({ data: { year, month } }) in words, each once, in order:
// "Jun 2026, Aug 2026 and Sep 2026".
export function pastSaidMonths(rows) {
  const months = [...new Set(rows.map(({ data }) => idx(data.year, data.month)))].sort((a, b) => a - b)
    .map((i) => monthWord(Math.floor(i / 12), (i % 12) + 1))
  return months.length < 2 ? months.join('') : `${months.slice(0, -1).join(', ')} and ${months.at(-1)}`
}

// Why a bill's sheet has no Past months (pastMonthsOffer 'no'), in one
// sentence, from its kind and schedule; null when it is offered.
export function pastNotOfferedText({ type, frequency } = {}) {
  if (type === 'Balance' || type === 'Account') return 'Past months cannot be filled in for an account: its figures are balances, typed in Balances.'
  if (frequency === 'oneoff') return 'Past months cannot be filled in for a one-off bill: it has no schedule to list months from.'
  if (frequency === 'manual') return 'Past months cannot be filled in for a "When I say" bill: it has no schedule to list months from.'
  return null
}
