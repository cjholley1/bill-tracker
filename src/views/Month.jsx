import { useEffect, useMemo, useState } from 'react'
import { MissedSheet } from '../components/MissedSheet'
import { AlertSheet } from '../components/AlertSheet'
import { useData } from '../lib/DataContext'
import { useTapPaid } from '../lib/tapPaid'
import { MonthTriage } from './MonthTriage'
import { useToday } from '../lib/useToday'
import { cmpMonth, addMonths, MONTHS } from '../lib/dates'
import { fmt, fmtSigned, isNegative, sumCents, parseAmount, amountProblem, amountText } from '../lib/money'
import { forMonth, monthTotals, billProgress, missedBills } from '../lib/calc'
import { asBill, asBills, nextMonthBills } from '../lib/savings'
import { displayStatus, CATEGORY_ORDER, CATEGORY_EMOJI, GROUP_CATEGORIES } from '../lib/status'
import { afterBills, rowKind } from '../lib/afterBills'
import { AfterBillsNote, afterBillsFigure } from '../components/AfterBills'
import { occurrencesIn, nextDueAfter } from '../lib/frequency'
import { AddOneOff } from '../components/AddOneOff'
import { BillCard, NotDueCard, OffScheduleCard } from '../components/BillCard'
import { AccountsLine, BalancesSheet } from '../components/Balances'
import { accountsOf } from '../lib/balances'
import { EditInstanceSheet } from '../components/EditInstanceSheet'
import { Card, AmountEditor } from '../components/ui'
import { MonthBar, AlertPills, SummaryCard, CardBillsLine } from '../components/MonthTop'
import { withCards, cardBillsOf, cardHoldsRow } from '../lib/paidWith'
import { CheckingFold } from '../components/CheckingMonth'

const VIEW_KEY = 'bt.monthView'

