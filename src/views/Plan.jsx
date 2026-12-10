import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useData, DEFAULT_ENVELOPES } from '../lib/DataContext'
import { useToday } from '../lib/useToday'
import { trailingMonths, monthKey, MONTHS_FULL, MONTHS } from '../lib/dates'
import { BASIS_KEY, buildHistory, planFigures } from '../lib/projections'
import { fmt, fmtSigned, isNegative } from '../lib/money'
import { forMonth, monthTotals, byMonth } from '../lib/calc'
import { Card, Btn, Sheet, Field, TextInput } from '../components/ui'
import { hasContribution, toSavingsIn } from '../lib/savings'
import { SheetUndo } from '../components/MissedSheet'

const weekly = (n) => n * 12 / 52

export function Plan() {
  const { templates, instances, plan, savePlan, prefs, contributionKeys, savePlanUndoable, undoAction, retireUndo } = useData()
  const today = useToday()
  // 'typical' | 'month', remembered across tab switches like Projections does
  const [basis, setBasis] = useState(() => {
    const v = localStorage.getItem('bt.planBasis')
    return v === 'month' ? 'month' : 'typical'
  })
  useEffect(() => { localStorage.setItem('bt.planBasis', basis) }, [basis])
  const [editSheet, setEditSheet] = useState(false)

  const stored = plan?.envelopes?.length ? plan.envelopes : DEFAULT_ENVELOPES
  // A slider writes once, when it is let go. While it is held its percent lives
  // here (`held`, shown at once, figures and all) and nothing is written; on
  // release the stored list changes once. The held figure stays on screen until
  // the stored list says the same, so the slider never jumps back. A figure not
  // let go is never written: the phone leaving the app ends the drag as the
  // page taking it over does (the slider puts its figure back), and leaving the
  // screen mid-drag writes nothing.
  const [held, setHeld] = useState(null)        // { id, pct }
  const heldRef = useRef(null)                  // the same, while not yet written
  const latest = useRef(null)
  latest.current = { stored, savePlan }
  // The write is handed over and not waited for. If it is refused (or goes
  // wrong before it is sent) the held figure goes, so the slider shows what
  // is stored; the screen says what was not saved.
  const writeHeld = useCallback(() => {
    const d = heldRef.current
    if (!d) return
    heldRef.current = null
    const { stored: list, savePlan: save } = latest.current
    const e = list.find((x) => x.id === d.id)
    if (!e || (e.pct || 0) === d.pct) { setHeld(null); return }
    save({ envelopes: list.map((x) => (x.id === d.id ? { ...x, pct: d.pct } : x)) }, {
      label: `${e.name} at ${d.pct}%`,
      onRefused: () => setHeld((h) => (h && h.id === d.id && h.pct === d.pct ? null : h)),
    })
  }, [])
  const hold = (id, pct) => { heldRef.current = { id, pct }; setHeld({ id, pct }) }
  // A drag the page took over, or the app left: the slider has put its figure back (hold), and nothing is written.
  // The held figure is looked at again (below): it goes now if the stored list says the same, so a change
  // made elsewhere later shows; it stays only while an earlier write of it is still on its way.
  const dropHeld = () => { heldRef.current = null; setHeld((h) => (h ? { ...h } : h)) }
  // A percent typed beside a slider: one write, from the stored list.
  const writePct = (id, pct) => {
    const { stored: list, savePlan: save } = latest.current
    const e = list.find((x) => x.id === id)
    if (!e) return
    save({ envelopes: list.map((x) => (x.id === id ? { ...x, pct } : x)) }, { label: `${e.name} at ${pct}%` })
  }
  // Acts at once; the Undo bar puts the list back exactly as it was stored.
  const reset = () => savePlanUndoable({ envelopes: DEFAULT_ENVELOPES }, 'Envelopes reset to the defaults')
  useEffect(() => {
    if (!held || heldRef.current) return
    const e = stored.find((x) => x.id === held.id)
    if (!e || (e.pct || 0) === held.pct) setHeld(null)
  }, [stored, held])
  const envelopes = held ? stored.map((e) => (e.id === held.id ? { ...e, pct: held.pct } : e)) : stored

  const thisMonthCards = useMemo(
    () => forMonth(instances, today.y, today.m).some((i) => i.onCard), [instances, today])
  const thisMonth = useMemo(() => {
    const t = monthTotals(forMonth(instances, today.y, today.m).filter((i) => i.category !== 'Transfer'))
    return t
  }, [instances, today])

  // The typical month starts from the same recurring figures as Projections, on
  // the basis chosen there, so the two tabs cannot quietly say different things
  // about what is left after bills. A basis with nothing in it falls back to the
  // last 12 months.
  const anchor = prefs?.regimeAnchor || null
  const anchorKey = anchor ? `${anchor.year}-${anchor.month}` : ''
  const minBurnOverride = prefs?.minBurnOverride ?? null
  const figures = useMemo(() => {
    const args = { templates, instances, today, anchor, minBurnOverride }
    const chosen = localStorage.getItem(BASIS_KEY) || '12m'
    let h = buildHistory({ ...args, basis: chosen })
    if (!h.ok) h = buildHistory({ ...args, basis: '12m' })
    return planFigures(h)
  }, [templates, instances, today, anchorKey, minBurnOverride])

  // Before there is enough history for that, a plain average of what is on
  // record. It counts one-offs and card payments, and the screen says so.
  const rawAverage = useMemo(() => {
    const months = trailingMonths(12, today)
    const map = byMonth(instances)
    let inc = 0, exp = 0, n = 0, cards = false
    for (const { y, m } of months) {
      const list = (map.get(monthKey(y, m)) || []).filter((i) => i.category !== 'Transfer')
      if (!list.length) continue
      const t = monthTotals(list)
      inc += t.income; exp += t.expense; n++
      cards = cards || list.some((i) => i.onCard)
    }
    return n ? { income: inc / n, expense: exp / n, net: (inc + exp) / n, n, cards } : { income: 0, expense: 0, net: 0, n: 0, cards }
  }, [instances, today])

  const typical = figures
    ? { income: figures.income, expense: figures.bills, net: figures.remainder, n: figures.months }
    : rawAverage

  const src = basis === 'typical' ? typical : thisMonth
  // Your savings contribution comes off before the envelopes share out the
  // rest: on the typical month what you committed to, on this month its rows.
  // With no contribution marked there is nothing to take off and none is shown.
  const toSavings = !hasContribution(templates) ? null
    : basis === 'typical' ? (figures?.committed ?? 0)
      : toSavingsIn(forMonth(instances, today.y, today.m), contributionKeys)
  const left = toSavings == null ? src.net : src.net - toSavings
  // Four figures in the header sit a size smaller and never wrap their labels.
  const four = toSavings == null ? '' : ' text-sm'
  const nowrap = toSavings == null ? '' : ' whitespace-nowrap'
  const remainder = Math.max(0, left)
  const allocated = envelopes.reduce((s, e) => s + (e.pct || 0), 0)
  const savingsPct = Math.max(0, 100 - allocated)
  const over = allocated > 100

  return (
    <div className="mx-auto max-w-xl px-4 pt-4 pb-nav">
      <h1 className="text-xl font-extrabold text-slate-100">🧮 Spending Plan</h1>
      <p className="mt-1 text-sm text-slate-500">What's left after bills — and where it should go.</p>

      <Card className="mt-4 p-4">
        <div className="flex gap-2">
          {[['typical', figures ? `Typical month (${typical.n} mo)` : `Typical month (avg of ${typical.n || 0})`], ['month', `${MONTHS_FULL[today.m - 1]} (scheduled)`]].map(([k, label]) => (
            <button key={k} onClick={() => setBasis(k)}
              className={`flex-1 rounded-xl px-2 py-2 text-xs font-bold transition ${
                basis === k ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-400'}`}>
              {label}
            </button>
          ))}
        </div>
        {/* With a fourth figure the columns take the width of what they hold and share
            one bottom line, so a 360-wide phone fits "From savings" without a wrap. */}
        <div className={toSavings == null ? 'mt-4 grid grid-cols-3 text-center' : 'mt-4 flex items-end justify-between gap-1 text-center'}>
          <div>
            <div className={`font-mono font-bold text-emerald-400${four}`}>{fmt(src.income)}</div>
            <div className={`text-[10px] font-bold uppercase text-slate-500${nowrap}`}>Income</div>
          </div>
          <div>
            <div className={`font-mono font-bold text-red-400${four}`}>−{fmt(src.expense)}</div>
            <div className={`text-[10px] font-bold uppercase text-slate-500${nowrap}`}>Bills</div>
          </div>
          {toSavings != null && (
            <div>
              <div className={`font-mono font-bold text-sm ${toSavings < 0 ? 'text-amber-300' : 'text-sky-300'}`}>{toSavings < 0 ? '+' : '−'}{fmt(toSavings)}</div>
              <div className="whitespace-nowrap text-[10px] font-bold uppercase text-slate-500">{toSavings < 0 ? 'From savings' : 'To savings'}</div>
            </div>
          )}
          <div>
            <div className={`font-mono font-black ${toSavings == null ? 'text-lg' : 'text-base'} ${isNegative(left) ? 'text-red-400' : 'text-emerald-400'}`}>{fmtSigned(left)}</div>
            <div className={`text-[10px] font-bold uppercase text-slate-500${nowrap}`}>{toSavings == null ? 'Remainder' : 'Left after'}</div>
          </div>
        </div>
        {left < 0 && (
          <div className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-xs font-bold text-red-400">
            {toSavings == null ? 'Bills exceed income' : 'Bills and savings exceed income'} on this basis — nothing to allocate.
          </div>
        )}
        <p className="mt-3 text-[11px] text-slate-500">
          {basis === 'month'
            ? `Every row set up for ${MONTHS_FULL[today.m - 1]}, paid or not, so this is what the month is scheduled to be, not what has happened so far.${thisMonthCards ? ' Bills on cards are counted in the card payment, not on their own.' : ''}`
            : figures
              ? `The same recurring figures the Missions tab starts from (${MONTHS[figures.from.m - 1]} ${figures.from.y} to ${MONTHS[figures.to.m - 1]} ${figures.to.y}): one-offs are left out, and rent counts by how much of the time the unit is let.`
              : `Not enough history yet for the Missions tab's figures, so this is a plain average of the last ${typical.n} months. It counts one-offs, and any card payments, in full.${typical.cards ? ' Bills you marked as paid with a card are left out for the months they were on it: the card payments hold them.' : ''}`}
        </p>
        {basis === 'typical' && figures && (figures.cardPayments > 0 || figures.onCards.count > 0 || figures.onCards.kept > 0) && (
          <p className="mt-1 text-[11px] text-slate-500">{cardSentence(figures)}</p>
        )}
      </Card>

      <div className="mt-5 space-y-3">
        {envelopes.map((e) => {
          const amt = remainder * (e.pct || 0) / 100
          return (
            <Card key={e.id} className="p-4">
              <div className="flex items-baseline justify-between">
                <div className="font-bold text-slate-100">{e.name}</div>
                <div className="text-right">
                  <span className="font-mono text-lg font-bold text-slate-100">{fmt(amt)}</span>
                  <span className="text-xs text-slate-500">/mo</span>
                  <span className="ml-2 font-mono text-xs font-bold text-sky-400">≈{fmt(weekly(amt))}/wk</span>
                </div>
              </div>
              <div className="mt-2 flex items-center gap-4">
                <PctSlider value={e.pct || 0} max={Math.max(60, stored.find((x) => x.id === e.id)?.pct || 0)}
                  onDrag={(pct) => hold(e.id, pct)} onLetGo={writeHeld} onCancel={dropHeld} />
                <PctTap value={e.pct || 0} name={e.name} onSave={(pct) => writePct(e.id, pct)} />
              </div>
            </Card>
          )
        })}

        <Card className={`p-4 ${over ? 'border-red-500/50' : 'border-emerald-500/40'}`}>
          {/* Space between the title and its figure: on a 360 px phone the longer
              title wraps rather than running into the figure. */}
          <div className="flex items-baseline justify-between gap-3">
            <div className="min-w-0 font-black text-slate-100">💎 {toSavings == null ? 'To Savings / Goals' : 'Extra to Savings / Goals'}</div>
            <div className="shrink-0 text-right">
              <span className={`font-mono text-xl font-black ${over ? 'text-red-400' : 'text-emerald-400'}`}>
                {over ? 'OVER!' : fmt(remainder * savingsPct / 100)}
              </span>
              {!over && <span className="ml-2 font-mono text-xs font-bold text-slate-500">{savingsPct}%</span>}
            </div>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {over
              ? `Envelopes total ${allocated}% — trim ${allocated - 100} points to get back to green.`
              : 'Whatever you don’t allocate lands here. Guard it.'}
          </p>
        </Card>
      </div>

      {basis === 'typical' && figures && <VersusProjections f={figures} remainder={remainder} allocated={allocated} over={over} />}

      <div className="mt-4 flex gap-3">
        <Btn tone="dark" className="flex-1" onClick={() => setEditSheet(true)}>✏️ Edit envelopes</Btn>
        <Btn tone="dark" className="flex-1" onClick={reset}>Reset defaults</Btn>
      </div>

      <EnvelopeEditor open={editSheet} onClose={() => setEditSheet(false)} envelopes={stored} savePlan={savePlan}
        savePlanUndoable={savePlanUndoable} undoAction={undoAction} retireUndo={retireUndo} />
    </div>
  )
}

