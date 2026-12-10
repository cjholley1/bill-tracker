import { useEffect, useMemo, useRef, useState } from 'react'
import { useData } from '../lib/DataContext'
import { useToday } from '../lib/useToday'
import { takeDraft, useKeepDraft } from '../lib/drafts'
import { fmtExact } from '../lib/money'
import {
  PAST_YEARS, pastMonthsOffer, pastSpan, startChoices, pastLines, pastOffMonths, usualText, lineProblem,
  pastRowsToWrite, monthLabel, transferDirection, removeText, unsureCause, unsureTail, SLOW_WORDS, LIMIT_WORDS, TX_LIMIT_S,
} from '../lib/pastMonths'
import { limitResetText } from '../lib/usageLimit'
import { Sheet, SheetFooter, Field, Btn, inputCls } from './ui'
import { DraftBack } from './DraftBack'
import { SheetUndo } from './MissedSheet'
import { pastAskedOf, pastWroteOf, pastLateOf, notePastSave, _clearPastAsked } from '../lib/pastAsked'
import { useLongWait } from './useLongWait'

// The waiting line: why Save waits, and that it comes on by itself.
export const SHEET_WAIT = "Waiting for the saved copy online, so another phone's months are never written over. Your typing is kept; Save comes on by itself."
// The waiting line once the wait has gone on (useLongWait), in place of the line above,
// never beside it: still waiting (a saved copy exists online; this phone has not had it
// yet); Save can still come on by itself, said first, so waiting is not mistaken for broken;
// only if it is still off a minute after signal is back, what clears it; that doing so loses
// what is set on this sheet (only then), and that what was saved stays, saves made with no
// signal included (the phone keeps them and sends them later). It promises nothing about text
// typed elsewhere and not saved: drafts live in memory only (lib/drafts.js), so closing the
// app forgets them. The short line is at most three lines at 360 wide, this one five.
export const SHEET_LONG_WAIT = 'Still waiting for the saved copy online. Save can still come on by itself. If it stays off a minute after signal is back, close every copy of the app and reopen it. That loses what you set here; all you saved stays, offline saves too.'

// While a Save of the bill made from an earlier opening of the sheet still waits for its answer.
export const SHEET_BEFORE = `A Save of this bill made before is still waiting for the server's answer, for at most ${TX_LIMIT_S} seconds more. Save comes back on once it is in, and what it came to is said.`

const PROBLEM = {
  blank: 'Type an amount, or leave this one out.',
  unreadable: 'Not understood. Check the figure.',
  cents: 'Cents go to two places. Check the figure.',
  negative: 'Type it without a minus sign.',
  zero: 'A $0 entry is not saved. Type the amount, or leave this month out.',
}

// A list of things in words: "A", "A and B", "A, B and C".
const said = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

// Entries whose landing the sheet must account for (lib/pastAsked): asked for by a Save whose
// answer was lost or found already as asked, and written by a Save whose Undo did not go through.
// For tests.
export function _clearPastUnsure() { _clearPastAsked() }

// `why`: what ended the wait (lib/pastMonths unsureCause); `at`: when, for the usage limit's reset.
const UNSURE = (why = 'lost', at = Date.now()) => {
  const cause = unsureCause(why, 'Save')
  return `Not sure it was saved: ${cause}, so this phone cannot tell whether the server took it. `
    + 'Once there is signal, the list shows what is there: a month that holds it reads "Has the entry you asked for", with Remove beside it. '
    + `Save again adds only the months still missing. What you typed is kept.${unsureTail({ why, at })}`
}

