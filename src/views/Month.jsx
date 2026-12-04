import { useEffect, useMemo, useState } from 'react'
import { useData } from '../lib/DataContext'
import { useToday } from '../lib/useToday'
import { cmpMonth, addMonths, MONTHS_FULL, MONTHS } from '../lib/dates'
import { fmt, fmtSigned, fmtExact, isNegative, sumCents, parseAmount, amountProblem, amountText } from '../lib/money'
import { forMonth, monthTotals, billProgress, missedBills, nextMonthRows } from '../lib/calc'
import { displayStatus, CATEGORY_ORDER, CATEGORY_EMOJI, GROUP_CATEGORIES } from '../lib/status'
import { occurrencesIn, nextDueAfter } from '../lib/frequency'
import { BillCard, NotDueCard } from '../components/BillCard'
import { EditInstanceSheet } from '../components/EditInstanceSheet'
import { Card, Chip, MonthNav, AmountEditor } from '../components/ui'

const VIEW_KEY = 'bt.monthView'

export function Month({ ym, setYm, onEditTemplate, onNeedsReview }) {
  const { instances, templates, setPaid, updateInstance, needsReview, effectiveAmount } = useData()
  const today = useToday()
  const { y, m } = ym
  const [editing, setEditing] = useState(null)
  const [view, setView] = useState(() => localStorage.getItem(VIEW_KEY) || 'sequential')
  const [showNotDue, setShowNotDue] = useState(false)

  useEffect(() => { localStorage.setItem(VIEW_KEY, view) }, [view])

  const monthList = useMemo(() => forMonth(instances, y, m), [instances, y, m])
  const totals = monthTotals(monthList.filter((i) => i.category !== 'Transfer'))
  const prog = billProgress(monthList)
  const rel = cmpMonth(y, m, today.y, today.m)
  const isCurrent = rel === 0

  const missed = useMemo(() => missedBills(instances, today), [instances, today])
  const missedTotal = sumCents(missed.map((i) => Math.abs(i.amount)))

  const statuses = useMemo(() => {
    const map = new Map()
    for (const i of monthList) map.set(i.id, displayStatus(i, y, m, today))
    return map
  }, [monthList, y, m, today])

  // On the current month the last days see the first days of the next one: its
  // bills due within 3 days count in the due-soon chip and the bank total, whether
  // or not that month has been opened (see nextMonthRows). Read-only.
  const ahead = useMemo(() => {
    if (!isCurrent) return []
    const next = addMonths(today.y, today.m, 1)
    return nextMonthRows(instances, templates, today, effectiveAmount)
      .map((i) => ({ i, s: displayStatus(i, next.y, next.m, today) }))
  }, [isCurrent, instances, templates, today, effectiveAmount])

  const alerts = useMemo(() => {
    const of = (s) => monthList.filter((i) => statuses.get(i.id) === s)
    const aheadOf = (s) => ahead.filter((a) => a.s === s).map((a) => a.i)
    return {
      overdue: of('overdue'), dueSoon: [...of('due-soon'), ...aheadOf('due-soon')],
      // only debits actually coming up; a date that already passed is not "within 3 days"
      bankTotal: sumCents([...of('autopay-soon'), ...aheadOf('autopay-soon')].map((i) => Math.abs(i.amount))),
      confirm: of('autopay-late'),
    }
  }, [monthList, statuses, ahead])

  // Bills the schedule says aren't due this month -- the old spreadsheet's
  // green $0 fill-forward cells, kept visible so nothing feels lost.
  const notDue = useMemo(() => {
    const present = new Set(monthList.map((i) => i.templateKey))
    return templates
      .filter((t) => t.active && t.type !== 'Balance' && t.frequency && t.frequency !== 'monthly')
      .filter((t) => !present.has(t.key) && occurrencesIn(t, y, m).length === 0)
      .map((t) => ({ t, next: nextDueAfter(t, y, m) }))
  }, [templates, monthList, y, m])

  const pct = prog.totalAmt ? Math.round((prog.paidAmt / prog.totalAmt) * 100) : 0

  return (
    <div className="mx-auto max-w-xl px-4 pt-4 pb-nav">
      <MonthNav y={y} m={m} onChange={(ny, nm) => setYm({ y: ny, m: nm })} today={today} />

      {missed.length > 0 && (
        <button
          onClick={() => setYm({ y: missed[0].year, m: missed[0].month })}
          className="mt-3 flex w-full items-center gap-3 rounded-2xl border border-red-500/50 bg-red-500/10 px-4 py-3 text-left"
        >
          <span className="text-2xl">⚠️</span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-black text-red-400">
              {missed.length} unpaid {missed.length === 1 ? 'bill' : 'bills'} from earlier months
            </span>
            <span className="block truncate text-xs text-red-300/80">
              {fmtExact(missedTotal)} · {missed.slice(0, 2).map((i) => `${i.name} (${MONTHS[i.month - 1]})`).join(', ')}
              {missed.length > 2 ? ` +${missed.length - 2} more` : ''}
            </span>
          </span>
          <span className="text-red-400">›</span>
        </button>
      )}

      {needsReview.length > 0 && isCurrent && (
        <button
          onClick={() => onNeedsReview?.()}
          className="mt-3 flex w-full items-center gap-3 rounded-2xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-left"
        >
          <span className="text-2xl">✏️</span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-black text-amber-300">
              {needsReview.length} {needsReview.length === 1 ? 'bill needs' : 'bills need'} an amount
            </span>
            <span className="block truncate text-xs text-amber-200/70">
              {needsReview.slice(0, 3).map((t) => t.name).join(', ')}
              {needsReview.length > 3 ? ` +${needsReview.length - 3} more` : ''}
            </span>
          </span>
          <span className="text-amber-300">›</span>
        </button>
      )}

      <Card className="mt-3 p-4">
        <div className="flex items-end justify-between">
          <div>
            <div className="text-3xl font-black text-slate-100">{fmtExact(prog.remainingAmt)}</div>
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
              {rel < 0 ? 'was left unpaid' : 'left to pay this month'}
            </div>
          </div>
          <div className="text-right">
            <div className="text-lg font-bold text-emerald-400">{prog.paidCount}/{prog.count}</div>
            <div className="text-xs text-slate-500">bills paid</div>
          </div>
        </div>
        <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-800">
          <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
        </div>
        {(alerts.overdue.length > 0 || alerts.dueSoon.length > 0 || alerts.bankTotal > 0 || alerts.confirm.length > 0) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {alerts.overdue.length > 0 && <Chip tone="red">⚠️ {alerts.overdue.length} OVERDUE</Chip>}
            {alerts.dueSoon.length > 0 && <Chip tone="amber">🔔 {alerts.dueSoon.length} DUE SOON</Chip>}
            {alerts.bankTotal > 0 && <Chip tone="blue">🏦 {fmt(alerts.bankTotal)} debits ≤3 days</Chip>}
            {alerts.confirm.length > 0 && <Chip tone="amber">❓ {alerts.confirm.length} AUTOPAY TO CONFIRM</Chip>}
          </div>
        )}
        <div className="mt-3 grid grid-cols-3 border-t border-slate-800 pt-3 text-center">
          <div>
            <div className="font-mono text-sm font-bold text-emerald-400">{fmt(totals.income)}</div>
            <div className="text-[10px] font-bold uppercase text-slate-500">Income</div>
          </div>
          <div>
            <div className="font-mono text-sm font-bold text-red-400">{fmt(totals.expense)}</div>
            <div className="text-[10px] font-bold uppercase text-slate-500">Expenses</div>
          </div>
          <div>
            <div className={`font-mono text-sm font-bold ${isNegative(totals.net) ? 'text-red-400' : 'text-emerald-400'}`}>
              {fmtSigned(totals.net)}
            </div>
            <div className="text-[10px] font-bold uppercase text-slate-500">Net this month</div>
          </div>
        </div>
      </Card>

      <div className="mt-4 flex gap-1 rounded-xl bg-slate-800 p-1">
        {[['sequential', '📅 Sequential'], ['grouped', '🗂️ Grouped']].map(([k, label]) => (
          <button key={k} onClick={() => setView(k)}
            className={`flex-1 rounded-lg py-2.5 text-sm font-bold transition ${
              view === k ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'}`}>
            {label}
          </button>
        ))}
      </div>

      {view === 'sequential'
        ? <Sequential list={monthList} y={y} m={m} today={today} isCurrent={isCurrent}
            setPaid={setPaid} onOpen={setEditing} />
        : <Grouped list={monthList} y={y} m={m} today={today}
            setPaid={setPaid} onOpen={setEditing} updateInstance={updateInstance} />}

      {notDue.length > 0 && (
        <div className="mt-5">
          <button onClick={() => setShowNotDue(!showNotDue)}
            className="w-full px-1 text-left text-xs font-black uppercase tracking-widest text-slate-500">
            Not due this month ({notDue.length}) {showNotDue ? '▾' : '▸'}
          </button>
          {showNotDue && (
            <div className="mt-2 space-y-2">
              {notDue.map(({ t, next }) => (
                <NotDueCard key={t.key} template={t} next={next} onOpen={() => onEditTemplate?.(t.key)} />
              ))}
            </div>
          )}
        </div>
      )}

      <EditInstanceSheet inst={editing} onClose={() => setEditing(null)} onEditTemplate={onEditTemplate} />
    </div>
  )
}