// What the Plan says about cards. With no bill marked as paid with a card it is
// the sentence it has always been. With some marked, it says which are left out
// of Bills and why (the card payments carry them, lib/paidWith.js), what stays in
// Bills for the months before a mark began (projections.js baselines), and which
// sit on a card with no payment in these months, so are counted nowhere here.
export function cardSentence(f) {
  const { count, value, kept = 0, unpaid = { count: 0, value: 0, cards: [] } } = f.onCards
  const n = count - unpaid.count
  const bills = (k) => (k === 1 ? 'the bill' : `the ${k} bills`)
  const isAre = (k) => (k === 1 ? 'is' : 'are')
  const parts = []
  if (f.cardPayments > 0) {
    parts.push(!n
      ? `Bills include ${fmt(f.cardPayments)} a month of card payments. Whatever you put on those cards is already counted there, so an envelope for the same spending would count it twice.`
      : `Bills include ${fmt(f.cardPayments)} a month of card payments. Whatever you put on those cards is counted there once: ${bills(n)} you marked as paid with a card (${fmt(value - unpaid.value)} a month) ${isAre(n)} left out of Bills for that reason, and an envelope for the same spending would count it twice.`)
  }
  if (kept > 0) {
    parts.push(`${fmt(kept)} a month of bills you marked as paid with a card stays in Bills: in the months here before the mark began, their card's payments did not hold them.`)
  }
  if (unpaid.count) {
    const cards = unpaid.cards.join(' and ')
    parts.push(`${bills(unpaid.count).replace(/^t/, 'T')} you marked as paid with ${cards} (${fmt(unpaid.value)} a month) ${isAre(unpaid.count)} left out of Bills, but ${cards} ${unpaid.cards.length === 1 ? 'has' : 'have'} no payment in these months, so ${unpaid.count === 1 ? 'its' : 'their'} money is not in Bills or in any card payment here.`)
  }
  return parts.join(' ')
}