// What the sheet says after a Save that did not simply write every kept line
// (DataContext addPastMonths); `labelOf` names a line by its id. `o.unsure`: an earlier Save of
// this bill may still have landed, so a try that wrote nothing says that, not "nothing changed".
export function outcomeText(o, labelOf) {
  if (!o) return null
  const kept = 'What you typed is kept'
  const at = o.at ?? Date.now()
  // `o.late`: ids this Save wrote after the app had stopped waiting for it (lib/pastAsked late).
  if (o.status === 'unsure' && o.late?.length) {
    const one = o.late.length === 1
    const rest = (o.ids || []).filter((id) => !o.late.includes(id))
    return `Saved after all: ${said(o.late.map(labelOf))} went through once the server answered, after the app had stopped waiting. `
      + `There is no Undo for ${one ? 'it' : 'them'}: Remove is beside ${one ? 'it' : 'each'} in the list.`
      + (rest.length ? ` For ${said(rest.map(labelOf))}, the list shows what is there.` : '')
  }
  if (o.status === 'unsure') return UNSURE(o.why, at)
  if (o.unsure && ['offline', 'refused', 'failed', 'slow', 'limit'].includes(o.status)) return UNSURE('lost', at) + (o.status === 'limit' ? ` This try sent nothing: ${LIMIT_WORDS}. ${limitResetText(at)}` : '')
  if (o.status === 'busy') return `Not sent: a Save of this bill made before is still waiting for the server's answer, for at most ${TX_LIMIT_S} seconds more, so this one sent nothing. ${kept}; what that Save came to is said once it is in.`
  if (o.status === 'slow') return `Not saved: ${SLOW_WORDS} The months had not been sent yet, so nothing was changed. ${kept}; tap Save again.`
  if (o.status === 'limit') return `Not saved: ${LIMIT_WORDS}, so nothing was changed. ${kept}. ${limitResetText(at)} Tap Save again after that.`
  if (o.status === 'offline') return `Not saved: there is no connection to the server. A past month is written only while the server can check that no other phone filled it in first, so it is not kept to send later. ${kept}; tap Save again once you have signal.`
  if (o.status === 'refused') return `Not saved: the server refused it, so nothing was changed. ${kept}.`
  if (o.status === 'failed') return `Not saved: it went wrong on this phone before it was sent, so nothing was changed. ${kept}.`
  const same = o.same || []
  if (o.status !== 'saved' || (!o.left.length && !same.length)) return null
  const n = o.written.length
  const parts = n ? [`Saved ${n} ${n === 1 ? 'entry' : 'entries'}.`] : []
  if (same.length) {
    const one = same.length === 1
    parts.push(`${said(same.map(labelOf))} already ${one ? 'has' : 'have'} exactly the ${one ? 'entry' : 'entries'} you asked for, so ${one ? 'it is' : 'they are'} in. `
      + `This phone cannot tell this Save wrote ${one ? 'it' : 'them'}, so there is no Undo for ${one ? 'it' : 'them'}: Remove is beside ${one ? 'it' : 'each'} in the list.`)
  }
  if (o.left.length) {
    const left = said(o.left.map(labelOf))
    const one = o.left.length === 1
    parts.push(n || same.length
      ? `Left as ${one ? 'it was' : 'they were'}: ${left}, filled in on another phone first.`
      : `Nothing saved: ${left} ${one ? 'was' : 'were'} filled in on another phone first, and ${one ? 'is' : 'are'} left as ${one ? 'it was' : 'they were'}.`)
  }
  return parts.join(' ')
}


// What a held month's row says: its figure and whether it is marked.
const heldText = (r, isIncome) => `${'amount' in r ? fmtExact(r.amount) : 'no figure'}, ${r.paid ? (isIncome ? 'received' : 'paid') : 'not marked paid'}`

// What the sheet says of the months from the start chosen that hold an entry of the bill off its
// schedule (lib/pastMonths pastOffMonths): they are not listed, and their entries are left as they
// are. Null when there are none.
export function offMonthsText(months) {
  if (!months.length) return null
  const one = months.length === 1
  return `${said(months)} ${one ? 'has an entry' : 'have entries'} of this bill in ${one ? 'a month' : 'months'} its schedule does not name. `
    + `${one ? 'That month is' : 'Those months are'} not listed, and nothing is added to ${one ? 'it' : 'them'}.`
}

// The answers to a Remove that changed nothing (DataContext removePastEntry).
const NOTHING_DONE = ['offline', 'refused', 'failed', 'slow', 'limit', 'busy']

// The first draw of the sheet for bill t: no start chosen, nothing typed.
const SEED = { start: '', picks: {}, all: '' }