export function Month({ ym, setYm, onEditTemplate, onNeedsReview }) {
  const { instances, offSchedule, templates, updateInstance, needsReview, effectiveAmount, contributionKeys, planned } = useData()
  const today = useToday()
  const { y, m } = ym
  const [editing, setEditing] = useState(null)
  const tap = useTapPaid(setEditing)
  const [view, setView] = useState(() => localStorage.getItem(VIEW_KEY) || 'sequential')
  const [showNotDue, setShowNotDue] = useState(false)
  const [missedIds, setMissedIds] = useState(null) // the missed-bills sheet, open with these rows
  const [alertOpen, setAlertOpen] = useState(null)  // an alert chip's sheet: { kind, rows } as the chip counted them

  useEffect(() => { localStorage.setItem(VIEW_KEY, view) }, [view])
  const [balancesOpen, setBalancesOpen] = useState(false)

  const monthList = useMemo(() => forMonth(instances, y, m), [instances, y, m])
  const totals = monthTotals(monthList.filter((i) => i.category !== 'Transfer'))
  // A payment into savings on the bill you marked as your contribution counts
  // like a bill here (see lib/savings); every other transfer is left out. A bill
  // on a card is never left to pay from the bank (lib/paidWith.js).
  const prog = billProgress(asBills(monthList, contributionKeys))
  // Whether a bill on a card has a card payment to be counted in: one test for
  // the Month line, After bills and the row's sheet (lib/paidWith cardHoldsRow).
  const cardHolds = useMemo(() => {
    const byKey = new Map(templates.map((t) => [t.key, t]))
    return (i) => cardHoldsRow(i, instances, byKey.get(i.onCard.key))
  }, [templates, instances])
  const onCards = useMemo(() => cardBillsOf(monthList, cardHolds), [monthList, cardHolds])
  const accounts = useMemo(() => accountsOf(monthList), [monthList])
  const rel = cmpMonth(y, m, today.y, today.m)
  const isCurrent = rel === 0
  // Rows the server has not confirmed yet (a month opened with no signal, or
  // before the first answer) carry planned figures; the totals do too.
  const unchecked = useMemo(() => monthList.some((i) => planned?.has(i.id)), [monthList, planned])

  const missed = useMemo(
    () => missedBills(asBills(instances, contributionKeys), today), [instances, today, contributionKeys])
  const missedTotal = sumCents(missed.map((i) => Math.abs(i.amount)))

  const statuses = useMemo(() => {
    const map = new Map()
    for (const i of monthList) map.set(i.id, displayStatus(asBill(i, contributionKeys), y, m, today))
    return map
  }, [monthList, y, m, today, contributionKeys])

  // On the current month the last days see the first days of the next one: its
  // bills due within 3 days count in the due-soon chip and the bank total, whether
  // or not that month has been opened (see nextMonthRows), the contribution
  // included. Read-only: a row of a month not opened yet is shown, never written.
  const ahead = useMemo(() => {
    if (!isCurrent) return []
    const next = addMonths(today.y, today.m, 1)
    // Rows stood in for a month not opened yet are read through the marks too.
    return withCards(nextMonthBills(instances, templates, today, effectiveAmount, contributionKeys), templates, instances)
      .map((i) => ({ i, s: displayStatus(i, next.y, next.m, today) }))
  }, [isCurrent, instances, templates, today, effectiveAmount, contributionKeys])

  // The rows each alert chip counts; its sheet lists the same rows (components/MonthTop ALERTS).
  const alerts = useMemo(() => {
    const of = (s) => monthList.filter((i) => statuses.get(i.id) === s)
    const aheadOf = (s) => ahead.filter((a) => a.s === s).map((a) => a.i)
    return {
      overdue: of('overdue'), dueSoon: [...of('due-soon'), ...aheadOf('due-soon')],
      bank: [...of('autopay-soon'), ...aheadOf('autopay-soon')],
      confirm: of('autopay-late'),
    }
  }, [monthList, statuses, ahead])

  // What the spending accounts hold once the month's bills are through (see lib/afterBills).
  const after = useMemo(
    () => afterBills(monthList, { kindOf: rowKind(new Map(templates.map((t) => [t.key, t]))), rel, cardHolds }),
    [monthList, templates, rel, cardHolds])

  // Bills the schedule says aren't due this month -- the old spreadsheet's
  // green $0 fill-forward cells, kept visible so nothing feels lost.
  // A bill with a set-aside row this month is named in its own section, not
  // here again (as before rows were set aside, when the row was in the list).
  const notDue = useMemo(() => {
    const present = new Set([...monthList, ...(offSchedule || []).filter((i) => i.year === y && i.month === m)].map((i) => i.templateKey))
    return templates
      .filter((t) => t.active && t.type !== 'Balance' && t.frequency && t.frequency !== 'monthly')
      .filter((t) => !present.has(t.key) && occurrencesIn(t, y, m).length === 0)
      .map((t) => ({ t, next: nextDueAfter(t, y, m) }))
  }, [templates, monthList, offSchedule, y, m])

  // Rows in a month their bill's schedule does not name that nobody recorded
  // anything on: set aside from every count (lib/offSchedule), listed on their own.
  // A $0 one is not listed, as a $0 row is in no list (lib/triage).
  const aside = useMemo(() => (offSchedule || []).filter((i) => i.year === y && i.month === m && i.amount !== 0)
    .sort((a, b) => a.name.localeCompare(b.name)), [offSchedule, y, m])

  return (
    <div className="mx-auto max-w-xl px-4 pt-4 pb-nav">
      <MonthBar y={y} m={m} today={today} onChange={(ny, nm) => setYm({ y: ny, m: nm })} view={view} setView={setView} />

      <AlertPills
        missed={missed} missedTotal={missedTotal}
        onMissed={() => setMissedIds(missed.map((i) => i.id))}
        review={isCurrent ? needsReview : []} onReview={() => onNeedsReview?.()} />

      <SummaryCard prog={prog} rel={rel} alerts={alerts} unchecked={unchecked}
        onAlert={(kind) => setAlertOpen({ kind, rows: alerts[kind] })}
        figures={[
          { label: 'In', value: fmt(totals.income), tone: 'text-emerald-400' },
          { label: 'Out', value: fmt(totals.expense), tone: 'text-red-400' },
          afterBillsFigure(after),
        ]}
        note={<AfterBillsNote ab={after} m={m} />}
      >
        <CardBillsLine count={onCards.count} amount={onCards.amount} loose={onCards.loose}
          months={`${MONTHS[m - 1]} or ${MONTHS[m % 12]}`} />
        <AccountsLine accounts={accounts} rel={rel} onOpen={() => setBalancesOpen(true)} />
      </SummaryCard>
      <BalancesSheet open={balancesOpen} onClose={() => setBalancesOpen(false)} accounts={accounts} y={y} m={m}
        note={<EstimateNote y={y} m={m} fix="Check each against the bank: tick the ones that match, type the ones that differ, then Save." />} />
      {/* Checking through this month, folded until asked for (components/CheckingMonth). */}
      <CheckingFold y={y} m={m} />

      {view === 'sequential'
        ? <MonthTriage list={monthList} y={y} m={m} today={today} isCurrent={isCurrent} rel={rel} contributionKeys={contributionKeys}
            setPaid={tap} onOpen={setEditing} />
        : <Grouped list={monthList} y={y} m={m} today={today}
            setPaid={tap} onOpen={setEditing} updateInstance={updateInstance} onBalances={() => setBalancesOpen(true)} />}

      {aside.length > 0 && (
        <section className="mt-5" aria-label="Not on the bill's schedule">
          <h2 className="px-1 text-xs font-black uppercase tracking-widest text-slate-400">
            Not on the bill's schedule ({aside.length})
          </h2>
          <p className="mt-1 px-1 text-xs text-slate-400">
            {aside.length === 1 ? 'This bill is' : 'These bills are'} not due this month, so {aside.length === 1 ? 'this entry is' : 'these entries are'} not
            counted: not due, late or missed, and not in Out or Left to pay. Open one to remove it, or to mark it paid if you did pay it.
          </p>
          <div className="mt-2 space-y-2">
            {aside.map((i) => <OffScheduleCard key={i.id} inst={i} onOpen={setEditing} />)}
          </div>
        </section>
      )}

      {notDue.length > 0 && (
        <div className="mt-5">
          {/* A 44 px tap: it reaches up into the space above it and down to the list,
              without moving either. */}
          <button onClick={() => setShowNotDue(!showNotDue)}
            className="relative w-full px-1 text-left text-xs font-black uppercase tracking-widest text-slate-500 before:absolute before:inset-x-0 before:-top-5 before:-bottom-2">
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

      <MissedSheet ids={missedIds} today={today} onClose={() => setMissedIds(null)} onEdit={setEditing}
        onOpenMonth={(yy, mm) => { setMissedIds(null); setYm({ y: yy, m: mm }) }} />
      <AlertSheet open={alertOpen} live={alertOpen ? alerts[alertOpen.kind] : []} today={today}
        onClose={() => setAlertOpen(null)} onEdit={setEditing} />
      {/* Opened from the missed-bills and alert sheets too: it comes after, so it stacks on top. */}
      <EditInstanceSheet inst={editing} onClose={() => setEditing(null)} onEditTemplate={onEditTemplate} />
      <AddOneOff y={y} m={m} today={today} isCurrent={isCurrent} />
    </div>
  )
}

// A carried-forward balance is always a guess, but it is a much worse guess in
// the month after a mission came due: money probably left the account, so the
// figure reads high. That case gets said out loud rather than starred quietly.
// `fix` says how to record the figures where the note is shown.
function EstimateNote({ y, m, fix = 'Type the real figure to fix it.' }) {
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
      * carried forward from last month, not recorded. {fix}
    </p>
  )
}

// ------------------------------------------------------------------- grouped
function Grouped({ list, y, m, today, setPaid, onOpen, updateInstance, onBalances }) {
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
              <div className="mb-2 text-sm font-black uppercase tracking-wide text-slate-300">🏦 Balances on the 1st</div>
              <div className="space-y-2">
                {rows.map((i) => (
                  <div key={i.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 truncate text-sm text-slate-300">
                      {(i.name || '').replace(/ (CHECKING |SAVINGS )?BALANCE/i, '')}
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
                {rows.some((i) => i.estimated) && <EstimateNote y={y} m={m} fix="Type the real figure here, or tick the ones that match the bank in the balances sheet." />}
                {rows.some((i) => i.estimated) && (
                  <button type="button" onClick={onBalances} className="-mt-1 min-h-11 text-left text-[11px] font-bold text-amber-300">
                    Open Balances on the 1st ›
                  </button>
                )}
                <div className="flex items-center justify-between border-t border-slate-800 pt-2 text-sm font-bold">
                  <span className="text-slate-400">Total, savings included</span>
                  {(() => {
                    const total = rows.reduce((s, i) => s + (i.amount || 0), 0)
                    return <span className={`font-mono ${isNegative(total) ? 'text-red-400' : 'text-emerald-400'}`}>{fmtSigned(total)}</span>
                  })()}
                </div>
              </div>
            </Card>
          )
        }
        // A group's own net: its bills on a card are its own cost too, and the
        // card payment is filed under Credit Card, not here.
        const sub = monthTotals(rows, { withCards: true })
        const isProp = GROUP_CATEGORIES.includes(cat)
        return (
          <div key={cat} className="mt-5">
            <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
              {/* A group is named by a category or property a person typed: a
                  long unbroken name wraps rather than widening the page. */}
              <div className="min-w-0 text-sm font-black uppercase tracking-wide text-slate-300 [overflow-wrap:anywhere]">
                {CATEGORY_EMOJI[cat] || '📁'} {cat}
              </div>
              {isProp && (
                <div className={`shrink-0 font-mono text-xs font-bold ${isNegative(sub.net) ? 'text-red-400' : 'text-emerald-400'}`}>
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
