import { useEffect, useMemo, useRef, useState } from 'react'
import { useData } from '../lib/DataContext'
import { useTapPaid } from '../lib/tapPaid'
import { EditInstanceSheet } from '../components/EditInstanceSheet'
import { todayParts, MONTHS, addMonths } from '../lib/dates'
import { Card } from '../components/ui'
import { asBill } from '../lib/savings'
import { marksOf, cardIn, withCards } from '../lib/paidWith'
import { AHEAD_MONTHS, canOpen, newRow } from '../lib/materialize'
import { unopenedSlots } from '../lib/payAhead'
import { cellTotal, aheadTotal, figure, toneOf, markOf, shownOf, averageText, cellLabel } from '../lib/matrixCells'
import { MatrixPanel } from './MatrixPanel'

// One row per bill for the year, a cell per month. A cell holds every stored
// row of that bill in that month (`rows`, each the stored row a tap writes to
// beside the bill reading of it), and, given `ahead`, the rows opening a month
// nobody has opened would add (`ahead`, each with the bill and its slot).
//
// The marked savings contribution has a row like any bill: every payment into
// savings in a month is in its cell, an extra one beside the regular one too
// (the owner's pick), each counted like a bill's row. Money coming back out
// of savings is not on it (asBill leaves it a transfer), and other transfers
// stay off. A one-off with no bill is a line of its own, keyed by its id.
//
// `cardNow(key)` names the card a bill is on this month (lib/paidWith.js), for
// the mark on its name; each row says what its own month was (onCard).
// `ahead` is { templates, today, amountOf }: amountOf(t) is the figure a new
// row of bill t takes (DataContext effectiveAmount). Those rows are read
// through the card marks as stored rows are, so a month not opened yet of a
// bill on a card reads as on the card.
export function matrixRows(instances, year, showIncome, contributionKeys = new Set(), cardNow = () => null, ahead = null) {
  const shown = (bill) => (bill.type === 'Expense' || (showIncome && bill.type === 'Income')) && bill.amount !== 0
  const byBill = new Map()
  const cellOf = (key, bill, month) => {
    if (!byBill.has(key)) {
      byBill.set(key, { key, name: bill.name, dueDay: bill.dueDay ?? 99, type: bill.type, cells: {},
        card: (bill.templateKey != null && cardNow(bill.templateKey)) || null })
    }
    const cells = byBill.get(key).cells
    return (cells[month] ??= { rows: [], ahead: [] })
  }
  for (const row of instances) {
    if (row.year !== year) continue
    const bill = asBill(row, contributionKeys)
    if (!shown(bill)) continue
    cellOf(bill.templateKey ?? bill.id, bill, bill.month).rows.push({ row, bill })
  }
  if (ahead) {
    const { templates, today, amountOf } = ahead
    const months = MONTHS.map((_, k) => k + 1).filter((m) => canOpen(year, m, today))
    const ids = new Set(instances.map((r) => r.id))
    const hasId = (id) => ids.has(id)
    for (const m of months) {
      const monthRows = instances.filter((r) => r.year === year && r.month === m)
      const made = templates.flatMap((t) => unopenedSlots(t, year, m, monthRows, hasId, today)
        .map((slot) => ({ t, slot, row: { id: slot.id, ...newRow(t, year, m, slot.occ, slot.idSeq, amountOf(t), false) } })))
      const read = withCards(made.map((e) => e.row), templates, instances)
      made.forEach(({ t, slot }, k) => {
        const bill = asBill(read[k], contributionKeys)
        if (shown(bill)) cellOf(t.key, bill, m).ahead.push({ t, slot, bill })
      })
    }
  }
  const byDay = (a, b) => (a.bill.dueDay ?? 99) - (b.bill.dueDay ?? 99) || String(a.bill.id).localeCompare(String(b.bill.id))
  for (const r of byBill.values()) for (const c of Object.values(r.cells)) { c.rows.sort(byDay); c.ahead.sort(byDay) }
  return [...byBill.values()].sort((a, b) => a.dueDay - b.dueDay || a.name.localeCompare(b.name))
}