// A bill's Past months (lib/pastMonths): he chooses the month it started, and
// every month since that the schedule names is listed with the usual figure in
// it. Months already holding a row are shown as they are. One Save writes the
// kept lines as paid rows; its Undo removes exactly those. Nothing is written
// before Save: choosing, typing, Cancel and the back gesture write nothing, and
// what was typed is kept aside like any sheet's (lib/drafts).
export function PastMonthsSheet({ t, onClose }) {
  const { instances, offSchedule, effectiveAmount, addPastMonths, pastAsAsked, removePastEntry, viewConfirmed, undoAction, retireUndo, pastSaving, pastRemoving } = useData()
  const today = useToday()
  const open = !!t
  const [form, setForm] = useState(SEED)
  const [restored, setRestored] = useState(false)
  const [lastKey, setLastKey] = useState(null)
  const [busy, setBusy] = useState(false)       // a Save is on its way to the server
  const [outcome, setOutcome] = useState(null)  // what the last Save came to, when not simply all written
  const [removed, setRemoved] = useState(() => new Set())  // entries a Remove here took, or found not as asked, since it opened
  const [removing, setRemoving] = useState(() => new Set())  // entries whose Remove is on its way to the server
  const [removeNotes, setRemoveNotes] = useState(() => new Map())  // what a Remove came to, by month ("y-m"): { status, words }
  const openedAt = useMemo(() => (t ? Date.now() : Infinity), [t?.key])
  const amounts = useRef([])
  const seenOffered = useRef(new Set())  // entries seen here as asked, with Remove, since the bill was opened
  // Which bill the sheet shows now: a Save's outcome is told here while its
  // bill is still open, and in the app's notice once the sheet is closed.
  const showing = useRef(null)
  useEffect(() => { showing.current = t?.key ?? null; return () => { showing.current = null } }, [t?.key])

  const key = t?.key ?? null
  // A draft is given back only while the bill and its rows read as when it
  // was typed: the figures and months listed come from them.
  const base = useMemo(() => (t ? {
    amount: t.amount ?? null, frequency: t.frequency || 'monthly', nextDue: t.nextDue ?? null,
    anchorDate: t.anchorDate ?? null, dueDay: t.dueDay ?? null, dueDay2: t.dueDay2 ?? null,
    rows: (instances || []).filter((r) => r.templateKey === t.key).map((r) => r.id).sort(),
  } : null), [t, instances])

  if (open && key !== lastKey) {
    setLastKey(key)
    const { value, stale } = takeDraft(`past:${key}`, base)
    setForm(value ?? SEED)
    setRestored(value ? 'back' : stale ? 'stale' : false)
    setOutcome(null)
    setRemoved(new Set())
    setRemoving(new Set())
    setRemoveNotes(new Map())
    seenOffered.current = new Set()
    setBusy(false)
  }
  if (!open && lastKey) setLastKey(null)

  const changed = form.start !== '' || Object.keys(form.picks).length > 0 || form.all !== ''
  const finish = useKeepDraft(open ? `past:${key}` : null, open, form, changed, base)

  const start = form.start ? { y: Number(form.start.slice(0, 4)), m: Number(form.start.slice(5)) } : null
  // Every row of the bill holds its month, a row the off-schedule rule sets aside (lib/offSchedule,
  // kept out of `instances`) included. By the two rules such a row is never in a month the
  // schedule names, so it is never a line; it is said in its own sentence (offMonthsText).
  const rows = useMemo(() => [...(instances || []), ...(offSchedule || [])], [instances, offSchedule])
  const lines = useMemo(() => (t ? pastLines(t, start, today, rows) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, form.start, today, rows])
  const offMonths = useMemo(() => (t ? pastOffMonths(t, start, today, rows) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, form.start, today, rows])
  // This sheet stays mounted while closed (under Bills & Income, Templates.jsx), so the wait is
  // counted from when it began there, open or not: opened 30 s into a wait, the sheet shows the
  // long line at once. Before the return below, so the hooks keep their order.
  const longWait = useLongWait(!viewConfirmed)
  if (!open) return null

  const offer = pastMonthsOffer(t)
  const figure = effectiveAmount(t)
  const usual = usualText(figure)
  // A transfer's rows go the bill's way, said in words; one that does not say
  // which way is not filled in until it does.
  const isTransfer = t.type === 'Transfer'
  const direction = isTransfer ? transferDirection(t, figure) : null
  const listed = offer === 'yes' && (!isTransfer || !!direction)
  const pick = (line) => ({ keep: form.picks[line.id]?.keep ?? true, text: form.picks[line.id]?.text ?? usual })
  const setPick = (id, patch) => setForm((f) => ({ ...f, picks: { ...f.picks, [id]: { ...pick({ id }), ...f.picks[id], ...patch } } }))
  const fresh = lines.filter((l) => l.kind === 'new')
  const kept = fresh.filter((l) => pick(l).keep)
  const planned = listed ? pastRowsToWrite(t, lines, pick, figure) : null
  // Save waits for the server's confirmed copy of the rows (DataContext
  // viewConfirmed, as paying ahead does): until then a month another phone
  // filled in may not show here as held. The list stays open to typing, and
  // what is typed stays when the copy arrives.
  const waiting = !viewConfirmed
  // A Save of this bill made from an earlier opening of the sheet, still waiting for its answer
  // (at most the time limit, lib/txLimit): Save stays off until it is in.
  const before = !busy && !!pastSaving?.(t.key)
  const canSave = !waiting && !busy && !before && !!planned && planned.length > 0
  const isIncome = t.type === 'Income'
  const { first, last } = pastSpan(today)
  const choices = startChoices(today)

  const setAll = () => {
    if (lineProblem(form.all)) return
    setForm((f) => ({ ...f, picks: Object.fromEntries(fresh.map((l) => [l.id, { keep: pick(l).keep, text: f.all }])) }))
  }
  const keepAll = (keep) => setForm((f) => ({ ...f, picks: Object.fromEntries(fresh.map((l) => [l.id, { keep, text: pick(l).text }])) }))
  const close = () => { finish(); onClose() }
  // Save waits for the server's answer (a transaction, DataContext
  // addPastMonths): every kept line written closes the sheet, as before; any
  // other answer keeps it open, says what happened, and keeps what was typed.
  // A second tap while it runs does nothing. An answer that comes once the
  // sheet is closed or shows another bill changes nothing here (the app's
  // notice says it).
  const save = async () => {
    if (!canSave) return
    setBusy(true)
    setOutcome(null)
    setRemoveNotes(new Map())
    const labels = new Map(fresh.map((l) => [l.id, l.label]))
    const still = () => showing.current === t.key
    // An earlier Save of the bill whose answer was lost, with a month still not on this phone.
    const earlier = [...pastAskedOf(t.key).keys()].some((id) => fresh.some((l) => l.id === id))
    let o
    try { o = await addPastMonths(t, planned, still) } finally { if (still()) setBusy(false) }
    notePastSave(t.key, planned, o)
    if (!still()) return
    if (o.status === 'saved' && !o.left.length && !o.same?.length) { close(); return }
    setOutcome({ ...o, labels, unsure: earlier, ids: planned.map((p) => p.id) })
  }
  // A held month's row that is just as a Save asked for, with no Undo (lib/pastAsked asked): Remove.
  // An entry this Save wrote whose Undo did not go through (lib/pastAsked wrote) also has Remove,
  // and its month says it is the one this phone saved; so does one a Save wrote with an answer too
  // late to offer an Undo (lib/pastAsked late).
  const wrote = pastWroteOf(key)
  const lateRows = pastLateOf(key)
  const asked = new Map([...wrote, ...lateRows, ...pastAskedOf(key)])
  const wroteHere = (r) => wrote.has(r.id) && !lateRows.has(r.id) && !pastAskedOf(key).has(r.id)
  const lateHere = (r) => lateRows.has(r.id) && !pastAskedOf(key).has(r.id)
  const removable = (r) => asked.has(r.id) && pastAsAsked(r.id, asked.get(r.id))
  // Remove waits for the server (DataContext removePastEntry, a transaction that deletes the entry
  // only if it still reads as asked when the server applies it; nothing is queued). Its answer is
  // said on the month's line; once the sheet is closed or shows another bill, in the app's notice.
  const remove = async (r, line) => {
    const month = `${line.y}-${line.m}`
    setRemoving((x) => new Set([...x, r.id]))
    setRemoveNotes((m) => { const n = new Map(m); n.delete(month); return n })
    const bill = t.key
    const still = () => showing.current === bill
    let o
    try { o = await removePastEntry(t, r.id, asked.get(r.id), still) } finally {
      if (still()) setRemoving((x) => { const n = new Set(x); n.delete(r.id); return n })
    }
    if (!still()) return
    // The last Save's words no longer claim this month holds what was asked, unless nothing happened.
    if (!NOTHING_DONE.includes(o.status)) setRemoved((x) => new Set([...x, r.id]))
    const words = removeText({ ...o, now: o.now ? heldText(o.now, isIncome) : null }, monthLabel(line.y, line.m))
    if (words) setRemoveNotes((m) => new Map(m).set(month, { status: o.status, words }))
  }
  // An entry whose Remove is on its way, asked here or from an earlier opening (DataContext pastRemoving).
  const removingNow = (id) => removing.has(id) || !!pastRemoving?.(id)
  // A Remove that changed nothing (no connection, no answer before anything was sent, the usage
  // limit, refused, failed, or one made before still on its way) is said only while its line still
  // offers Remove; the other answers say what is there and stay.
  const removeNote = (line, offered) => { const n = removeNotes.get(`${line.y}-${line.m}`); return n && (offered || !NOTHING_DONE.includes(n.status)) ? n.words : null }
  // Enter in an amount goes on to the next kept line's amount, as a phone
  // keyboard's Next does; on the last one it closes the keyboard.
  const nextAmount = (i) => (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const rest = amounts.current.slice(i + 1).find((el) => el && !el.disabled)
    if (rest) rest.focus()
    else e.target.blur()
  }

  // What the last Save came to, less the months since taken out here with Remove.
  // Nor for a month whose line no longer reads as just the entry asked for (changed, or with another
  // entry of the bill beside it): that line has no Remove, so the words do not say it has.
  const notAsAsked = new Set(lines.filter((l) => l.kind === 'held' && !(l.rows.length && l.rows.every(removable))).map((l) => `${l.y}-${l.m}`))
  const stillAsAsked = (id) => { const d = asked.get(id); return !d || !notAsAsked.has(`${d.year}-${d.month}`) }
  // Nor a month whose entry was on this phone as asked and has gone since (another phone took it out):
  // once seen with its Remove, a month is named only while it still has it.
  const offered = new Set(lines.filter((l) => l.kind === 'held' && l.rows.length && l.rows.every(removable)).flatMap((l) => l.rows.map((r) => r.id)))
  for (const id of offered) seenOffered.current.add(id)
  const stillOffered = (id) => offered.has(id) || !seenOffered.current.has(id)
  const outcomeWords = outcome && outcomeText({
    ...outcome,
    same: (outcome.same || []).filter((id) => !removed.has(id) && stillAsAsked(id) && stillOffered(id)),
    late: (outcome.ids || []).filter((id) => lateRows.has(id) && !removed.has(id)),
  }, (id) => outcome.labels.get(id) ?? id)
  const allProblem = form.all !== '' ? lineProblem(form.all) : null
  let n = -1

  return (
    <Sheet open={open} onClose={onClose} title={`Past months: ${t.name}`} dirty={changed}>
      <DraftBack show={restored} onStartOver={() => { setForm(SEED); setRestored(false) }} />
      <p className="mb-3 text-pretty text-sm text-slate-300">
        Fill in the months before the app had this {isIncome ? 'income' : 'bill'}. Each month you keep is saved
        as {isIncome ? 'received' : 'paid'}, at the amount shown, and counts as history everywhere. A month that already has an
        entry is shown as it is and is not changed.
      </p>

      {offer === 'nextDue' && (
        <p role="status" className="mb-4 text-sm font-bold text-amber-300">
          Set its next due month first (Edit, Next one due). The months it is due in are counted from it; the app never guesses them.
        </p>
      )}
      {offer === 'anchor' && (
        <p role="status" className="mb-4 text-sm font-bold text-amber-300">
          Set a recent pay or charge date first (Edit). Its dates are counted every 14 days from it; the app never guesses them.
        </p>
      )}

      {offer === 'yes' && isTransfer && !direction && (
        <p role="status" className="mb-4 text-sm font-bold text-amber-300">
          Give it a usual amount first (Edit), with To savings or Back from savings. A transfer with no amount does not say which way it goes, and the app never guesses it.
        </p>
      )}
      {listed && isTransfer && (
        <p className="mb-4 text-pretty text-sm text-slate-300">
          {direction === 'to' ? 'Each month you keep is saved as money moved into savings, as the bill is set.'
            : 'Each month you keep is saved as money taken back out of savings, as the bill is set.'}
        </p>
      )}

      {listed && (
        <>
          <Field label="Month it started">
            <select value={form.start} onChange={(e) => setForm((f) => ({ ...f, start: e.target.value }))}
              className="w-full min-h-11 rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
              <option value="">Choose a month…</option>
              {choices.map(({ y, m }) => <option key={`${y}-${m}`} value={`${y}-${String(m).padStart(2, '0')}`}>{monthLabel(y, m)}</option>)}
            </select>
            <p className="mt-1 text-pretty text-xs text-slate-400">
              You can start as far back as {monthLabel(first.y, first.m)} ({PAST_YEARS} years ago) and fill in up to
              {' '}{monthLabel(last.y, last.m)}, last month.
              {t.frequency && !['monthly', 'biweekly', 'semimonthly'].includes(t.frequency) && ' Only the months it is due in are listed.'}
              {t.active === false && ' It is dormant: its past can still be filled in.'}
            </p>
          </Field>

          {offMonths.length > 0 && (
            <p className="mb-4 text-pretty text-xs text-slate-400">{offMonthsText(offMonths)}</p>
          )}

          {start && !lines.length && (
            <p role="status" className="mb-4 text-sm text-slate-300">
              No month from {monthLabel(start.y, start.m)} to {monthLabel(last.y, last.m)} is on this bill&apos;s schedule.
            </p>
          )}

          {fresh.length > 0 && (
            <div className="mb-3 rounded-xl bg-slate-800/60 p-3">
              <div className="flex items-end gap-2">
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-400">Set every kept month to</span>
                  <input value={form.all} inputMode="decimal" enterKeyHint="done" placeholder={usual || undefined}
                    aria-invalid={allProblem ? true : undefined}
                    onChange={(e) => setForm((f) => ({ ...f, all: e.target.value }))}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setAll() } }}
                    className={`${inputCls} text-right font-mono ${allProblem ? '!border-red-500' : ''}`} />
                </label>
                <Btn tone="dark" className="min-h-11 shrink-0" disabled={form.all === '' || !!allProblem} onClick={setAll}>Set all</Btn>
              </div>
              {allProblem && <p role="alert" className="mt-1 text-xs font-bold text-red-400">{PROBLEM[allProblem]}</p>}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2">
                <span className="whitespace-nowrap text-xs font-bold text-slate-300">{kept.length} of {fresh.length} kept</span>
                <div className="flex gap-1">
                  <button type="button" onClick={() => keepAll(true)} className="min-h-11 whitespace-nowrap rounded-lg px-2 text-sm font-bold text-sky-300">Keep all</button>
                  <button type="button" onClick={() => keepAll(false)} className="min-h-11 whitespace-nowrap rounded-lg px-2 text-sm font-bold text-sky-300">Leave all out</button>
                </div>
              </div>
            </div>
          )}

          {lines.length > 0 && (
            <ul className="mb-4 divide-y divide-slate-800 rounded-xl border border-slate-800" aria-label="Past months">
              {lines.map((line) => {
                if (line.kind === 'held') {
                  // Remove only where the words say the month holds just the entry asked for.
                  const mine = line.rows.filter(removable)
                  const asAskedAll = mine.length > 0 && mine.length === line.rows.length
                  const note = removeNote(line, asAskedAll)
                  return (
                    <li key={`held-${line.y}-${line.m}`} className="px-3 py-2.5">
                      <div className="text-sm font-bold text-slate-300">{monthLabel(line.y, line.m)}</div>
                      <div className="text-xs text-slate-400">
                        {asAskedAll && mine.every(wroteHere)
                          ? <>Has the {mine.length === 1 ? 'entry' : 'entries'} this phone saved: {mine.map((r) => heldText(r, isIncome)).join('; ')}. Its Undo did not go through: Remove takes {mine.length === 1 ? 'it' : 'them'} out.</>
                          : asAskedAll && mine.every(lateHere)
                          ? <>Has the {mine.length === 1 ? 'entry' : 'entries'} this phone saved: {mine.map((r) => heldText(r, isIncome)).join('; ')}. Its Save was answered too late to offer an Undo: Remove takes {mine.length === 1 ? 'it' : 'them'} out.</>
                          : asAskedAll
                          ? <>Has the {mine.length === 1 ? 'entry' : 'entries'} you asked for: {mine.map((r) => heldText(r, isIncome)).join('; ')}. No Undo: this phone cannot tell your Save wrote {mine.length === 1 ? 'it' : 'them'}.</>
                          : <>Already has {line.rows.length === 1 ? 'an entry' : `${line.rows.length} entries`}: {line.rows.map((r) => heldText(r, isIncome)).join('; ')}. Left as it is.</>}
                      </div>
                      {note && <p role="status" className="mt-1 text-pretty text-xs font-bold text-amber-200">{note}</p>}
                      {asAskedAll && mine.map((r) => (
                        <button key={r.id} type="button" onClick={() => remove(r, line)} disabled={removingNow(r.id)}
                          aria-label={`Remove the entry for ${monthLabel(line.y, line.m)}: ${heldText(r, isIncome)}`}
                          className="mt-1 min-h-11 rounded-lg px-2 text-sm font-bold text-red-300 disabled:opacity-50">{removingNow(r.id) ? 'Removing…' : 'Remove'}</button>
                      ))}
                    </li>
                  )
                }
                const p = pick(line)
                const problem = p.keep ? lineProblem(p.text) : null
                n += 1
                const i = n
                return (
                  <li key={line.id} className="px-2 py-1.5">
                    <div className="flex items-center gap-2">
                      <button type="button" role="checkbox" aria-checked={p.keep} onClick={() => setPick(line.id, { keep: !p.keep })}
                        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left">
                        <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 text-sm font-black ${p.keep ? 'border-emerald-500 bg-emerald-500 text-slate-950' : 'border-slate-500 text-transparent'}`}>✓</span>
                        <span className="min-w-0">
                          <span className={`block text-sm font-bold ${p.keep ? 'text-slate-100' : 'text-slate-400 line-through'}`}>{line.label}</span>
                          {!p.keep && <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-400">Left out</span>}
                        </span>
                      </button>
                      <input ref={(el) => { amounts.current[i] = el }} value={p.text} disabled={!p.keep}
                        inputMode="decimal" enterKeyHint="next" aria-label={`Amount for ${line.label}`}
                        aria-invalid={problem ? true : undefined}
                        onChange={(e) => setPick(line.id, { text: e.target.value })} onKeyDown={nextAmount(i)}
                        className={`${inputCls} !w-32 shrink-0 text-right font-mono disabled:opacity-40 ${problem ? '!border-red-500' : ''}`} />
                    </div>
                    {problem && <p role="alert" className="px-1 pb-1 text-xs font-bold text-red-400">{PROBLEM[problem]}</p>}
                    {removeNote(line, false) && <p role="status" className="px-1 pb-1 text-pretty text-xs font-bold text-amber-200">{removeNote(line, false)}</p>}
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}

      <SheetFooter>
        {outcomeWords && (
          <p role="alert" className={`mb-2 text-pretty text-xs font-bold ${['saved', 'unsure'].includes(outcome.status) ? 'text-amber-200' : 'text-red-300'}`}>
            {outcomeWords}
          </p>
        )}
        {undoAction && undoAction.at >= openedAt && <SheetUndo action={undoAction} retireUndo={retireUndo} />}
        {listed && waiting && !longWait && (
          <p role="status" className="mb-2 text-pretty text-xs font-bold text-amber-200">
            {SHEET_WAIT}
          </p>
        )}
        {listed && longWait && (
          <p role="status" className="mb-2 text-pretty text-xs font-bold text-amber-200">{SHEET_LONG_WAIT}</p>
        )}
        {listed && before && (
          <p role="status" className="mb-2 text-pretty text-xs font-bold text-amber-200">{SHEET_BEFORE}</p>
        )}
        <div className="flex gap-3">
          <Btn tone="dark" className="flex-1" onClick={close}>{['saved', 'unsure'].includes(outcome?.status) ? 'Done' : 'Cancel'}</Btn>
          <Btn className="flex-1" disabled={!canSave} onClick={save}>
            {busy ? 'Saving…' : planned && planned.length ? `Save ${planned.length}` : 'Save'}
          </Btn>
        </div>
      </SheetFooter>
    </Sheet>
  )
}
