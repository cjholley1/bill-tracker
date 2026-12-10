import { useMemo, useState } from 'react'
import { useData } from '../lib/DataContext'
import { MONTHS, MONTHS_FULL, todayParts } from '../lib/dates'
import { sumCents } from '../lib/money'
import { Sheet, SheetFooter, Btn } from '../components/ui'
import { SheetUndo } from '../components/MissedSheet'
import { valueOf, cellTotal, moneyExact } from '../lib/matrixCells'
import { skippedDue, movesNextDue } from '../lib/payAhead'
import { useLongWait } from '../components/useLongWait'

// One Matrix cell opened up: the bill's full name, the month, every row it holds
// with its own tick, and, for a month nobody has opened yet, paying it ahead.
// The app's Undo bar sits under an open sheet, so the sheet offers the same Undo
// in its footer for whatever was changed since it opened. The footer stays at
// the bottom of the sheet however far its list is scrolled; paying ahead is in it.
export function MatrixPanel({ open, row, m, year, onTick, onPayAhead, onClose }) {
  const { undoAction, retireUndo, instances, viewConfirmed } = useData()
  const openedAt = useMemo(() => (open ? Date.now() : Infinity), [open, row?.key, m])
  const done = (
    <>
      {undoAction && undoAction.at >= openedAt && <SheetUndo action={undoAction} retireUndo={retireUndo} />}
      <Btn tone="dark" className="w-full" onClick={onClose}>Done</Btn>
    </>
  )
  return (
    <Sheet open={open} onClose={onClose} title={row?.name}>
      {open && row?.cells[m]
        ? <PanelBody key={`${row.key}-${m}`} row={row} m={m} year={year}
          onTick={onTick} onPayAhead={onPayAhead} footer={done} stored={instances ?? []}
          confirmed={viewConfirmed !== false} />
        : <SheetFooter>{done}</SheetFooter>}
    </Sheet>
  )
}

// The months of this bill that may be paid ahead from here: this one and every
// later month of the year nobody has opened. Bills only; income is added when
// its month is opened.
export function aheadMonths(row, m) {
  if (row.type !== 'Expense') return []
  return Object.keys(row.cells).map(Number).sort((a, b) => a - b)
    .filter((k) => k >= m && row.cells[k].ahead.length)
}

// What the pay button says: how many months and how much, before it is tapped.
// A bill on a card is not paid from here (the card pays it): it is marked paid.
export const payLabel = (n, total, type, onCard = false) => {
  if (!n) return onCard ? 'Tick a month to mark paid' : 'Tick a month to pay ahead'
  const months = `${n} month${n > 1 ? 's' : ''}`
  return `${onCard ? `Mark ${months} paid` : `Pay ${months} ahead`} · ${moneyExact(total, type)}`
}

// "January", "January and April", "January, April and July".
const andList = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0])
const listOf = (ks) => andList(ks.map((k) => MONTHS_FULL[k - 1]))
// Past four, the first three by name and a count of the rest, so the sentence stays readable.
const shortList = (names) => (names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more months` : andList(names))

// What the sheet says before paying when the ticked months would carry a bill's
// next due date past months it is still due in (skippedDue): every such month,
// with its year when it is not the year on view. A month listed here can be
// ticked too; one that is not (earlier in the year, or another year) can only be
// paid from its own cell, and only before this moves the date past it.
export function skipLine(skipped, year, offer) {
  if (!skipped.length) return null
  const nameOf = ({ y, m }) => (y === year ? MONTHS_FULL[m - 1] : `${MONTHS_FULL[m - 1]} ${y}`)
  const listed = skipped.filter((s) => s.y === year && offer.includes(s.m))
  const other = skipped.filter((s) => !listed.includes(s))
  const be = (xs) => (xs.length > 1 ? 'they are' : 'it is')
  const words = [`This moves the next due date past ${shortList(skipped.map(nameOf))}.`]
  if (listed.length) words.push(`Tick ${other.length ? andList(listed.map(nameOf)) : listed.length > 1 ? 'those' : 'that'} too if ${be(listed)} still to pay.`)
  if (other.length) {
    const who = listed.length ? `${shortList(other.map(nameOf))} ${other.length > 1 ? 'are' : 'is'}` : other.length > 1 ? 'They are' : 'It is'
    words.push(`${who} not in this list: if ${be(other)} still to pay, pay ${other.length > 1 ? 'them' : 'it'} first from ${other.length > 1 ? 'their own cells' : 'its own cell'}.`)
  }
  return words.join(' ')
}

// Where the money of the picked months on a card is counted, in the words the
// Month screen uses for a row on a card (EditInstanceSheet cardRowText).
export function cardLines(row, picked) {
  const byCard = new Map()
  for (const k of picked) {
    const card = row.cells[k].ahead[0]?.bill.onCard
    if (card) byCard.set(card.name, [...(byCard.get(card.name) || []), k])
  }
  return [...byCard].map(([name, ks]) => {
    const who = ks.length === picked.length ? (ks.length > 1 ? 'These charges go' : 'The charge goes') : `The charge for ${listOf(ks)} goes`
    return `${who} on ${name}: ${ks.length > 1 ? 'their' : 'its'} money is counted once, in ${name}'s payments.`
  })
}