// Part paid: a small disc filled for the share of the month's rows that are
// paid, in the cell's own colour; read out as "2 of 3 paid".
export const partPaid = (paid, n) => (
  <span role="img" aria-label={`${paid} of ${n} paid`} title={`${paid} of ${n} paid`}
    className="mr-0.5 inline-block h-2.5 w-2.5 rounded-full border-[1.5px] border-current align-[-1px]"
    style={{ background: `conic-gradient(currentColor 0 ${Math.round((100 * paid) / n)}%, transparent 0)` }} />
)
// ✓ all paid, · none, the disc for some.
const markFor = (entries) => {
  const mark = markOf(entries)
  return mark === '◑' ? partPaid(entries.filter((e) => e.bill.paid).length, entries.length) : mark
}

// Room for the grid: from where it starts down to the bottom bar, less the key
// under it, so the key is never under the bar. Measured in the browser;
// elsewhere (and before it is measured) the class's fixed allowance stands.
function useFitHeight(scroller, key, deps) {
  const [height, setHeight] = useState(null)
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const fit = () => {
      const s = scroller.current, k = key.current
      if (!s || !k) return
      const bar = document.querySelector('nav[aria-label="Main"]')
      const bottom = bar ? bar.getBoundingClientRect().top : window.innerHeight
      const card = s.parentElement.getBoundingClientRect().bottom - s.getBoundingClientRect().bottom
      const below = k.getBoundingClientRect().height + card + 8 + 8   // the key, the card's edge, two gaps
      setHeight(Math.max(180, Math.floor(bottom - (s.getBoundingClientRect().top + window.scrollY) - below)))
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, deps)
  return height
}

const AHEAD_CLS = 'rounded-md border border-dashed px-1 py-0.5 font-mono italic'

// The year list: every year with rows, and every year a month may still be opened in.
function yearsOf(instances, today, ahead) {
  const ys = new Set(instances.map((i) => i.year))
  if (ahead) {
    const last = addMonths(today.y, today.m, AHEAD_MONTHS).y
    for (let y = today.y; y <= last; y++) ys.add(y)
  }
  return [...ys].sort((a, b) => b - a)
}

