import { takeDraft, useKeepDraft } from '../lib/drafts'
import { DraftBack } from '../components/DraftBack'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useData } from '../lib/DataContext'
import { MONTHS_FULL } from '../lib/dates'
import { fmtSigned, isNegative, sumCents, amountText } from '../lib/money'
import { accountKindOf } from '../lib/projections'
import { planBalancesSave, carriedFrom, balanceRowState, balanceFigure } from '../lib/balances'
import { Sheet, SheetFooter, Btn, inputCls, SumAnswer } from './ui'

const shortName = (n) => n.replace(/ (CHECKING |SAVINGS )?BALANCE/i, '')
// What each row says Save will do with it (lib/balances balanceRowState); a
// carried row says where its figure came from instead (notRecorded).
const CAPTION = { typed: '✓ typed: Save records it', ticked: '✓ matches the bank: Save records it', recorded: '✓ recorded' }
// An estimated balance says where its figure came from: carried from the month
// before, or, with nothing there to carry, not recorded yet.
const notRecorded = (from) => (from ? `* carried from ${MONTHS_FULL[from.m - 1]}, not recorded` : '* not recorded yet')
const PROBLEM = { unreadable: 'Not understood. Check the figure.', cents: 'Cents go to two places. Check the figure.', unsaved: 'It could not be saved. Close the sheet and try again.' }

// One line on the summary card, in either view: what the accounts held on the
// 1st (every account, savings included) and whether each was recorded.
export function AccountsLine({ accounts, rel, onOpen }) {
  if (!accounts.rows.length) return null
  const n = accounts.toRecord
  const ask = n > 0 && rel <= 0   // a month that has not begun has nothing to record yet
  return (
    <button onClick={onOpen}
      className={`mt-2 flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-left ${ask ? 'bg-amber-400/10' : 'bg-slate-800/60'}`}>
      {/* It sits under After bills, which may leave savings out: this total says it has them in. */}
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-sm text-slate-300">
        <span className="whitespace-nowrap">🏦 Accounts <b className="font-mono text-slate-100">{fmtSigned(accounts.total)}{n ? '*' : ''}</b></span>
        <span className="whitespace-nowrap text-[11px] text-slate-500">with savings</span>
      </span>
      <span className={`shrink-0 text-[11px] font-black ${ask ? 'text-amber-300' : 'text-slate-400'}`}>
        {!n ? '✓ recorded ›' : ask ? `${n} to record ›` : 'carried forward ›'}
      </span>
    </button>
  )
}

