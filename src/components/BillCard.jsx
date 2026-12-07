import { displayStatus, STATUS_STYLE, CATEGORY_EMOJI } from '../lib/status'
import { fmtExact } from '../lib/money'
import { MONTHS } from '../lib/dates'
import { useData } from '../lib/DataContext'
import { asBill, directionOf } from '../lib/savings'
import { offScheduleLine } from '../lib/offSchedule'

const NONE = new Set()

// One bill/income row: colored status bar, tap-circle to mark paid, tap body to edit.
// The card is also drawn where no ledger is loaded (it has no marked bills then).
export function BillCard({ inst, y, m, today, onTogglePaid, onOpen, compact = false }) {
  const contributionKeys = useData()?.contributionKeys ?? NONE
  const status = displayStatus(asBill(inst, contributionKeys), y, m, today)
  // A row of your savings contribution, and any one-off transfer, says which
  // way it moves the money, in place of its category: an extra entry is typed
  // as "To savings" or "Back from savings", and both would otherwise read alike.
  const way = (contributionKeys.has(inst.templateKey) || (inst.adhoc && inst.type === 'Transfer')) && !inst.isCredit
    ? directionOf(inst.amount) : null
  const st = STATUS_STYLE[status]
  const isDone = status === 'paid' || status === 'received'
  const isCredit = status === 'credit'
  return (
    <div className={`flex items-stretch overflow-hidden rounded-xl border bg-slate-900 ${
      status === 'overdue' ? 'border-red-500/50' :
      status === 'due-soon' ? 'border-amber-400/40' :
      status === 'autopay-soon' ? 'border-sky-400/40' :
      status === 'autopay-late' ? 'border-amber-400/40' :
      isCredit ? 'border-emerald-400/40' :
      'border-slate-800'} ${isDone && compact ? 'opacity-60' : ''}`}>
      <div className={`w-1.5 shrink-0 ${st.bar}`} />
      <button
        onClick={(e) => { e.stopPropagation(); onTogglePaid(inst, !inst.paid) }}
        className="flex w-12 shrink-0 items-center justify-center"
        aria-label={`Paid: ${inst.name}`}
        aria-pressed={!!inst.paid}
      >
        <span aria-hidden="true" className={`flex h-7 w-7 items-center justify-center rounded-full border-2 text-sm font-black transition ${
          inst.paid ? 'border-emerald-500 bg-emerald-500 text-slate-950' : 'border-slate-600 text-transparent active:border-emerald-400'}`}>
          ✓
        </span>
      </button>
      <button onClick={() => onOpen(inst)} className={`flex min-w-0 flex-1 items-center justify-between gap-2 pr-3 text-left ${compact ? 'py-2' : 'py-3'}`}>
        <div className="min-w-0">
          <div className={`truncate font-semibold ${isDone ? 'text-slate-400 line-through decoration-slate-600' : 'text-slate-100'} ${compact ? 'text-sm' : ''}`}>
            {inst.name}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
            {inst.dueDay != null && <span className="font-bold">{inst.dueDay}</span>}
            {/* On a card, the card's name takes the category's room (its emoji stays),
                so the name still shows on a 360 px phone. */}
            {way
              ? <span className={`whitespace-nowrap font-bold ${way === 'to' ? 'text-emerald-500' : 'text-amber-400'}`}>
                  {way === 'to' ? '→ To savings' : '← From savings'}
                </span>
              : inst.onCard
              ? <span className="shrink-0" title={inst.category}>{CATEGORY_EMOJI[inst.category] || ''}</span>
              : <span className="min-w-0 truncate">{CATEGORY_EMOJI[inst.category] || ''} {inst.category}</span>}
            {inst.autopay && <span className="font-bold text-sky-500">AUTO</span>}
            {inst.adhoc && <span className="font-bold text-slate-400">ONE-OFF</span>}
            {inst.onCard && <span className="min-w-0 truncate font-bold text-violet-400">💳 {inst.onCard.name}</span>}
            {inst.notes && <span className="truncate">📝 {inst.notes}</span>}
          </div>
          {/* A row off its bill's schedule that holds something entered is counted as
              always; it says it is off the schedule, and why it is counted (lib/offSchedule). */}
          {inst.offSchedule && <div className="mt-0.5 text-[11px] font-bold text-slate-400">{offScheduleLine(inst.offSchedule, { kept: true })}</div>}
        </div>
        <div className="shrink-0 text-right">
          <div className={`font-mono text-base font-bold ${
            inst.type === 'Income' || inst.isCredit ? 'text-emerald-400' : isDone ? 'text-slate-500' : 'text-slate-100'}`}>
            {inst.isCredit ? '+' : ''}{fmtExact(inst.amount)}
          </div>
          <div className={`text-[11px] font-black tracking-wide ${st.text}`}>{st.label}</div>
        </div>
      </button>
    </div>
  )
}

/**
 * A row in a month its bill's schedule does not name, that nobody recorded
 * anything on (lib/offSchedule): set aside, not counted. No paid circle: it is
 * opened, and its sheet says what it is and offers Paid and Remove.
 */
export function OffScheduleCard({ inst, onOpen }) {
  const st = STATUS_STYLE['not-due']
  return (
    <button onClick={() => onOpen(inst)}
      className="flex min-h-11 w-full items-stretch overflow-hidden rounded-xl border border-dashed border-slate-700 bg-slate-900/40 text-left">
      <div className={`w-1.5 shrink-0 ${st.bar}`} />
      <div className="flex min-w-0 flex-1 items-center justify-between gap-2 py-2 pl-3 pr-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-slate-300">{inst.name}</div>
          <div className="text-xs text-slate-400">{offScheduleLine(inst.offSchedule)}</div>
        </div>
        <div className="shrink-0 text-right">
          <div className="font-mono text-sm text-slate-400">{fmtExact(inst.amount)}</div>
          <div className="text-[11px] font-black tracking-wide text-slate-400">NOT COUNTED</div>
        </div>
      </div>
    </button>
  )
}

/**
 * A scheduled bill that simply isn't due this month -- the equivalent of the old
 * spreadsheet's green $0 fill-forward cells. Visible, obviously handled, inert.
 */
export function NotDueCard({ template, next, onOpen }) {
  const st = STATUS_STYLE['not-due']
  return (
    <button
      onClick={() => onOpen?.(template)}
      className="flex w-full items-stretch overflow-hidden rounded-xl border border-slate-800/60 bg-slate-900/40 text-left"
    >
      <div className={`w-1.5 shrink-0 ${st.bar}`} />
      <div className="flex w-12 shrink-0 items-center justify-center">
        <span className="h-7 w-7 rounded-full border-2 border-dashed border-slate-700" />
      </div>
      <div className="flex min-w-0 flex-1 items-center justify-between gap-2 py-2 pr-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-slate-500">{template.name}</div>
          <div className="truncate text-xs text-slate-400">
            {CATEGORY_EMOJI[template.category] || ''} {template.category}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="font-mono text-sm text-slate-600">—</div>
          <div className="text-[11px] font-black tracking-wide text-slate-400">
            {next ? `NEXT ${MONTHS[next.month - 1]} ${String(next.year).slice(2)}` : 'NOT SCHEDULED'}
          </div>
        </div>
      </div>
    </button>
  )
}