// ---------------------------------------------------------------- sequential
function Sequential({ list, y, m, today, isCurrent, setPaid, onOpen }) {
  const { dated, undated } = useMemo(() => {
    const rows = list.filter((i) => i.type !== 'Balance' && i.amount !== 0)
    return {
      dated: rows.filter((i) => i.dueDay != null).sort((a, b) => a.dueDay - b.dueDay || a.name.localeCompare(b.name)),
      undated: rows.filter((i) => i.dueDay == null).sort((a, b) => a.name.localeCompare(b.name)),
    }
  }, [list])

  if (!dated.length && !undated.length) {
    return (
      <Card className="mt-4 p-6 text-center">
        <div className="text-3xl">🗓️</div>
        <div className="mt-1 font-bold text-slate-400">Nothing scheduled this month</div>
      </Card>
    )
  }

  // The traveling red line: everything before today's date, then the line, then
  // the rest of the month. Only meaningful while viewing the current month.
  const before = isCurrent ? dated.filter((i) => i.dueDay < today.day) : dated
  const after = isCurrent ? dated.filter((i) => i.dueDay >= today.day) : []

  return (
    <div className="mt-4 space-y-2">
      {before.map((i) => (
        <BillCard key={i.id} inst={i} y={y} m={m} today={today} onTogglePaid={setPaid} onOpen={onOpen} />
      ))}

      {isCurrent && (
        <div className="flex items-center gap-3 py-2">
          <div className="h-0.5 flex-1 rounded bg-red-500" />
          <div className="whitespace-nowrap text-xs font-black tracking-widest text-red-400">
            TODAY · {MONTHS[today.m - 1]} {today.day}
          </div>
          <div className="h-0.5 flex-1 rounded bg-red-500" />
        </div>
      )}

      {after.map((i) => (
        <BillCard key={i.id} inst={i} y={y} m={m} today={today} onTogglePaid={setPaid} onOpen={onOpen} />
      ))}

      {undated.length > 0 && (
        <>
          <div className="pt-3 text-xs font-black uppercase tracking-widest text-slate-500">Anytime this month</div>
          {undated.map((i) => (
            <BillCard key={i.id} inst={i} y={y} m={m} today={today} onTogglePaid={setPaid} onOpen={onOpen} compact />
          ))}
        </>
      )}
    </div>
  )
}