// Says why this tab's savings figure and Projections' Capacity are not the same
// number. Both start from the same remainder; they differ in who decides what is
// spent on everyday things: the envelopes here, the balances there.
function VersusProjections({ f, remainder, allocated, over }) {
  const planned = remainder * allocated / 100
  const toSave = over ? null : remainder * (100 - allocated) / 100
  return (
    <Card className="mt-4 p-4">
      <div className="text-xs font-black uppercase tracking-widest text-slate-500">Versus the Missions tab</div>
      <p className="mt-2 text-xs text-slate-400">
        Both tabs start from {fmtSigned(f.remainder)} left after bills. The Missions tab works out what you can save
        by taking off what you really spent on everyday things, measured from your balances. This tab
        takes off what the envelopes say you will spend. The two agree when the envelopes add up to what
        you really spend.
      </p>
      <dl className="mt-3 space-y-1 text-xs">
        <Line k={`Envelopes (${allocated}% of the remainder)`} v={fmt(planned)} />
        <Line k="What you really spend (Missions tab)" v={f.everyday == null ? '—' : fmt(f.everyday)} />
        <Line k="Left to save, by this plan" v={over ? 'OVER' : fmt(toSave)} strong />
        <Line k="Capacity, by the Missions tab" v={f.capacity == null ? '—' : fmtSigned(f.capacity)} strong />
        {f.committed != null && <Line k="Already set up to move to savings" v={fmt(f.committed)} />}
      </dl>
    </Card>
  )
}

