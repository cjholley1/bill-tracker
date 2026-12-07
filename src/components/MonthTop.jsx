import { MONTHS_FULL, addMonths } from '../lib/dates'
import { fmt, fmtExact, sumCents } from '../lib/money'
import { Card, Chip } from './ui'

// The top of the Month screen, kept short so the first bill starts about a
// quarter of the way down a phone: one row for the month and the view switch,
// the two banners as one row of pills, and the summary card at half height.

export const MONTH_VIEWS = [
  ['sequential', '📅', 'By date'],
  ['grouped', '🗂️', 'By group'],
]

// ‹ December 2026 › with the view switch beside it as two icons.
export function MonthBar({ y, m, today, onChange, view, setView }) {
  const isNow = y === today.y && m === today.m
  const step = (d) => { const n = addMonths(y, m, d); onChange(n.y, n.m) }
  return (
    <div className="flex items-center gap-2">
      <button onClick={() => step(-1)} aria-label="Previous month"
        className="h-11 w-11 shrink-0 rounded-xl bg-slate-800 text-xl text-slate-300 active:bg-slate-700">‹</button>
      {/* self-stretch: the title is a 44 px tap, the height of the arrows beside it. */}
      <button onClick={() => !isNow && onChange(today.y, today.m)} className="min-w-0 flex-1 self-stretch text-center">
        {/* On the narrowest phones the full name would be cut off: "Dec 2026" there. */}
        <div className="truncate text-lg font-extrabold text-slate-100">
          <span className="min-[400px]:hidden">{MONTHS_FULL[m - 1].slice(0, 3)} {y}</span>
          <span className="hidden min-[400px]:inline">{MONTHS_FULL[m - 1]} {y}</span>
        </div>
        {!isNow && <div className="text-[11px] font-bold text-emerald-400">tap for today</div>}
      </button>
      <button onClick={() => step(1)} aria-label="Next month"
        className="h-11 w-11 shrink-0 rounded-xl bg-slate-800 text-xl text-slate-300 active:bg-slate-700">›</button>
      {/* Each half of the switch is a 44 px tap reaching to the switch's edge;
          the lit square inside sits where it always did. */}
      <div className="flex shrink-0 rounded-xl bg-slate-800" role="group" aria-label="View">
        {MONTH_VIEWS.map(([k, icon, label], i) => (
          <button key={k} onClick={() => setView(k)} aria-label={label} aria-pressed={view === k}
            className={`flex h-11 w-[45px] items-center ${i === 0 ? 'justify-end pr-px' : 'justify-start pl-px'}`}>
            <span aria-hidden="true" className={`flex h-9 w-10 items-center justify-center rounded-lg text-base ${view === k ? 'bg-emerald-500' : 'opacity-60 grayscale'}`}>{icon}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

// The missed-bills and needs-an-amount banners as one row of pills. They wrap
// onto a second line on a narrow phone rather than scroll out of sight.
export function AlertPills({ missed, missedTotal, onMissed, review, onReview }) {
  if (!missed.length && !review.length) return null
  return (
    // Each pill is a 44 px tap: the button reaches 4 px above and below the pill
    // drawn inside it; mt-1 and -mb-1 keep the pills where they were drawn.
    <div className="-mb-1 mt-1 flex flex-wrap gap-x-1.5 min-[400px]:gap-x-2">
      {missed.length > 0 && (
        <button onClick={onMissed} className="flex min-h-11 items-center">
          <span className="flex min-h-9 items-center gap-1 whitespace-nowrap rounded-full border border-red-500/50 bg-red-500/10 px-2.5 py-1.5 text-[11px] font-black text-red-400 min-[400px]:gap-1.5 min-[400px]:px-3 min-[400px]:text-xs">
            ⚠️ {missed.length} missed · {fmtExact(missedTotal)} <span aria-hidden="true">›</span>
          </span>
        </button>
      )}
      {review.length > 0 && (
        <button onClick={onReview} className="flex min-h-11 items-center">
          <span className="flex min-h-9 items-center gap-1 whitespace-nowrap rounded-full border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-[11px] font-black text-amber-300 min-[400px]:gap-1.5 min-[400px]:px-3 min-[400px]:text-xs">
            ✏️ {review.length} need{review.length === 1 ? 's' : ''} an amount <span aria-hidden="true">›</span>
          </span>
        </button>
      )}
    </div>
  )
}

// The alert chips: [key in Month's `alerts`, tone, icon, the figure from the rows it
// counts, word]. The chip and the title of the sheet it opens both say it from one list.
const bankTotalOf = (rows) => sumCents(rows.map((i) => Math.abs(i.amount)))
export const ALERTS = [
  ['overdue', 'red', '⚠️', (rows) => rows.length, 'OVERDUE'],
  ['dueSoon', 'amber', '🔔', (rows) => rows.length, 'DUE SOON'],
  // only debits actually coming up; a date that already passed is not "within 3 days"
  ['bank', 'blue', '🏦', (rows) => fmt(bankTotalOf(rows)), 'debits ≤3 days'],
  ['confirm', 'amber', '❓', (rows) => rows.length, 'AUTOPAY TO CONFIRM'],
]
// Whether an alert has anything to show: a row, or for the bank, a debit above $0.
export const alertShown = (kind, rows) => (kind === 'bank' ? bankTotalOf(rows) > 0 : rows.length > 0)
// What the chip says, as one line of text (the sheet's title).
export const alertText = (kind, rows) => {
  const [, , icon, figure, word] = ALERTS.find(([k]) => k === kind)
  return `${icon} ${figure(rows)} ${word}`
}

// The alert chips, as the full-height card has always shown them, each a tap that
// opens the rows it counts (onOpen(key)).
export function AlertChips({ alerts, onOpen }) {
  const shown = ALERTS.filter(([k]) => alertShown(k, alerts[k]))
  if (!shown.length) return null
  return (
    // Each chip is a 44 px tap that moves nothing: its button reaches 20 px above the
    // chip drawn in it and 14 px below, and its negative margins keep every chip where
    // it was drawn. The button is positioned, so its reach lies over the figures line
    // drawn after it (text only). Where reaches overlap, a drawn chip is always its
    // own (relative z-[1]), a later chip's reach covers an earlier one's, and the
    // After bills line's tap, which comes later, covers a chip's reach down.
    // Chips on one line sit 6 px apart, as they always have. Only when they wrap are
    // the lines 21 px apart, so each line is 45 px from the next (24 px chip + 21):
    // a wrapped line's reach up starts at or just under the chip above, and every
    // chip, first line, middle or last, is at least 44 px at every column. 20 px
    // would be 44 exactly, and a chip drawn at a half pixel above takes one of them.
    // The card grows by 15 px for each line added.
    <div className="mt-2 flex flex-wrap gap-x-1.5 gap-y-[21px]">
      {shown.map(([k, tone, icon, figure, word]) => (
        <button key={k} type="button" onClick={() => onOpen(k)} className="relative -mb-3.5 -mt-5 flex pb-3.5 pt-5">
          {/* drawn as before, as the same three pieces of text: "⚠️ ", 4, " OVERDUE" */}
          <Chip tone={tone} className="relative z-[1]">{`${icon} `}{figure(alerts[k])}{` ${word}`}</Chip>
        </button>
      ))}
    </div>
  )
}

// Under the summary figures, only in a month with bills on cards: what they
// came to, and where it is counted (lib/paidWith.js). `loose` is the part whose
// card has no payment in this month or the next (cardHoldsRow); `months` names
// those two months.
export function CardBillsLine({ count, amount, loose = { count: 0, amount: 0 }, months = '' }) {
  if (!count) return null
  const head = `💳 ${fmtExact(amount)} on ${count === 1 ? 'a card' : 'cards'} (${count} ${count === 1 ? 'bill' : 'bills'}): `
  const none = `no payment in your bills in ${months}`
  const text = !loose.count
    ? 'counted in the card payments'
    : loose.count === count
      ? `${count === 1 ? 'its card has' : 'their cards have'} ${none}, so ${count === 1 ? 'it is' : 'they are'} in no card payment`
      : `${fmtExact(Math.round((amount - loose.amount) * 100) / 100)} counted in the card payments; ${fmtExact(loose.amount)} in none, as ${loose.count === 1 ? 'its card has' : 'their cards have'} ${none}`
  return (
    <p className="mt-0.5 text-[11px] leading-snug text-violet-300/90">
      {head}{text}
    </p>
  )
}

// The summary card at about half its old height: the big figure with "left to
// pay" beside it, the bar, the chips, and the figures on one line under them.
// `figures` are [{ label, value, tone }]; `note` is a small line under them;
// anything else goes in as children at the bottom of the card. `unchecked`:
// the month's figures are planned on this phone, not yet checked with the server.
// `onAlert(key)` opens the rows an alert chip counts.
export function SummaryCard({ prog, rel, alerts, onAlert, figures, note, unchecked, children }) {
  const pct = prog.totalAmt ? Math.round((prog.paidAmt / prog.totalAmt) * 100) : 0
  return (
    <Card className="mt-2 px-4 py-3">
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="text-2xl font-black text-slate-100">{fmtExact(prog.remainingAmt)}</span>
          <span className="whitespace-nowrap text-[11px] font-bold uppercase tracking-wide text-slate-500">
            {rel < 0 ? 'left unpaid' : 'left to pay'}
          </span>
        </div>
        <div className="shrink-0 text-sm font-bold text-emerald-400">
          {prog.paidCount}/{prog.count} <span className="text-xs font-normal text-slate-500">paid</span>
        </div>
      </div>
      {unchecked && (
        <div role="note" className="mt-0.5 text-[11px] text-slate-500">
          Planned figures, not checked with the server yet
        </div>
      )}
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
        <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
      </div>
      <AlertChips alerts={alerts} onOpen={onAlert} />
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 font-mono text-xs">
        {figures.map(({ label, value, tone }) => (
          <span key={label} className="whitespace-nowrap">
            <span className="font-sans text-[10px] font-bold uppercase text-slate-500">{label} </span>
            <span className={`font-bold ${tone}`}>{value}</span>
          </span>
        ))}
      </div>
      {note && <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{note}</p>}
      {children}
    </Card>
  )
}
