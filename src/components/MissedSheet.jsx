import { useEffect, useMemo, useState } from 'react'
import { useData } from '../lib/DataContext'
import { useTapPaid } from '../lib/tapPaid'
import { MONTHS_FULL } from '../lib/dates'
import { fmtExact } from '../lib/money'
import { missedGroups, unpaidCount } from '../lib/missed'
import { BillCard } from './BillCard'
import { Sheet, SheetFooter, Btn } from './ui'

// Every unpaid bill from earlier months, by month, each with its pay circle.
// The sheet keeps the rows it opened with, so a ticked bill stays (ticked)
// until Done and a wrong tick can be undone right there. Tapping a bill opens
// its usual sheet over this one; "open month" goes to that month.
//
// The app's Undo bar sits under any open sheet, so this sheet offers the same
// Undo itself, in its footer, for whatever was changed since it opened.
export function MissedSheet({ ids, today, onClose, onEdit, onOpenMonth }) {
  const { instances, undoAction, retireUndo } = useData()
  const tap = useTapPaid(onEdit)
  // When this opening began: only a change made since then is offered for Undo.
  const openedAt = useMemo(() => (ids ? Date.now() : Infinity), [ids])
  const groups = useMemo(() => missedGroups(ids, instances), [ids, instances])
  const left = unpaidCount(groups)
  return (
    <Sheet open={!!ids} onClose={onClose}
      title={left ? `${left} unpaid from earlier months` : 'All caught up'}>
      <p className="-mt-2 mb-3 text-xs text-slate-400">Tick the circle once it's paid. Tap a bill to change it.</p>
      {groups.map((g) => (
        <div key={`${g.y}-${g.m}`} className="mb-4">
          <div className="mb-2 flex items-center justify-between gap-2 px-1">
            <span className="text-xs font-black uppercase tracking-widest text-slate-400">
              {MONTHS_FULL[g.m - 1]} {g.y}{g.due ? ` · ${fmtExact(g.due)}` : ' · paid'}
            </span>
            <button onClick={() => onOpenMonth(g.y, g.m)} className="min-h-9 shrink-0 text-xs font-bold text-sky-400">
              open month ›
            </button>
          </div>
          <div className="space-y-2">
            {g.rows.map((i) => (
              <BillCard key={i.id} inst={i} y={i.year} m={i.month} today={today} onTogglePaid={tap} onOpen={onEdit} />
            ))}
          </div>
        </div>
      ))}
      <SheetFooter>
        {undoAction && undoAction.at >= openedAt && <SheetUndo action={undoAction} retireUndo={retireUndo} />}
        <Btn tone="dark" className="w-full" onClick={onClose}>Done</Btn>
      </SheetFooter>
    </Sheet>
  )
}

// The last change made from this sheet, and its Undo: the same action the
// app's Undo bar holds, so undoing here retires the bar too. Once the undo is
// done it retires that action only: a change made meanwhile keeps its Undo.
// An undo that fails retires nothing, so it can be tried again.
export async function undoThenRetire(action, retireUndo) {
  await action.undo()
  retireUndo(action)
}

export function SheetUndo({ action, retireUndo }) {
  const [phase, setPhase] = useState('idle')   // idle | busy | error
  useEffect(() => setPhase('idle'), [action])
  const run = async () => {
    if (phase === 'busy') return
    setPhase('busy')
    try {
      await undoThenRetire(action, retireUndo)
    } catch (e) {
      console.error('undo failed', e)
      setPhase('error')
    }
  }
  return (
    <div role="status" className="mb-3 flex items-center justify-between gap-3 rounded-xl bg-slate-800 px-4 py-2">
      <span className={`min-w-0 truncate text-sm font-bold ${phase === 'error' ? 'text-red-400' : 'text-slate-200'}`}>
        {phase === 'error' ? "Couldn't undo. Tap to retry" : phase === 'busy' ? 'Undoing…' : action.label}
      </span>
      <button onClick={run} disabled={phase === 'busy'}
        className="min-h-10 shrink-0 rounded-lg bg-emerald-500 px-4 text-sm font-black uppercase tracking-wide text-slate-950 disabled:opacity-50">
        Undo
      </button>
    </div>
  )
}
