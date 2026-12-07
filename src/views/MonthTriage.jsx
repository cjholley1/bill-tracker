import { useEffect, useMemo, useRef, useState } from 'react'
import { MONTHS, MONTHS_FULL } from '../lib/dates'
import { fmt } from '../lib/money'
import { triageSections, sectionOf, PIN_MS } from '../lib/triage'
import { BillCard } from '../components/BillCard'
import { Card } from '../components/ui'

const FOLD_KEY = 'bt.monthDoneOpen'
const readFold = () => { try { return localStorage.getItem(FOLD_KEY) === '1' } catch { return false } }
const writeFold = (open) => { try { localStorage.setItem(FOLD_KEY, open ? '1' : '0') } catch { /* private mode: the fold just starts closed */ } }

// The By-date list: what needs the owner first, then the rest of the month in date
// order with the TODAY line, then every done row folded into one line.
export function MonthTriage({ list, y, m, today, isCurrent, rel, setPaid, onOpen, contributionKeys }) {
  const [foldOpen, setFoldOpen] = useState(readFold)
  // Rows just tapped, held in the part of the list they were in (see PIN_MS).
  const [pinned, setPinned] = useState(() => new Map())
  const timers = useRef(new Map())
  useEffect(() => () => { for (const t of timers.current.values()) clearTimeout(t) }, [])
  // A row pinned in another month means nothing here.
  useEffect(() => {
    for (const t of timers.current.values()) clearTimeout(t)
    timers.current.clear()
    setPinned(new Map())
  }, [y, m])

  const s = useMemo(() => triageSections(list, { y, m, today, isCurrent, pinned, contributionKeys }),
    [list, y, m, today, isCurrent, pinned, contributionKeys])

  const toggle = (inst, paid) => {
    const where = pinned.get(inst.id) || sectionOf(inst, y, m, today, contributionKeys)
    // A tap that opened the row's sheet instead (lib/tapPaid) changed nothing to hold.
    if (setPaid(inst, paid) === false) return
    setPinned((p) => new Map(p).set(inst.id, where))
    clearTimeout(timers.current.get(inst.id))
    timers.current.set(inst.id, setTimeout(() => {
      timers.current.delete(inst.id)
      setPinned((p) => { const n = new Map(p); n.delete(inst.id); return n })
    }, PIN_MS))
  }
  const flipFold = () => { writeFold(!foldOpen); setFoldOpen(!foldOpen) }

  if (s.empty) {
    return (
      <Card className="mt-4 p-6 text-center">
        <div className="text-3xl">🗓️</div>
        <div className="mt-1 font-bold text-slate-400">Nothing scheduled this month</div>
      </Card>
    )
  }

  const card = (i, compact = false) => (
    <BillCard key={i.id} inst={i} y={y} m={m} today={today} onTogglePaid={toggle} onOpen={onOpen} compact={compact} />
  )
  const open = s.before.length + s.after.length + s.undated.length
  // A row ticked a moment ago is still shown in Needs you, but no longer counted.
  const needCount = s.needs.filter((i) => sectionOf(i, y, m, today, contributionKeys) === 'needs').length

  return (
    <div className="mt-4 space-y-2">
      {s.needs.length > 0 ? (
        <>
          <div className="px-1 text-xs font-black uppercase tracking-widest text-red-400">Needs you · {needCount}</div>
          {s.needs.map((i) => card(i))}
        </>
      ) : (
        <div className="rounded-xl bg-emerald-500/10 px-4 py-2.5 text-sm font-bold text-emerald-400">
          ✓ Nothing needs you{isCurrent ? ' right now' : ''}
        </div>
      )}

      {open > 0 && (
        <div className="px-1 pt-3 text-xs font-black uppercase tracking-widest text-slate-500">
          {rel < 0 ? 'Not ticked off' : 'Still to come'}
        </div>
      )}
      {s.before.map((i) => card(i))}
      {isCurrent && (
        <div className="flex items-center gap-3 py-1">
          <div className="h-0.5 flex-1 rounded bg-red-500" />
          <div className="whitespace-nowrap text-xs font-black tracking-widest text-red-400">
            TODAY · {MONTHS[today.m - 1]} {today.day}
          </div>
          <div className="h-0.5 flex-1 rounded bg-red-500" />
        </div>
      )}
      {s.after.map((i) => card(i))}
      {s.undated.length > 0 && (
        <>
          <div className="px-1 pt-3 text-xs font-black uppercase tracking-widest text-slate-500">Anytime this month</div>
          {s.undated.map((i) => card(i, true))}
        </>
      )}

      {s.done.length > 0 && (
        <>
          <button onClick={flipFold} aria-expanded={foldOpen}
            className="flex min-h-12 w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3 text-left">
            <span className="text-sm font-black text-emerald-400">
              ✓ Done {isCurrent ? 'this month' : `in ${MONTHS_FULL[m - 1]}`} · {s.done.length}
            </span>
            <span className="text-xs font-bold text-slate-500">
              {fmt(s.doneAmt)} paid {foldOpen ? '▾' : '▸'}
              {/* On a line of its own, so the fold's title keeps one line at 360 px. */}
              {s.doneCardAmt ? <span className="block text-violet-400">💳 {fmt(s.doneCardAmt)} on cards</span> : null}
            </span>
          </button>
          {foldOpen && s.done.map((i) => card(i, true))}
        </>
      )}
    </div>
  )
}