function Line({ k, v, strong }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className={`min-w-0 flex-1 ${strong ? 'font-bold text-slate-200' : 'text-slate-400'}`}>{k}</dt>
      <dd className={`shrink-0 font-mono ${strong ? 'font-bold text-slate-100' : 'text-slate-300'}`}>{v}</dd>
    </div>
  )
}

// A slider that a swipe to scroll never moves. The range input stays for the
// keyboard and screen readers: React's onChange fires on every arrow-key step,
// and the input's own change event once per step, so that is when the owner
// writes. Fingers and the mouse never reach the input (pointer-events: none);
// the strip around it, 44 px tall, decides what they mean:
// - a finger moves the value only when it lands on the thumb (within GRAB px of
//   its centre) and moves sideways SLOP px before it moves as far up or down.
//   The value follows the finger; lifting it is the write.
// - anything else a finger does is left to the page (touch-action: pan-y), which
//   scrolls. A finger the page takes over (pointercancel), even mid-drag, puts
//   the value back and writes nothing; so does the phone leaving the app
//   mid-drag, whichever of the two comes first, and the slider leaving the screen.
// - a mouse works as a desktop slider does: pressed on the thumb it drags, on
//   the track it jumps there and drags; letting go is the write.
// - the strip reaches PAD px past each end of the input, so the thumb's 44 px
//   target is whole at 0 and at the top of the range too. Chrome moves a touch
//   to the nearest element that answers taps (touch adjustment); its active:
//   style makes the strip one, so a finger at its right end is not handed to
//   the percent button beside it.
// - a press whose finger never came up (no pointerup or pointercancel ever
//   arrived) cannot hold the slider: the next first finger, or the mouse, ends
//   it as a cancel and starts afresh. A second finger while one is down is not
//   the first (isPrimary false) and is ignored.
export const THUMB = 16   // the range thumb's width in Chrome, px
export const GRAB = 22    // half a 44 px touch target, either side of the thumb's centre
export const SLOP = 8     // px sideways before a finger on the thumb is a drag
export const PAD = 14     // px the strip reaches past each end of the input: GRAB less half the thumb
const clampPct = (v, max) => Math.min(max, Math.max(0, Math.round(v)))
export const thumbCentre = (value, max, left, width) => left + THUMB / 2 + (max > 0 ? value / max : 0) * (width - THUMB)
export const pctAt = (x, max, left, width) => clampPct(((x - left - THUMB / 2) / (width - THUMB)) * max, max)
export const pctDragged = (v0, dx, max, width) => clampPct(v0 + (dx / (width - THUMB)) * max, max)
export function PctSlider({ value, max, onDrag, onLetGo, onCancel }) {
  const live = useRef(null)
  live.current = { value, max, onDrag, onLetGo, onCancel }
  const input = useRef(null)
  const press = useRef(null)   // { id, x0, y0, start, v0, left, width, dragging }
  // A callback ref: React hands over the input once, when it is put on screen.
  const attach = useCallback((el) => {
    input.current = el
    if (el) el.addEventListener('change', () => live.current.onLetGo())
  }, [])
  // The press ends without a let-go: a drag's figure goes back to where it started, and nothing is written.
  const drop = (putBack = true) => {
    const p = press.current
    press.current = null
    if (!p?.dragging) return p
    if (putBack) live.current.onDrag(p.start)
    live.current.onCancel?.()
    return p
  }
  useEffect(() => {
    const away = () => { if (document.visibilityState === 'hidden') drop() }
    document.addEventListener('visibilitychange', away)
    return () => { document.removeEventListener('visibilitychange', away); drop(false) }
  }, [])
  const down = (ev) => {
    if (press.current && ev.isPrimary === false) return    // a second finger: ignored
    const { value: v0, max: m, onDrag: drag } = live.current
    const mouse = ev.pointerType === 'mouse'
    if (mouse && ev.button !== 0) return
    // a press still here is one whose end never came: it ends as a cancel (its figure goes back). This
    // press moves the thumb from where it is shown, and a cancel of it puts back the figure the stuck one started at.
    const stale = drop()
    const start = stale ? stale.start : v0
    // the thumb runs along the input, which sits PAD px inside the strip at each end
    const box = input.current?.getBoundingClientRect?.() ?? ev.currentTarget.getBoundingClientRect()
    const r = { left: box.left, width: box.width }
    const onThumb = Math.abs(ev.clientX - thumbCentre(v0, m, r.left, r.width)) <= GRAB
    if (!mouse && !onThumb) return                         // a finger on the track: the page's
    press.current = { id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, start, v0, left: r.left, width: r.width, dragging: mouse }
    if (mouse) {
      ev.preventDefault()                                  // no text selection; focus by hand
      input.current?.focus()
      ev.currentTarget.setPointerCapture?.(ev.pointerId)
      if (!onThumb) { press.current.v0 = pctAt(ev.clientX, m, r.left, r.width); drag(press.current.v0) }
    }
  }
  const move = (ev) => {
    const p = press.current
    if (!p || ev.pointerId !== p.id) return
    const dx = ev.clientX - p.x0, dy = ev.clientY - p.y0
    if (!p.dragging) {
      if (Math.abs(dx) < SLOP || Math.abs(dx) <= Math.abs(dy)) return
      p.dragging = true
      ev.currentTarget.setPointerCapture?.(ev.pointerId)
    }
    live.current.onDrag(pctDragged(p.v0, dx, live.current.max, p.width))
  }
  const up = (ev) => {
    const p = press.current
    if (!p || ev.pointerId !== p.id) return
    press.current = null
    if (p.dragging) live.current.onLetGo()
  }
  const cancel = (ev) => {
    const p = press.current
    if (!p || ev.pointerId !== p.id) return
    drop()
  }
  return (
    <div className="flex h-11 flex-1 cursor-pointer items-center active:cursor-grabbing" style={{ touchAction: 'pan-y', marginInline: -PAD, paddingInline: PAD }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}>
      <input ref={attach} type="range" min="0" max={max} step="1" value={value}
        onChange={(ev) => live.current.onDrag(Number(ev.target.value))}
        className="pointer-events-none h-2 w-full"
      />
    </div>
  )
}

