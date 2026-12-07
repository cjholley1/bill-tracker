import { useMemo, useState } from 'react'
import { useData } from '../lib/DataContext'
import { useTapPaid } from '../lib/tapPaid'
import { todayParts, cmpMonth } from '../lib/dates'
import { fmt } from '../lib/money'
import { forMonth, billProgress } from '../lib/calc'
import { instanceStatus } from '../lib/status'
import { BillCard } from '../components/BillCard'
import { EditInstanceSheet } from '../components/EditInstanceSheet'
import { Card, Chip, MonthNav } from '../components/ui'

export function Today({ ym, setYm, onEditTemplate }) {
  const { instances } = useData()
  const today = todayParts()
  const { y, m } = ym
  const [editing, setEditing] = useState(null)
  const tap = useTapPaid(setEditing)
  const [showPaid, setShowPaid] = useState(false)

  const monthList = useMemo(() => forMonth(instances, y, m), [instances, y, m])
  const rel = cmpMonth(y, m, today.y, today.m)

  const bills = useMemo(() =>
    monthList.filter((i) => i.type === 'Expense' && i.amount !== 0)
      .sort((a, b) => (a.dueDay ?? 99) - (b.dueDay ?? 99)), [monthList])
  const income = useMemo(() =>
    monthList.filter((i) => i.type === 'Income')
      .sort((a, b) => (a.dueDay ?? 99) - (b.dueDay ?? 99)), [monthList])

  const prog = billProgress(monthList)
  const statuses = useMemo(() => {
    const map = new Map()
    bills.forEach((i) => map.set(i.id, instanceStatus(i, y, m, today)))
    return map
  }, [bills, y, m])

  const overdue = bills.filter((i) => statuses.get(i.id) === 'overdue')
  const dueSoon = bills.filter((i) => statuses.get(i.id) === 'due-soon')
  const bankWatch = bills.filter((i) => ['autopay-soon', 'autopay-late'].includes(statuses.get(i.id)))
  const bankTotal = bankWatch.reduce((s, i) => s + Math.abs(i.amount), 0)

  const unpaid = bills.filter((i) => !i.paid)
  const paidBills = bills.filter((i) => i.paid)
  // the red TODAY line splits unpaid bills into past/future (current month only)
  const before = rel === 0 ? unpaid.filter((i) => (i.dueDay ?? 99) < today.day) : rel < 0 ? unpaid : []
  const after = rel === 0 ? unpaid.filter((i) => (i.dueDay ?? 99) >= today.day) : rel > 0 ? unpaid : []

  const pct = prog.totalAmt ? Math.round((prog.paidAmt / prog.totalAmt) * 100) : 0

  return (
    <div className="mx-auto max-w-xl px-4 pt-4 pb-nav">
      <MonthNav y={y} m={m} onChange={(ny, nm) => setYm({ y: ny, m: nm })} today={today} />

      <Card className="mt-4 p-4">
        <div className="flex items-end justify-between">
          <div>
            <div className="text-3xl font-black text-slate-100">{fmt(prog.remainingAmt)}</div>
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500">left to pay this month</div>
          </div>
          <div className="text-right">
            <div className="text-lg font-bold text-emerald-400">{prog.paidCount}/{prog.count}</div>
            <div className="text-xs text-slate-500">bills paid</div>
          </div>
        </div>
        <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-800">
          <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
        </div>
        {(overdue.length > 0 || dueSoon.length > 0 || bankTotal > 0) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {overdue.length > 0 && <Chip tone="red">⚠️ {overdue.length} OVERDUE</Chip>}
            {dueSoon.length > 0 && <Chip tone="amber">🔔 {dueSoon.length} DUE SOON</Chip>}
            {bankTotal > 0 && <Chip tone="blue">🏦 {fmt(bankTotal)} debits ≤3 days</Chip>}
          </div>
        )}
      </Card>

      <div className="mt-4 space-y-2">
        {overdue.length > 0 && (
          <>
            <div className="pt-1 text-xs font-black uppercase tracking-widest text-red-400">Needs attention</div>
            {overdue.map((i) => (
              <BillCard key={i.id} inst={i} y={y} m={m} today={today} onTogglePaid={tap} onOpen={setEditing} />
            ))}
          </>
        )}

        {before.filter((i) => statuses.get(i.id) !== 'overdue').length > 0 && (
          <>
            <div className="pt-2 text-xs font-black uppercase tracking-widest text-slate-500">Earlier this month</div>
            {before.filter((i) => statuses.get(i.id) !== 'overdue').map((i) => (
              <BillCard key={i.id} inst={i} y={y} m={m} today={today} onTogglePaid={tap} onOpen={setEditing} />
            ))}
          </>
        )}

        {rel === 0 && (
          <div className="flex items-center gap-3 py-2">
            <div className="h-0.5 flex-1 rounded bg-red-500" />
            <div className="text-xs font-black tracking-widest text-red-400">
              TODAY · {new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()}
            </div>
            <div className="h-0.5 flex-1 rounded bg-red-500" />
          </div>
        )}

        {after.length > 0 ? (
          after.map((i) => (
            <BillCard key={i.id} inst={i} y={y} m={m} today={today} onTogglePaid={tap} onOpen={setEditing} />
          ))
        ) : unpaid.length === 0 && bills.length > 0 ? (
          <Card className="p-6 text-center">
            <div className="text-3xl">🎉</div>
            <div className="mt-1 font-bold text-emerald-400">Everything is paid!</div>
          </Card>
        ) : null}

        {income.length > 0 && (
          <>
            <div className="pt-3 text-xs font-black uppercase tracking-widest text-emerald-500">💰 Income</div>
            {income.map((i) => (
              <BillCard key={i.id} inst={i} y={y} m={m} today={today} onTogglePaid={tap} onOpen={setEditing} compact />
            ))}
          </>
        )}

        {paidBills.length > 0 && (
          <>
            <button onClick={() => setShowPaid(!showPaid)} className="w-full pt-3 text-left text-xs font-black uppercase tracking-widest text-slate-500">
              ✅ Paid ({paidBills.length}) {showPaid ? '▾' : '▸'}
            </button>
            {showPaid && paidBills.map((i) => (
              <BillCard key={i.id} inst={i} y={y} m={m} today={today} onTogglePaid={tap} onOpen={setEditing} compact />
            ))}
          </>
        )}
      </div>

      <EditInstanceSheet inst={editing} onClose={() => setEditing(null)} onEditTemplate={onEditTemplate} />
    </div>
  )
}