// "Balances on the 1st": one field per account, one Save. A figure carried
// forward from last month has a "matches the bank" tick beside it. Save writes
// every typed change and every ticked figure as one batch with one Undo; a
// carried-forward figure neither typed nor ticked stays carried forward and
// nothing is written for it (see planBalancesSave). The sheet closes at once; it
// never waits for the server. `note` is the carried-forward warning, shown
// while any figure is still carried forward.
export function BalancesSheet({ open, onClose, accounts, y, m, note }) {
  const { templates, instances, saveBalances } = useData()
  const [vals, setVals] = useState({})
  const [problems, setProblems] = useState({})
  const [ticked, setTicked] = useState(() => new Set())   // ids of carried-forward figures said to match the bank
  const [restored, setRestored] = useState(false)
  const draftKey = `bal:${y}-${m}`
  const refs = useRef([])
  const seed = useMemo(
    () => Object.fromEntries(accounts.rows.map((i) => [i.id, amountText(i.amount, { signed: true })])),
    [accounts.rows])
  // What a kept draft was typed over: each figure and whether it was carried forward.
  const base = accounts.rows.map((i) => [i.id, i.amount ?? null, !!i.estimated])
  // Fresh figures each time it opens; while open, what is typed stays.
  useEffect(() => {
    if (!open) return
    const { value: d, stale } = takeDraft(draftKey, base)
    setVals(d ? d.vals : seed)
    setTicked(new Set(d ? d.ticked : []))
    setRestored(d ? 'back' : stale ? 'stale' : false)
    setProblems({})
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const kinds = useMemo(() => new Map(templates.map((t) => [t.key, accountKindOf(t)])), [templates])
  const isSavings = (i) => (kinds.get(i.templateKey) || accountKindOf({ name: i.name })) === 'savings'
  // Totals count what Save would store: never a figure it will refuse.
  const figure = (i) => balanceFigure(i, vals[i.id])
  const total = sumCents(accounts.rows.map(figure))
  const savings = accounts.rows.filter(isSavings)
  const dirty = ticked.size > 0 || accounts.rows.some((i) => (vals[i.id] ?? '') !== seed[i.id])
  const tick = (id) => setTicked((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const finish = useKeepDraft(draftKey, !!open, { vals, ticked: [...ticked] }, dirty, base)
  const close = () => { finish(); onClose() }

  const stateOf = (i) => balanceRowState(i, vals[i.id], seed[i.id], ticked.has(i.id))
  const save = () => {
    // A tick, or the carried figure typed again, confirms the figure as it stands.
    const confirmed = new Set(accounts.rows.filter((i) => ['ticked', 'typed'].includes(stateOf(i))).map((i) => i.id))
    const plan = planBalancesSave(accounts.rows, vals, { confirmed })
    if (Object.keys(plan.problems).length) { setProblems(plan.problems); return }
    if (plan.writes.length) {
      try {
        saveBalances(plan.writes)   // a refusal by the server is said on screen (lib/offerWrite.js)
      } catch (e) {
        // Nothing was written (a row went away while the sheet was open): stay open and say so.
        console.error('saving balances failed', e)
        setProblems({ form: 'unsaved' })
        return
      }
    }
    close()
  }

  return (
    <Sheet open={open} onClose={onClose} title="Balances on the 1st" dirty={dirty}>
      <DraftBack show={restored} onStartOver={() => { setVals(seed); setTicked(new Set()); setRestored(false) }} />
      <p className="-mt-2 mb-4 text-xs text-slate-400">{MONTHS_FULL[m - 1]} {y} · what each account held when the month began</p>
      {accounts.rows.map((i, n) => {
        const typed = (vals[i.id] ?? '') !== seed[i.id]
        const canTick = i.estimated && !typed
        const isTicked = canTick && ticked.has(i.id)
        const state = stateOf(i)
        return (
          <div key={i.id} className="mb-3">
            <label className="flex items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-slate-200">{shortName(i.name)}</span>
                <span className={`block text-[11px] ${state === 'carried' ? 'text-amber-400/90' : 'text-emerald-400/80'}`}>
                  {CAPTION[state] ?? notRecorded(carriedFrom(i, instances))}
                  {isSavings(i) && <span className="text-slate-500"> · savings</span>}
                </span>
              </span>
              <input
                ref={(el) => { refs.current[n] = el }}
                value={vals[i.id] ?? ''}
                onChange={(e) => {
                  setVals({ ...vals, [i.id]: e.target.value })
                  if (problems[i.id]) setProblems({ ...problems, [i.id]: undefined })
                }}
                onFocus={(e) => e.target.select()}
                inputMode="decimal" data-sum="" enterKeyHint={n < accounts.rows.length - 1 ? 'next' : 'done'}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return
                  const next = refs.current[n + 1]
                  if (next) next.focus()
                  else e.target.blur()
                }}
                aria-invalid={problems[i.id] ? true : undefined}
                aria-label={`Balance on the 1st: ${shortName(i.name)}`}
                className={`${inputCls} !w-32 shrink-0 text-right font-mono ${problems[i.id] ? '!border-red-500' : ''} ${
                  i.estimated && !typed && !isTicked ? 'italic !text-slate-400' : ''}`}
              />
              {canTick ? (
                <button type="button" role="checkbox" aria-checked={isTicked} onClick={(e) => { e.preventDefault(); tick(i.id) }}
                  aria-label={`${shortName(i.name)}: ${fmtSigned(Number(i.amount) || 0)} matches the bank`}
                  className={`h-11 w-11 shrink-0 rounded-xl border text-lg font-black ${isTicked
                    ? 'border-emerald-500 bg-emerald-500 text-slate-950' : 'border-amber-400/50 text-amber-300'}`}>
                  ✓
                </button>
              ) : <span aria-hidden="true" className="w-11 shrink-0" />}
            </label>
            <SumAnswer text={vals[i.id]} allowNegative />
            {problems[i.id] && <p role="alert" className="mt-1 text-right text-xs font-bold text-red-400">{PROBLEM[problems[i.id]]}</p>}
            {(vals[i.id] ?? '').trim() === '' && <p className="mt-1 text-right text-[11px] text-slate-500">Empty: Save skips this account</p>}
          </div>
        )
      })}
      <div className="flex items-center justify-between border-t border-slate-800 pt-3 text-sm font-bold">
        <span className="text-slate-400">Total</span>
        <span className={`font-mono ${isNegative(total) ? 'text-red-400' : 'text-emerald-400'}`}>{fmtSigned(total)}</span>
      </div>
      {savings.length > 0 && (
        <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
          <span>of which savings</span>
          <span className="font-mono">{fmtSigned(sumCents(savings.map(figure)))}</span>
        </div>
      )}
      <div className="mt-3">{accounts.toRecord > 0 && note}</div>
      <p className="mb-3 mt-2 text-[11px] text-slate-500">
        Tick a starred figure that matches the bank, or type the real one. Save records what you ticked or typed; the rest stay carried forward.
      </p>
      {problems.form && <p role="alert" className="mb-3 text-xs font-bold text-red-400">{PROBLEM[problems.form]}</p>}
      <SheetFooter>
        <div className="flex gap-3">
          <Btn tone="dark" className="flex-1" onClick={close}>Cancel</Btn>
          <Btn className="flex-1" onClick={save}>Save balances</Btn>
        </div>
      </SheetFooter>
    </Sheet>
  )
}