// The whole percent a person would read from what was typed: a number from 0
// to 100, a decimal rounded to the nearest whole one, a % after it allowed.
// Anything else (a minus sign, letters, a comma, over 100) is null, so the
// stored figure stays as it was. Nothing typed is dropped from the box, so no
// character can make a figure larger than what was typed.
export const typedPct = (v) => {
  const t = String(v ?? '').trim().replace(/\s*%$/, '')
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(t)) return null
  const n = Number(t)
  return n <= 100 ? Math.round(n) : null
}

// The figure beside a slider is a button, and a tap turns it into a number
// box. Enter or leaving the box writes once; Escape, an empty box or anything
// that is not a number from 0 to 100 leaves the stored figure. Leaving the screen, or the phone leaving
// the app, with the box open keeps a good figure.
export function PctTap({ value, name, onSave }) {
  const [draft, setDraft] = useState(null)      // null: not typing
  const live = useRef(null)
  live.current = { draft, value, onSave }
  const keep = (d) => {
    const n = typedPct(d)
    if (n != null && n !== live.current.value) live.current.onSave(n)
  }
  // Once the box closes its draft is null, so a blur, the app going away or
  // the screen going away that follows Enter or Escape finds nothing to write.
  const finish = (save) => {
    const d = live.current.draft
    setDraft(null)
    if (save) keep(d)
  }
  useEffect(() => {
    const away = () => { if (document.visibilityState === 'hidden' && live.current.draft != null) finish(true) }
    document.addEventListener('visibilitychange', away)
    return () => {
      document.removeEventListener('visibilitychange', away)
      keep(live.current.draft)
    }
  }, [])
  if (draft == null) {
    return (
      <button type="button" aria-label={`${name}: ${value}%. Tap to type a figure`}
        onClick={() => setDraft(String(value))}
        className="-my-0.5 min-h-11 w-14 rounded-lg border border-dashed border-emerald-500/40 text-center font-mono text-sm font-bold text-emerald-400">
        {value}%
      </button>
    )
  }
  return (
    <input autoFocus inputMode="decimal" enterKeyHint="done" aria-label={`${name}, percent`} value={draft}
      onChange={(ev) => setDraft(ev.target.value)}
      onKeyDown={(ev) => { if (ev.key === 'Enter') finish(true); else if (ev.key === 'Escape') finish(false) }}
      onBlur={() => finish(true)}
      onFocus={(ev) => ev.currentTarget.select?.()}
      className={`-my-0.5 min-h-11 w-14 rounded-lg border bg-slate-950 px-1 text-center font-mono text-sm font-bold text-slate-100 outline-none ${typedPct(draft) == null ? 'border-red-500' : 'border-emerald-500'}`} />
  )
}

