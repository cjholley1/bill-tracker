import { useMemo } from 'react'
import { useData } from '../lib/DataContext'
import { useTapPaid } from '../lib/tapPaid'
import { opensMonth } from '../lib/calc'
import { unpaidCount } from '../lib/missed'
import { asBill } from '../lib/savings'
import { isActionable } from '../lib/status'
import { MONTHS_FULL } from '../lib/dates'
import { fmtExact } from '../lib/money'
import { BillCard } from './BillCard'
import { SheetUndo } from './MissedSheet'
import { alertShown, alertText } from './MonthTop'
import { Sheet, SheetFooter, Btn } from './ui'

// The rows one of Month's alert chips counts, by month: `open` is { kind, rows } as
// the chip counted them when it was tapped, `live` what it counts now. Like the
// missed sheet, it keeps the rows it opened with, so a row ticked here stays
// (ticked) until Done, and it offers its own Undo for a change made since it
// opened; while the chip shows, the title reads as it does now.
//
// A row of a month that is open is that month's own row: its circle ticks it and
// a tap opens its usual sheet. In the last days of a month the chips also count
// next month's first bills. A bill with no row there yet (next month not opened,
// or opened without it) is stood in by lib/calc nextMonthRows, and is shown
// read-only with a line that says which. Nothing here opens a month or writes.
//
// What each row of the opening shows now: its row, wherever it is; else its
// stand-in, while the chip still counts one; else nothing (deleted here or on
// another device, or a bill that will not be in that month after all). So the
// sheet lists what the chip counts, and a row that comes back (Undo) is listed
// again in its place. A month with nothing listed has no heading.
export function AlertSheet({ open, live, today, onClose, onEdit }) {
  const { instances, contributionKeys, undoAction, retireUndo } = useData()
  const tap = useTapPaid(onEdit)
  // When this opening began: only a change made since then is offered for Undo.
  const openedAt = useMemo(() => (open ? Date.now() : Infinity), [open])
  const byId = useMemo(() => new Map(instances.map((i) => [i.id, i])), [instances])
  const groups = useMemo(() => {
    const out = []
    for (const r of open?.rows ?? []) {
      let g = out.find((x) => x.y === r.year && x.m === r.month)
      if (!g) out.push((g = { y: r.year, m: r.month, rows: [] }))
      g.rows.push(r)
    }
    return out.sort((a, b) => a.y - b.y || a.m - b.m)
  }, [open])
  const shown = useMemo(() => {
    const standIns = new Map(live.filter((r) => !byId.has(r.id)).map((r) => [r.id, r]))
    const opened = new Set(instances.filter(opensMonth).map((i) => `${i.year}-${i.month}`))
    return groups.map((g) => ({ ...g, rows: g.rows.flatMap((r) => {
      const row = byId.get(r.id)
      if (row) return [{ row }]
      const stand = standIns.get(r.id)
      return stand ? [{ stand, monthOpen: opened.has(`${stand.year}-${stand.month}`) }] : []
    }) })).filter((g) => g.rows.length)
  }, [groups, live, byId, instances])
  // The chip's own words while it shows. When it does not (all ticked here, or the
  // day moved on and it counts other rows), the title says what is listed: a row
  // still unpaid keeps it from "All done here". Each row is read as Month reads it
  // for the missed pill (lib/savings asBill: a savings contribution is a bill), and
  // counts as the missed sheet counts one (lib/missed), among the rows that are
  // bills to pay (lib/status: not a refund, not $0). A stand-in is listed only while
  // the chip counts it, so the chip shows then and only rows are counted here.
  const bills = shown.flatMap((g) => g.rows.map(({ row }) => row)).filter(Boolean).map((r) => asBill(r, contributionKeys))
  const unpaid = unpaidCount([{ rows: bills.filter(isActionable) }])
  const title = !open ? '' : alertShown(open.kind, live) ? alertText(open.kind, live)
    : unpaid ? `${unpaid} still unpaid` : 'All done here'
  const anyRow = shown.some((g) => g.rows.some((x) => x.row))
  return (
    <Sheet open={!!open} onClose={onClose} title={title}>
      {anyRow && <p className="-mt-2 mb-3 text-xs text-slate-400">Tick the circle once it's paid. Tap a bill to change it.</p>}
      {shown.map((g) => (
        <div key={`${g.y}-${g.m}`} className="mb-4">
          <div className="mb-2 px-1 text-xs font-black uppercase tracking-widest text-slate-400">{MONTHS_FULL[g.m - 1]} {g.y}</div>
          <div className="space-y-2">
            {g.rows.map(({ row, stand, monthOpen }) => (row
              ? <BillCard key={row.id} inst={row} y={row.year} m={row.month} today={today} onTogglePaid={tap} onOpen={onEdit} />
              : <StandIn key={stand.id} row={stand} monthOpen={monthOpen} />))}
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

// A bill the chip counts that has no row yet: nothing to tick or open. Its month is
// either not opened (its row comes when it is) or opened without it.
function StandIn({ row, monthOpen }) {
  const month = `${MONTHS_FULL[row.month - 1]} ${row.year}`
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3">
      <div className="min-w-0">
        <div className="truncate font-semibold text-slate-200">{row.name}</div>
        <div className="mt-0.5 text-xs text-slate-500">
          {row.dueDay != null ? `Due ${row.dueDay} ${MONTHS_FULL[row.month - 1]}${row.autopay ? ', autopay' : ''}` : ''}
        </div>
        <p className="mt-1 text-pretty text-xs text-slate-400">{monthOpen ? `No row yet in ${month}.` : `It appears in ${month} once that month is opened.`}</p>
      </div>
      <span className="shrink-0 font-mono text-sm font-bold text-slate-200">{fmtExact(row.amount)}</span>
    </div>
  )
}