// Why a payment that moves the next due date waits.
// The held line once the wait has gone on (useLongWait), in its place: Pay can still come
// on by itself, said first; only if it is still off a minute after signal is back, what
// clears it; that doing so loses these ticks (only then), and that what was saved stays, saves
// made with no signal included; nothing about unsaved typing elsewhere, which closing the app
// forgets. HELD_LINE is at most three lines at 360 wide, HELD_LONG_LINE five.
export const HELD_LONG_LINE = 'Still waiting for the saved copy online. Pay can still come on by itself. If it stays off a minute after signal is back, close every copy of the app and reopen it. That loses these ticks; all you saved stays, offline saves too.'
export const HELD_LINE = "Paying ahead moves this bill's next due date, so it waits for the saved copy of your bills online."

// The row's kind. Money back on a bill; a credit on income (it went back out) is
// "Credit", the Month screen's word for it.
const kindOf = (bill) => (bill.isCredit ? (bill.type === 'Income' ? 'Credit' : 'Money back') : bill.adhoc ? 'One-off' : 'Regular')
// A row of a bill paid with a card says which card holds it that month.
const cardOf = (bill) => (bill.onCard ? ` · on ${bill.onCard.name}` : '')
const dayOf = (bill) => (bill.dueDay ? `due ${bill.dueDay}` : 'no day')