export function EnvelopeEditor({ open, onClose, envelopes, savePlan, savePlanUndoable, undoAction, retireUndo }) {
  const [name, setName] = useState('')
  // A rename is written once, when it is finished: on leaving the box (Enter
  // leaves it too), on Done or any other way the sheet closes, when the screen
  // goes away, and when the phone leaves the app. Until then the typed names
  // live here and are shown in place of the stored ones. Any other change made
  // here writes the typed names with it, in the same write.
  const [typed, setTyped] = useState({})        // id -> name, shown
  const pending = useRef({})                    // id -> name, not yet written
  const latest = useRef(null)
  latest.current = { envelopes, savePlan }
  // A name left blank is never written: its box shows the stored name again,
  // with a line under it saying so. The line is for this visit to the sheet
  // only: it goes when that box is typed in again, when its envelope is
  // deleted (so Undo brings the envelope back without it), when any write from
  // the sheet is refused, and when the sheet closes or opens.
  const [kept, setKept] = useState(() => new Set())   // ids whose blank was not written
  const forget = (ids) => setKept((cur) => {
    if (!ids.some((id) => cur.has(id))) return cur
    const next = new Set(cur)
    for (const id of ids) next.delete(id)
    return next
  })
  const forgetAll = () => setKept((cur) => (cur.size ? new Set() : cur))
  // The list with the typed names in, what to do if that write is refused (show
  // the stored names again, those not typed again since), and the names put in.
  const withTyped = (list) => {
    const t = pending.current
    pending.current = {}
    const blank = Object.keys(t).filter((id) => !t[id].trim())
    if (blank.length) {
      setTyped((cur) => Object.fromEntries(Object.entries(cur).filter(([id]) => !blank.includes(id))))
      setKept((cur) => new Set([...cur, ...blank]))
    }
    const named = Object.fromEntries(Object.entries(t).filter(([id]) => !blank.includes(id)))
    const ids = Object.keys(named)
    const drop = () => {
      setTyped((cur) => Object.fromEntries(Object.entries(cur).filter(([id]) => !ids.includes(id) || id in pending.current)))
      forgetAll()
    }
    return [list.map((e) => (e.id in named ? { ...e, name: named[e.id] } : e)), drop, named]
  }
  const writeTyped = useCallback(() => {
    const { envelopes: list, savePlan: save } = latest.current
    const [next, drop, named] = withTyped(list)
    const changed = list.filter((e) => e.id in named && named[e.id] !== e.name)
    if (!changed.length) return
    const label = changed.length === 1 ? `the name "${named[changed[0].id]}"` : 'the envelope names'
    save({ envelopes: next }, { label, onRefused: drop })
  }, [])
  useEffect(() => {
    const away = () => { if (document.visibilityState === 'hidden') writeTyped() }
    document.addEventListener('visibilitychange', away)
    return () => { document.removeEventListener('visibilitychange', away); writeTyped() }
  }, [writeTyped])
  // A typed name stops being shown once the stored list has it (or the envelope is gone).
  useEffect(() => {
    setTyped((cur) => {
      const keep = Object.entries(cur).filter(([id, n]) => id in pending.current || envelopes.some((e) => e.id === id && e.name !== n))
      return keep.length === Object.keys(cur).length ? cur : Object.fromEntries(keep)
    })
  }, [envelopes])
  // Undo shows in the sheet (the app's Undo bar sits under it) for a delete made while it is open.
  const [openedAt, setOpenedAt] = useState(0)
  useEffect(() => { if (open) setOpenedAt(Date.now()) }, [open])
  useEffect(() => { forgetAll() }, [open])
  const type = (id, newName) => {
    pending.current = { ...pending.current, [id]: newName }
    setTyped((cur) => ({ ...cur, [id]: newName }))
    forget([id])
  }
  // Acts at once and offers Undo, which puts the envelope back and keeps any
  // names typed before the delete.
  const remove = (id) => {
    const typedAny = Object.keys(pending.current).length > 0
    const [named, drop] = withTyped(envelopes)
    forget([id])
    const gone = envelopes.find((e) => e.id === id)?.name || 'an envelope'
    savePlanUndoable({ envelopes: named.filter((e) => e.id !== id) }, `Deleted: ${gone}`, typedAny ? { envelopes: named } : undefined, drop)
  }
  const add = () => {
    const n = name.trim()
    if (!n) return
    const id = n.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Math.floor(Math.random() * 1e3)
    const [named, drop] = withTyped(envelopes)
    savePlan({ envelopes: [...named, { id, name: n, pct: 5 }] }, { label: `the new envelope "${n}"`, onRefused: drop })
    setName('')
  }
  const close = () => { writeTyped(); onClose() }
  return (
    <Sheet open={open} onClose={close} title="Edit envelopes">
      {undoAction && undoAction.at >= openedAt && <SheetUndo action={undoAction} retireUndo={retireUndo} />}
      <div className="space-y-2">
        {envelopes.map((e) => (
          <div key={e.id}>
            <div className="flex items-center gap-2">
              <TextInput value={e.id in typed ? typed[e.id] : e.name} onChange={(ev) => type(e.id, ev.target.value)}
                onBlur={writeTyped} onKeyDown={(ev) => { if (ev.key === 'Enter') ev.currentTarget.blur() }}
                className="flex-1 !py-2" />
              <button onClick={() => remove(e.id)} className="h-11 w-11 shrink-0 rounded-xl bg-red-500/15 text-red-400">✕</button>
            </div>
            {kept.has(e.id) && !(e.id in typed) && (
              <p role="status" className="mt-1 text-xs font-bold text-amber-300 [overflow-wrap:anywhere]">
                An envelope needs a name, so “{e.name}” was kept. To drop it, tap ✕.
              </p>
            )}
          </div>
        ))}
      </div>
      <Field label="Add envelope">
        <div className="mt-1 flex gap-2">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Kids activities" className="flex-1" />
          <Btn onClick={add}>Add</Btn>
        </div>
      </Field>
      <Btn tone="dark" className="w-full" onClick={close}>Done</Btn>
    </Sheet>
  )
}