// The beloved Excel view: bills down, months across. The month labels and the
// bill names stay in view while the grid scrolls either way. A tap opens the
// cell: every row it holds with its own tick, and paying ahead a month nobody
// has opened.
export function Matrix() {
  const { instances, templates, payAhead, effectiveAmount, contributionKeys } = useData()
  const today = todayParts()
  const [year, setYear] = useState(today.y)
  const [showIncome, setShowIncome] = useState(false)
  const [panel, setPanel] = useState(null)     // { key, m }: the cell whose panel is open
  const [editing, setEditing] = useState(null) // a row whose Mark paid opened its sheet (lib/tapPaid)
  const tap = useTapPaid(setEditing)
  const scroller = useRef(null)
  const key = useRef(null)

  const ahead = useMemo(() => (templates && effectiveAmount ? { templates, today, amountOf: effectiveAmount } : null),
    [templates, effectiveAmount, today.y, today.m, today.day])
  const marks = useMemo(() => marksOf(templates || [], instances), [templates, instances])
  const years = useMemo(() => yearsOf(instances, today, ahead), [instances, ahead])
  const rows = useMemo(() => matrixRows(instances, year, showIncome, contributionKeys,
    (k) => cardIn(marks, k, today.y, today.m)?.name, ahead),
  [instances, year, showIncome, contributionKeys, marks, today.y, today.m, ahead])
  const anyOnCard = rows.some((r) => Object.values(r.cells).some((c) =>
    c.rows.some((e) => e.bill.onCard) || c.ahead.some((e) => e.bill.onCard)))
  const anyCardNow = rows.some((r) => r.card)
  const fitHeight = useFitHeight(scroller, key, [showIncome, year, anyOnCard, anyCardNow])

  const openRow = panel && rows.find((r) => r.key === panel.key)
  const count = (n) => (n > 1 ? <sup className="ml-0.5 text-[9px] font-black text-slate-400">×{n}</sup> : null)

  const drawCell = (r, m) => {
    const cell = r.cells[m]
    const open = panel?.key === r.key && panel.m === m ? ' ring-2 ring-sky-400' : ''
    const n = shownOf(cell).length
    // A month nobody has opened: what opening it would add, dashed (violet on a card).
    const kids = cell.rows.length
      ? <>{markFor(cell.rows)}{figure(cellTotal(cell), r.type)}{count(n)}</>
      : <><span className={`${AHEAD_CLS} ${cell.ahead.some((e) => e.bill.onCard) ? 'border-violet-800 text-violet-400/80' : 'border-slate-700 text-slate-500'}`}>
        {figure(aheadTotal(cell), cell.ahead[0].bill.type)}</span>{count(n)}</>
    return (
      <button onClick={() => setPanel({ key: r.key, m })} aria-label={cellLabel(r.name, m, year, cell, r.type, today)}
        className={`min-h-8 min-w-[3rem] rounded-md px-1 py-0.5 font-mono ${cell.rows.length ? toneOf(cell.rows, today) : ''} active:bg-slate-800${open}`}>
        {kids}
      </button>
    )
  }

  return (
    <div className="px-3 pt-4 pb-nav">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-1">
        <h1 className="text-xl font-extrabold text-slate-100">🗓️ Matrix</h1>
        <div className="flex items-center gap-2">
          <button onClick={() => setShowIncome(!showIncome)}
            className={`rounded-xl px-3 py-2 text-xs font-bold ${showIncome ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-400'}`}>
            💰 Income
          </button>
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}
            className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm font-bold text-slate-100">
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>

      <Card className="mx-auto mt-3 max-w-5xl overflow-hidden">
        {/* One scroller both ways, so the header row and the name column can stay put. */}
        <div ref={scroller} style={fitHeight ? { maxHeight: fitHeight } : undefined}
          className="max-h-[calc(100dvh-16rem)] overflow-auto overscroll-contain no-scrollbar">
          <table className="w-full border-separate border-spacing-0 text-xs">
            <thead>
              <tr className="align-bottom">
                <th className="sticky left-0 top-0 z-30 border-b border-slate-800 bg-slate-900 px-2 py-2 text-left font-black text-slate-400">BILL</th>
                {MONTHS.map((mo, i) => (
                  <th key={mo} className={`sticky top-0 z-20 border-b border-slate-800 bg-slate-900 px-1.5 py-2 font-black ${year === today.y && i + 1 === today.m ? 'text-emerald-400' : 'text-slate-500'}`}>
                    {mo}
                  </th>
                ))}
                <th className="sticky top-0 z-20 border-b border-slate-800 bg-slate-900 px-2 py-2 font-black text-slate-500">AVG</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="align-middle">
                  <td className="sticky left-0 z-10 w-[7.5rem] min-w-[7.5rem] max-w-[7.5rem] border-b border-slate-800/60 bg-slate-900 px-2 py-1.5 font-semibold leading-tight text-slate-300">
                    <span className="line-clamp-2 break-words">{r.card && <span title={`On ${r.card}`}>💳 </span>}{r.name}</span>
                  </td>
                  {MONTHS.map((_, idx) => (r.cells[idx + 1]
                    ? <td key={idx} className="border-b border-slate-800/60 px-1 py-1 text-center">{drawCell(r, idx + 1)}</td>
                    : <td key={idx} className="border-b border-slate-800/60 px-1.5 py-1.5 text-center text-slate-700">·</td>))}
                  <td className="border-b border-slate-800/60 px-2 py-1.5 text-center font-mono font-bold text-slate-400">{averageText(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <p ref={key} className="mx-auto mt-2 max-w-5xl px-1 text-[11px] leading-snug text-slate-400">
        Tap a cell to see it and tick it paid. Green ✓ paid · {partPaid(1, 2)}part paid · red unpaid past due · blue autopay
        {anyOnCard ? ' · violet: on a card that month' : ''}{anyCardNow ? ' · 💳 on a card now' : ''}
        {' '}· + money back · ×2 two rows in the month · dashed: a month not opened yet, tap to pay ahead.
      </p>

      <MatrixPanel open={!!openRow} row={openRow} m={panel?.m} year={year}
        onTick={(e) => tap(e.row, !e.bill.paid)}
        onPayAhead={(t, months) => payAhead(t, months).then(() => setPanel(null))}
        onClose={() => setPanel(null)} />
      <EditInstanceSheet inst={editing} onClose={() => setEditing(null)} />
    </div>
  )
}
