import { useMemo, useState } from 'react'
import { useData } from '../lib/DataContext'
import { todayParts, MONTHS, cmpMonth } from '../lib/dates'
import { fmt } from '../lib/money'
import { isNoBillRefund } from '../lib/status'
import { Card } from '../components/ui'
import { asBill } from '../lib/savings'
import { marksOf, cardIn } from '../lib/paidWith'

// One row per bill for the year, a cell per month. The marked savings contribution
// has a row like any bill: a month's payment into savings is a cell, money coming
// back out is not. Other transfers stay off. Each cell keeps the stored row (`row`,
// what a tap writes to) beside the bill reading of it (`bill`, what it shows).
// A one-off with no bill is a line of its own, keyed by its id. On the
// contribution row a month's cell is its regular row: an extra one-off beside it
// never takes the cell, what a tap ticks, or the average. (Other bills with
// several rows in a month are shown as they always were.) `cardNow` names the
// card a bill is on this month (lib/paidWith.js), for the mark on its name; each
// cell says what its own month was.
export function matrixRows(instances, year, showIncome, contributionKeys = new Set(), cardNow = () => null) {
  const list = instances.filter((i) => i.year === year)
    .map((row) => ({ row, bill: asBill(row, contributionKeys) }))
    .filter(({ bill }) => (bill.type === 'Expense' || (showIncome && bill.type === 'Income')) && bill.amount !== 0)
  const byBill = new Map()
  for (const c of list) {
    const i = c.bill
    if (c.row.adhoc && contributionKeys.has(i.templateKey)) continue
    const key = i.templateKey ?? i.id
    if (!byBill.has(key)) {
      byBill.set(key, { key, name: i.name, dueDay: i.dueDay ?? 99, type: i.type, cells: {},
        card: (i.templateKey != null && cardNow(i.templateKey)) || null })
    }
    byBill.get(key).cells[i.month] = c
  }
  return [...byBill.values()].sort((a, b) => a.dueDay - b.dueDay || a.name.localeCompare(b.name))
}

// The beloved Excel view: bills down, months across, tap a cell to toggle paid.
export function Matrix() {
  const { instances, templates, setPaid, contributionKeys } = useData()
  const today = todayParts()
  const years = useMemo(() =>
    [...new Set(instances.map((i) => i.year))].sort((a, b) => b - a), [instances])
  const [year, setYear] = useState(today.y)
  const [showIncome, setShowIncome] = useState(false)

  const marks = useMemo(() => marksOf(templates || [], instances), [templates, instances])
  const rows = useMemo(() => matrixRows(instances, year, showIncome, contributionKeys,
    (k) => cardIn(marks, k, today.y, today.m)?.name),
  [instances, year, showIncome, contributionKeys, marks, today.y, today.m])

  const yearAvg = (r) => {
    const vals = Object.values(r.cells).map(({ bill }) => Math.abs(bill.amount)).filter((v) => v > 0)
    return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0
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
        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800">
                <th className="sticky left-0 z-10 bg-slate-900 px-2 py-2 text-left font-black text-slate-400">BILL</th>
                {MONTHS.map((mo, i) => (
                  <th key={mo} className={`px-1.5 py-2 font-black ${year === today.y && i + 1 === today.m ? 'text-emerald-400' : 'text-slate-500'}`}>
                    {mo}
                  </th>
                ))}
                <th className="px-2 py-2 font-black text-slate-500">AVG</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-b border-slate-800/60">
                  <td className="sticky left-0 z-10 max-w-[110px] truncate bg-slate-900 px-2 py-1.5 font-semibold text-slate-300">
                    {r.card && <span title={`On ${r.card}`}>💳 </span>}{r.name}
                  </td>
                  {MONTHS.map((_, idx) => {
                    const i = r.cells[idx + 1]?.bill
                    if (!i) return <td key={idx} className="px-1.5 py-1.5 text-center text-slate-700">·</td>
                    const past = cmpMonth(i.year, i.month, today.y, today.m) < 0 ||
                      (cmpMonth(i.year, i.month, today.y, today.m) === 0 && (i.dueDay ?? 99) < today.day)
                    // A refund added with no bill is money back, drawn as income is and
                    // with its sign, never as a late bill. Credits against a bill as ever.
                    const back = isNoBillRefund(i)
                    // A bill on a card is never a late payment from the bank.
                    const cls = i.paid
                      ? 'text-emerald-400'
                      : i.onCard ? 'text-violet-400'
                      : i.type === 'Income' || back ? 'text-slate-500'
                      : past ? (i.autopay ? 'text-sky-400' : 'text-red-400 font-bold') : 'text-slate-400'
                    return (
                      <td key={idx} className="px-1 py-1 text-center">
                        <button onClick={() => setPaid(r.cells[idx + 1].row, !i.paid)} className={`rounded-md px-1 py-0.5 font-mono ${cls} active:bg-slate-800`}>
                          {i.paid ? '✓' : '·'}{back ? '+' : ''}{Math.round(Math.abs(i.amount))}
                        </button>
                      </td>
                    )
                  })}
                  <td className="px-2 py-1.5 text-center font-mono font-bold text-slate-400">{fmt(yearAvg(r))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="mx-auto mt-2 max-w-5xl px-1 text-[10px] text-slate-600">
        Tap any cell to toggle paid. Green ✓ paid · red unpaid past due · blue autopay{rows.some((r) => Object.values(r.cells).some(({ bill }) => bill.onCard)) ? ' · violet: on a card that month' : ''}{rows.some((r) => r.card) ? ' · 💳 on a card now' : ''} · scroll sideways for the full year.
      </p>
    </div>
  )
}