// `stored` is every stored row (DataContext instances): a month of another year
// the date would move past is read from there. `confirmed`: whether the app's view
// is the server's (DataContext viewConfirmed). Without it a payment that moves
// the next due date is held, and the sheet says why (DataContext payAhead).
export function PanelBody({ row, m, year, onTick, onPayAhead, footer = null, stored = [], today = todayParts(), confirmed = true }) {
  const cell = row.cells[m]
  const offer = aheadMonths(row, m)
  const [chosen, setChosen] = useState(() => new Set(offer.includes(m) ? [m] : []))
  const [state, setState] = useState('idle')   // idle | busy | error
  const toggle = (k) => setChosen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const picked = offer.filter((k) => chosen.has(k))
  const pickedTotal = sumCents(picked.map((k) => sumCents(row.cells[k].ahead.map((e) => valueOf(e.bill)))))
  const t = cell.ahead[0]?.t ?? row.cells[offer[0]]?.ahead[0]?.t
  const onCard = offer.length > 0 && (picked.length ? picked : offer).every((k) => row.cells[k].ahead[0]?.bill.onCard)
  const held = !confirmed && !!t && movesNextDue(t, picked.map((k) => ({ y: year, m: k })))
  // The panel mounts when it opens, so the wait is counted from then (useLongWait).
  const longWait = useLongWait(!confirmed)
  const skipped = t ? skipLine(skippedDue(t, picked.map((k) => ({ y: year, m: k })), stored, today), year, offer) : null
  const pay = async () => {
    if (state === 'busy' || !picked.length || held) return
    setState('busy')
    try {
      await onPayAhead(t, picked.map((k) => ({ y: year, m: k })))
    } catch (e) {
      console.error('pay ahead failed', e)
      setState('error')
    }
  }
  return (
    <div>
      <p className="-mt-2 mb-3 text-xs font-bold uppercase tracking-widest text-slate-400">{MONTHS_FULL[m - 1]} {year}</p>
      {cell.rows.length > 0 && (
        <div className="mb-4 space-y-2">
          {cell.rows.map((e) => (
            <div key={e.row.id} className="flex items-center justify-between gap-3 rounded-xl bg-slate-800/60 px-4 py-2">
              <div className="min-w-0">
                <div className="font-mono text-base font-bold text-slate-100">{moneyExact(valueOf(e.bill), e.bill.type)}</div>
                <div className="text-xs text-slate-400">{kindOf(e.bill)} · {dayOf(e.bill)}{cardOf(e.bill)} · {e.bill.paid ? 'paid' : 'not paid'}</div>
              </div>
              <button onClick={() => onTick(e)}
                className={`min-h-10 shrink-0 rounded-lg px-3 text-sm font-black ${e.bill.paid ? 'bg-slate-700 text-slate-200' : 'bg-emerald-500 text-slate-950'}`}>
                {e.bill.paid ? 'Mark unpaid' : e.bill.type === 'Income' ? 'Mark received' : 'Mark paid'}
              </button>
            </div>
          ))}
          {cell.rows.length > 1 && (
            <div className="flex justify-between px-1 text-sm text-slate-300">
              <span>What {MONTHS_FULL[m - 1]} {row.type === 'Income' ? 'brought in' : 'cost'}</span>
              <b className="font-mono">{moneyExact(cellTotal(cell), row.type)}</b>
            </div>
          )}
        </div>
      )}
      {cell.ahead.length > 0 && row.type !== 'Expense' && (
        <p className="mb-4 text-sm text-slate-300">
          Not opened yet: {moneyExact(sumCents(cell.ahead.map((e) => valueOf(e.bill))), row.type)} expected. It is added when you open {MONTHS_FULL[m - 1]}.
        </p>
      )}
      {offer.length > 0 && (
        <div className="mb-4">
          <div className="mb-2 text-xs font-black uppercase tracking-widest text-slate-400">Not opened yet: pay ahead</div>
          <div className="space-y-1.5">
            {offer.map((k) => {
              const c = row.cells[k]
              return (
                <button key={k} role="checkbox" aria-checked={chosen.has(k)} onClick={() => toggle(k)}
                  className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border px-4 py-1.5 text-left text-sm ${chosen.has(k) ? 'border-emerald-500 bg-emerald-500/10 text-slate-100' : 'border-slate-700 text-slate-300'}`}>
                  <span className="min-w-0">{chosen.has(k) ? '☑' : '☐'} {MONTHS[k - 1]} {year} · {c.ahead.map((e) => dayOf(e.bill)).join(', ')}{cardOf(c.ahead[0].bill)}</span>
                  <b className="shrink-0 font-mono">{moneyExact(sumCents(c.ahead.map((e) => valueOf(e.bill))), row.type)}</b>
                </button>
              )
            })}
          </div>
          <p className="mt-2 text-xs text-slate-400">
            Writes {picked.length === 1 ? "that month's row" : 'those months’ rows'} now, ticked paid: the same row opening the month would make. Opening it later keeps your tick.
          </p>
        </div>
      )}
      <SheetFooter>
        {offer.length > 0 && (
          <>
            {skipped && <p className="mb-2 text-sm text-amber-300">{skipped}</p>}
            {cardLines(row, picked).map((line) => <p key={line} className="mb-2 text-sm text-violet-300">{line}</p>)}
            {held && <p className="mb-2 text-sm text-amber-300">{longWait ? HELD_LONG_LINE : HELD_LINE}</p>}
            {state === 'error' && <p className="mb-2 text-sm text-red-400">Not saved. Nothing was written; try again.</p>}
            <Btn className="mb-2 w-full" disabled={!picked.length || state === 'busy' || held} onClick={pay}>
              {payLabel(picked.length, pickedTotal, row.type, onCard)}
            </Btn>
          </>
        )}
        {footer}
      </SheetFooter>
    </div>
  )
}
