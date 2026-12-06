import { MONTHS } from '../lib/dates'
import { fmtCents } from '../lib/money'
import { signedAsTyped } from '../lib/writeGuards'
import { USUAL_NEEDS } from '../lib/billHistory'

const short = (x) => `${MONTHS[x.m - 1].charAt(0)}${MONTHS[x.m - 1].slice(1).toLowerCase()} ${x.y}`

// A bill's history in the sheet where a month's figure is typed (lib/billHistory):
// on the left the last six recorded figures with their months, the usual and
// the same month last year; on the right the past twelve months as bars, last
// year's month outlined, a month with nothing recorded a flat gap, and a line
// under them says so when there is one. With fewer
// than three recorded figures the usual reads "needs 3 recorded". The bars take the height the list gives them, so the
// pair is never taller than the list alone and Save sits where the list alone
// would put it.
export function BillHistory({ hist, type }) {
  const money = (n) => `${signedAsTyped(type) && n < 0 ? '-' : ''}${fmtCents(n)}`
  const top = Math.max(...hist.bars.map((b) => Math.abs(b.amount ?? 0)), 0.01)
  const first = hist.bars[0], last = hist.bars.at(-1)
  const gaps = hist.bars.some((b) => b.amount == null)
  return (
    <div data-history className="mb-4 grid grid-cols-2 gap-3 rounded-xl bg-slate-800/40 px-3 py-2">
      <div data-history-list className="min-w-0">
        <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Last {hist.recent.length} recorded</div>
        <ul className="mt-0.5 text-xs leading-[18px]">
          {hist.recent.map((r) => (
            <li key={`${r.y}-${r.m}`} className="flex justify-between gap-2">
              <span className="text-slate-500">{short(r)}</span>
              <span className="font-mono text-slate-200">{money(r.amount)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-0.5 flex justify-between gap-2 border-t border-slate-700/60 pt-0.5 text-xs leading-[18px]">
          <span className="font-bold text-slate-400">Usual</span>
          {hist.usual == null
            ? <span className="text-slate-500">needs {USUAL_NEEDS} recorded</span>
            : <span className="font-mono font-bold text-slate-100">{money(hist.usual)}</span>}
        </div>
        <div className="flex justify-between gap-2 text-xs leading-[18px]">
          <span className="text-amber-300/90">Last {MONTHS[first.m - 1].charAt(0)}{MONTHS[first.m - 1].slice(1).toLowerCase()}</span>
          <span className="font-mono text-slate-200">{hist.lastYear ? money(hist.lastYear.amount) : '—'}</span>
        </div>
      </div>
      <div data-history-bars className="flex min-w-0 flex-col">
        <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Past 12 months</div>
        <div role="img" aria-label={`The past twelve months, ${short(first)} to ${short(last)}; ${short(first)} is outlined, the same month last year`}
          className="mt-1 flex min-h-8 flex-1 items-end gap-[3px]">
          {hist.bars.map((b) => (
            <div key={`${b.y}-${b.m}`} className="flex h-full flex-1 items-end">
              <div style={{ height: b.amount == null ? undefined : `${Math.max(6, (Math.abs(b.amount) / top) * 100)}%` }}
                className={`w-full rounded-sm ${b.amount == null ? 'h-[2px] bg-slate-700' : 'bg-sky-400/70'} ${
                  b.lastYear ? 'outline outline-2 outline-offset-1 outline-amber-300' : ''}`} />
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[9px] font-bold uppercase leading-3 text-slate-500">
          <span className="text-amber-300/90">{MONTHS[first.m - 1]}</span>
          <span>{MONTHS[last.m - 1]}</span>
        </div>
      </div>
      {/* Said only when a bar is a gap: what the flat dash means. */}
      {gaps && (
        <p className="col-span-2 -mt-2 text-[10px] leading-3 text-slate-500">
          <span aria-hidden="true" className="mr-1.5 inline-block h-[2px] w-3 bg-slate-700 align-middle" />
          A flat dash: nothing recorded that month.
        </p>
      )}
    </div>
  )
}

// The one warning while typing (lib/billHistory amountWarning).
export function AmountWarning({ warning }) {
  return (
    <p role="alert" className="-mt-2 mb-3 text-xs font-bold text-amber-300">
      Well above usual: {fmtCents(warning.typed)} against a usual {fmtCents(warning.usual)}. Check the figure before you save.
    </p>
  )
}