// A carried-forward balance is always a guess, but it is a much worse guess in
// the month after a mission came due: money probably left the account, so the
// figure reads high. That case gets said out loud rather than starred quietly.
function EstimateNote({ y, m }) {
  const { missions } = useData()
  const prev = addMonths(y, m, -1)
  const dueLast = (missions || []).filter((g) =>
    g.targetDate && g.targetDate.year === prev.y && g.targetDate.month === prev.m)

  if (dueLast.length) {
    return (
      <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-[11px] font-bold text-amber-300">
        ⚠️ These are carried forward, and {dueLast.map((g) => g.description).join(', ')} came due
        last month — if that money went out, the figure above is too high. Worth checking the app.
      </p>
    )
  }
  return (
    <p className="pt-1 text-[11px] text-amber-400/80">
      * carried forward from last month, not recorded. Type the real figure to fix it.
    </p>
  )
}

// ------------------------------------------------------------------- grouped
function Grouped({ list, y, m, today, setPaid, onOpen, updateInstance }) {
  const groups = useMemo(() => {
    const map = new Map()
    for (const i of list) {
      const cat = i.category || 'Bill'
      if (!map.has(cat)) map.set(cat, [])
      map.get(cat).push(i)
    }
    for (const l of map.values()) l.sort((a, b) => (a.dueDay ?? 99) - (b.dueDay ?? 99))
    const known = CATEGORY_ORDER.filter((c) => map.has(c))
    const rest = [...map.keys()].filter((c) => !CATEGORY_ORDER.includes(c)).sort()
    return [...known, ...rest].map((c) => [c, map.get(c)])
  }, [list])

  return (
    <div>
      {groups.map(([cat, rows]) => {
        if (cat === 'Balance') {
          return (
            <Card key={cat} className="mt-4 p-4">
              <div className="mb-2 text-sm font-black uppercase tracking-wide text-slate-300">🏦 Account balances</div>
              <div className="space-y-2">
                {rows.map((i) => (
                  <div key={i.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 truncate text-sm text-slate-300">
                      {i.name.replace(/ (CHECKING |SAVINGS )?BALANCE/i, '')}
                      {/* A carried-forward figure is a presumption. It must never
                          look the same as one you actually recorded. */}
                      {i.estimated && <span className="ml-1 font-bold text-amber-400" title="Estimated — carried forward, not recorded">*</span>}
                    </div>
                    <div className="w-32">
                      {/* The exact balance, to the cent. The editor commits only text
                          that was changed, so tapping in and out writes nothing; text
                          it cannot read stays in the field, flagged, and is not saved. */}
                      <AmountEditor
                        value={amountText(i.amount, { signed: true })}
                        allowNegative
                        onCommit={(raw) => {
                          if (amountProblem(raw, { allowNegative: true })) return
                          const v = parseAmount(raw)
                          if (v != null) updateInstance(i, { amount: v })
                        }}
                        className={`!py-2 text-sm ${i.estimated ? 'text-slate-400 italic' : ''}`}
                      />
                    </div>
                  </div>
                ))}
                {rows.some((i) => i.estimated) && <EstimateNote y={y} m={m} />}
                <div className="flex items-center justify-between border-t border-slate-800 pt-2 text-sm font-bold">
                  <span className="text-slate-400">Total</span>
                  {(() => {
                    const total = rows.reduce((s, i) => s + (i.amount || 0), 0)
                    return <span className={`font-mono ${isNegative(total) ? 'text-red-400' : 'text-emerald-400'}`}>{fmtSigned(total)}</span>
                  })()}
                </div>
              </div>
            </Card>
          )
        }
        const sub = monthTotals(rows)
        const isProp = GROUP_CATEGORIES.includes(cat)
        return (
          <div key={cat} className="mt-5">
            <div className="mb-2 flex items-baseline justify-between px-1">
              <div className="text-sm font-black uppercase tracking-wide text-slate-300">
                {CATEGORY_EMOJI[cat] || '📁'} {cat}
              </div>
              {isProp && (
                <div className={`font-mono text-xs font-bold ${isNegative(sub.net) ? 'text-red-400' : 'text-emerald-400'}`}>
                  {fmtSigned(sub.net)}/mo
                </div>
              )}
            </div>
            <div className="space-y-2">
              {rows.map((i) => (
                <BillCard key={i.id} inst={i} y={y} m={m} today={today}
                  onTogglePaid={setPaid} onOpen={onOpen} compact />
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}
