// Checking through a month, on the Month screen: a folded row under the summary
// card. One tap opens a stepped line from the checking balances on the 1st to
// month end, down on each bill and up on each income, with the green zone the
// envelopes allow under it; a second control opens the words. It is for the
// month the screen is on. Every figure comes from lib/checkingMonth.
// Display-only: nothing here is stored, and nothing here loads the charting
// library (the pieces it shares with Trends are in ./chartParts).
import { useEffect, useMemo, useRef, useState } from 'react'
import { useData, DEFAULT_ENVELOPES } from '../lib/DataContext'
import { useToday } from '../lib/useToday'
import { BASIS_KEY, typicalFigures } from '../lib/projections'
import { checkingMonth, lineOf, zoneOf, readingOf, zoneFloor } from '../lib/checkingMonth'
import { addMonths, MONTHS_FULL } from '../lib/dates'
import { fmt, fmtSigned, sumCents } from '../lib/money'
import { axisMoney } from '../lib/trends'
import { Card, Chip } from './ui'
import { Lacks, Key, textWidth, plural, tipBox, GOOD, BAD, LINE, GRID, MUTED } from './chartParts'

export const AMBER = '#fbbf24'
const CARD_BG = '#0f172a'
const TEXT = '#f1f5f9'
const SUB = '#94a3b8'
const H = 236, R = 12, T = 22, B = 26
/** The chart's width before it is measured (a 412 px phone), and in a test. */
export const DEFAULT_WIDTH = 348
const TIP_WIDTH = 250

const monthOf = (d) => MONTHS_FULL[d.m - 1]
const shortOf = (m) => MONTHS_FULL[m - 1].slice(0, 3)
export const ord = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`
const signed = (n) => `${n > 0 ? '+' : '−'}${fmt(n)}`

/** A round step that gives the money axis at most `most` intervals. */
export function axisStep(range, most = 5) {
  const raw = Math.max(range, 1) / most
  const p = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw)
}

/** The chip's tone, mark and words, and the reading sentence, for a month's reading. */
export function readingWords(d, r) {
  const next = MONTHS_FULL[addMonths(d.y, d.m, 1).m - 1]
  const held = `Checking held ${fmtSigned(r.landed)} on the 1st of ${next}`
  switch (r.state) {
    case 'in-zone': return { tone: 'green', icon: '✓', word: 'In the zone',
      text: `${held}. Everyday spending came to ${fmt(r.spent)} of the ${fmt(r.zone)} the envelopes allow.` }
    case 'below': return { tone: 'red', icon: '!', word: 'Below the zone',
      text: `${held}, ${fmt(r.by)} under the zone: everyday spending came to ${fmt(r.spent)} against ${fmt(r.zone)} in the envelopes.` }
    case 'above': return { tone: 'red', icon: '!', word: 'Above the line',
      text: `${held}, ${fmt(r.by)} more than bills alone explain. Some money in is not on record.` }
    case 'landed': return { tone: 'slate', icon: '–', word: 'Landed',
      text: `${held}, ${fmt(r.spent)} ${r.spent >= 0 ? 'under' : 'over'} where bills alone would leave it.` }
    case 'on-pace': return { tone: 'green', icon: '✓', word: 'On pace',
      text: `Card payments so far carry ${fmt(r.soFar)} of everyday spending. By day ${r.day} the envelopes allow ${fmt(r.allowed)}.` }
    case 'ahead': return { tone: 'amber', icon: '◐', word: 'Ahead of pace',
      text: `Card payments so far carry ${fmt(r.soFar)} of everyday spending. By day ${r.day} the envelopes allow ${fmt(r.allowed)}.` }
    default: return d.rel === 0
      ? { tone: 'slate', icon: null, word: 'In progress', text: `The reading comes on the 1st of ${next}, when its balances are recorded: where checking landed, against the line.` }
      : { tone: 'slate', icon: '–', word: 'No reading', text: `No reading: the checking balances for the 1st of ${next} are not recorded.` }
  }
}

/** What each guess says, in the card's own words. */
export function noteWords(n) {
  if (n.what === 'amount') return `${n.name}: no amount yet, drawn at ${fmt(n.figure)} (the middle of its last ${n.of}).`
  if (n.what === 'no-date') return `${n.name}: no date, drawn on the last day.`
  return `${n.name}: due the ${ord(n.due)} and not marked yet, drawn as still to come.`
}

/**
 * The rule, the same for every household, under "How this is counted". It names no figure of
 * this household's: those are countedWords.
 */
export const RULE = 'The line is what checking would hold if only the bills and income on record moved, from the balances entered for the 1st; savings accounts are not in it. '
  + 'A card payment is split: bills marked as paid with a card are steps on the line in the payment of the month after, and the rest is everyday spending, drawn in amber inside the zone. '
  + 'A debt payment due on the 1st is taken to go out a few days early, so it is drawn two days before the end of the month before, not on its due date. '
  + 'In the month in progress a bill or income with no amount yet is drawn at the middle of its recent figures once it has three, and ringed. '
  + 'The green zone is the envelopes\' share of what a typical month leaves after bills and savings, as on the Plan tab, opening evenly through the month. '
  + 'Everyday spending has no rows of its own: it shows as how far under the line checking lands on the next 1st.'

/** What this month's line is made of, in its own figures: said in sight, under the reading. */
export function countedWords(d, zone) {
  const out = []
  out.push(`Starts from the ${plural(d.accounts, 'checking balance')} on the 1st: ${fmtSigned(d.start)}. Savings is not in it.${
    d.carried ? ` ${d.carried === d.accounts ? (d.accounts === 1 ? 'It is' : 'They are') : `${d.carried} of them ${d.carried === 1 ? 'is' : 'are'}`} carried forward from last month, not recorded yet.` : ''}`)
  if (d.toSavings) out.push(`The ${fmt(d.toSavings)} to savings is a step down like any bill.`)
  if (d.early.count || d.early.movedCount) {
    out.push(`Debt payments due on the 1st go out a few days early, so this month's ${d.early.count} (${fmt(d.early.own)}) ${d.early.count === 1 ? 'was' : 'were'} already out of the balances on the 1st and ${d.early.count === 1 ? 'is not a step' : 'are not steps'} here. Next month's ${d.early.movedCount} (${fmt(d.early.moved)}) ${d.early.movedCount === 1 ? 'steps' : 'step'} down on the ${ord(d.early.day)}${d.early.standIn ? ', drawn at this month\'s figures' : ''}.`)
  }
  if (d.early.blank) out.push(`${plural(d.early.blank, 'debt payment')} due on the 1st of next month ${d.early.blank === 1 ? 'has' : 'have'} no figure yet, so ${d.early.blank === 1 ? 'it is' : 'they are'} not drawn.`)
  if (d.cardTotal) {
    const held = sumCents([d.cardTotal, -d.cardEveryday])
    out.push(held > 0
      ? `Card payments (${fmt(d.cardTotal)}) are not on the bills line, apart from ${fmt(held)} of bills marked as paid with a card. The other ${fmt(d.cardEveryday)} is everyday spending, so it is drawn inside the zone.`
      : `Card payments (${fmt(d.cardTotal)}) are not on the bills line: all of it is everyday spending, so it is drawn inside the zone.`)
  }
  if (zone?.ok) out.push(`The envelopes are ${zone.pct}% of the ${fmt(zone.left)} a typical month leaves after bills and savings${d.rel < 0 ? ', as the Plan stands today' : ''}${zone.cardEveryday > 0 ? ', with the cards\' everyday spending not counted as a bill. The Plan tab counts card payments as bills, so its envelopes total less.' : '.'}`)
  if (d.onCards) out.push(`${plural(d.onCards, 'bill')} on a card this month ${d.onCards === 1 ? 'is' : 'are'} in next month's card payment, not here.`)
  if (d.noFigure) out.push(`${plural(d.noFigure, 'row')} with no figure yet and too little history to draw ${d.noFigure === 1 ? 'it' : 'them'} from ${d.noFigure === 1 ? 'is' : 'are'} not in the line.`)
  return out
}

/** What a step's tip says: the day, each row on it, and the line after it. */
export function tipOf(d, g) {
  const nextMon = shortOf(addMonths(d.y, d.m, 1).m)
  const rows = g.events.map((e) => {
    const notes = []
    if (e.kind === 'income') notes.push(e.paid ? 'received' : 'expected')
    else if (e.kind === 'savings') notes.push(e.delta < 0 ? (e.paid ? 'moved to savings' : 'to move to savings') : (e.paid ? 'back from savings' : 'to come back from savings'))
    else if (e.delta > 0) notes.push(e.paid ? 'refund received' : 'refund expected')
    else if (e.nextMonth && e.paid && !e.ticked) notes.push('taken as paid, not marked yet')
    else notes.push(e.paid ? 'paid' : 'to pay')
    if (e.nextMonth) notes.push(`due ${nextMon} 1, paid a few days early`)
    else if (e.due == null) notes.push('no date set')
    else if (e.due !== g.day) notes.push(`due the ${ord(e.due)}`)
    if (e.guess) notes.push('amount guessed from its history')
    if (e.everyday != null) notes.push(`${fmt(e.held)} is bills on the card, ${fmt(e.everyday)} is everyday spending`)
    return { id: e.id, name: e.name, amount: signed(e.delta), up: e.delta > 0, note: notes.join(' · ') }
  })
  return {
    head: `${shortOf(d.m)} ${g.day}${g.future ? ' · still to come' : ''}`,
    rows,
    after: fmtSigned(g.after),
    afterCard: fmtSigned(g.after) !== fmtSigned(g.afterCard) ? fmtSigned(g.afterCard) : null,   // the same to the dollar is said once
  }
}

function useWidth() {
  const ref = useRef(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}

const halo = { paintOrder: 'stroke', stroke: CARD_BG, strokeWidth: 4, strokeLinejoin: 'round' }

/**
 * The chart and the tip of the step that is open. One target per step, as wide
 * as the room between its neighbours: a tap, a hover or keyboard focus opens
 * its tip; a tap anywhere else closes it.
 */
export function StepChart({ d, zone = null }) {
  const [ref, measured] = useWidth()
  const [open, setOpen] = useState(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open == null || typeof document === 'undefined') return undefined
    const away = (e) => { if (!e.target?.closest?.('[data-step]')) setOpen(null) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  const W = measured > 0 ? measured : DEFAULT_WIDTH
  const line = useMemo(() => lineOf(d), [d])
  const { points, groups, split, end } = line
  const depth = zone ?? 0
  const floorAt = (p) => zoneFloor(p, depth, d.days)
  const values = [...points.map((p) => p.top), ...points.map((p) => p.top - p.card), ...(zone != null ? points.map(floorAt) : []), ...(d.landed != null ? [d.landed] : [])]
  const least = Math.min(...values), most = Math.max(...values)
  const step = axisStep(Math.max(most - least, 500))
  const lo = Math.floor(least / step) * step, hi = Math.max(Math.ceil(most / step) * step, lo + step)
  const ticks = []
  for (let g = lo; g <= hi + step / 2; g += step) ticks.push(g)
  const L = Math.max(40, Math.ceil(Math.max(...ticks.map((g) => textWidth(axisMoney(g), 11)))) + 10)
  const X = (u) => L + (W - L - R) * u / d.days
  const Y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo))
  const path = (xs) => xs.map(([u, v], k) => `${k ? 'L' : 'M'}${X(u).toFixed(1)},${Y(v).toFixed(1)}`).join('')
  const at = (u) => points.reduce((last, p) => (p.u <= u ? p : last), points[0])
  const mid = { ...at(split), u: split }
  const past = [...points.filter((p) => p.u <= split), mid], coming = [mid, ...points.filter((p) => p.u >= split)]
  const top = (xs) => path(xs.map((p) => [p.u, p.top]))
  const under = (xs) => path(xs.map((p) => [p.u, p.top - p.card]))
  const anyCard = points.some((p) => p.card > 0)
  const current = d.rel === 0

  // The figures at the right end keep clear of each other. A month that ends on a drop has the line
  // right above its end, so the figure goes under the dot.
  const before = [...points].reverse().find((p) => p.u < d.days - 0.01 && Math.abs(p.top - end) > 0.5)
  const labels = [{ k: 'end', y: Y(end) + (before && before.top > end ? 19 : -9) }]
  if (zone != null) labels.push({ k: 'floor', y: Y(end - zone) + 15 })
  if (d.landed != null) labels.push({ k: 'land', y: Y(d.landed) + (zone != null && d.landed < end - zone ? 17 : -9) })
  labels.sort((a, b) => a.y - b.y)
  for (let k = 1; k < labels.length; k++) if (labels[k].y - labels[k - 1].y < 13) labels[k].y = labels[k - 1].y + 13
  const over = labels.length ? labels.at(-1).y - (H - B - 2) : 0
  if (over > 0) for (const l of labels) l.y -= over
  const yOf = (k) => labels.find((l) => l.k === k)?.y ?? 0
  const inZone = d.landed != null && zone != null && d.landed <= end + 0.5 && d.landed >= end - zone - 0.5
  const landColor = zone == null ? LINE : inZone ? GOOD : BAD

  const g = open != null ? groups[open] : null
  const tip = g ? tipOf(d, g) : null
  const tipWidth = Math.min(TIP_WIDTH, W)
  const tipLeft = g ? Math.max(0, Math.min(W - tipWidth, X(g.u) - tipWidth / 2)) : 0
  const xTicks = [1, 8, 15, 22, d.days]

  return (
    <div ref={ref} className="relative" data-checking-chart="">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Checking through ${monthOf(d)}: ${fmtSigned(d.start)} on the 1st, ${fmtSigned(end)} at month end on bills alone`} style={{ display: 'block', touchAction: 'pan-y' }}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={GRID} strokeWidth="1" />
            <text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize="11" fill={MUTED}>{axisMoney(v)}</text>
          </g>
        ))}
        {xTicks.map((day) => (
          <text key={day} x={day === d.days ? W - R : X(day - 0.5)} y={H - 8} textAnchor={day === d.days ? 'end' : day === 1 ? 'start' : 'middle'} fontSize="11" fill={MUTED}>
            {day === 1 ? `${shortOf(d.m)} 1` : day}
          </text>
        ))}
        {zone != null && zone > 0 && (
          <>
            <path d={`${top(points)}${path([...points].reverse().map((p) => [p.u, floorAt(p)])).replace('M', 'L')}Z`} fill={GOOD} fillOpacity="0.16" data-zone="" />
            <path d={path(points.map((p) => [p.u, floorAt(p)]))} fill="none" stroke={GOOD} strokeOpacity="0.55" strokeWidth="1" strokeDasharray="2 3" />
          </>
        )}
        {current && (
          <>
            <line x1={X(split)} x2={X(split)} y1={T - 6} y2={H - B} stroke={MUTED} strokeWidth="1" strokeDasharray="3 3" />
            <text x={Math.min(Math.max(X(split), L + 16), W - R - 16)} y={T - 10} textAnchor="middle" fontSize="11" fill={SUB}>today</text>
          </>
        )}
        {anyCard && <path d={under(past)} fill="none" stroke={AMBER} strokeWidth="2" data-line="card" />}
        {anyCard && current && <path d={under(coming)} fill="none" stroke={AMBER} strokeWidth="2" strokeDasharray="4 4" strokeOpacity="0.8" />}
        <path d={top(past)} fill="none" stroke={LINE} strokeWidth="2.5" strokeLinejoin="round" data-line="through" />
        {current && <path d={top(coming)} fill="none" stroke={LINE} strokeWidth="2.5" strokeDasharray="5 4" strokeLinejoin="round" data-line="to-come" />}
        {groups.filter((x) => x.events.some((e) => e.guess)).map((x) => (
          <circle key={x.u} cx={X(x.u)} cy={Y(x.after)} r="3.5" fill={CARD_BG} stroke={LINE} strokeWidth="1.5" data-guess="" />
        ))}
        <circle cx={X(0)} cy={Y(d.start)} r="4.5" fill={LINE} />
        <circle cx={X(d.days)} cy={Y(end)} r="4.5" fill={current ? CARD_BG : LINE} stroke={LINE} strokeWidth="2" />
        <text x={X(0) + 8} y={Math.max(Y(d.start) - 8, 12)} fontSize="12" fontWeight="700" fill={TEXT} style={halo}>{fmtSigned(d.start)}</text>
        <text x={W - R - 8} y={yOf('end')} textAnchor="end" fontSize="12" fontWeight="700" fill={TEXT} style={halo} data-end="">{fmtSigned(end)}</text>
        {zone != null && <text x={W - R - 8} y={yOf('floor')} textAnchor="end" fontSize="11" fontWeight="700" fill={GOOD} style={halo} data-floor="">{fmtSigned(end - zone)}</text>}
        {d.landed != null && (
          <>
            <circle cx={X(d.days)} cy={Y(d.landed)} r="5.5" fill={landColor} stroke={CARD_BG} strokeWidth="2" data-landed="" />
            <text x={W - R - 8} y={yOf('land')} textAnchor="end" fontSize="12" fontWeight="700" fill={landColor} style={halo}>landed {fmtSigned(d.landed)}</text>
          </>
        )}
        {g && <line x1={X(g.u)} x2={X(g.u)} y1={T} y2={H - B} stroke={TEXT} strokeOpacity="0.4" strokeWidth="1" />}
        {groups.map((x, k) => {
          const left = k ? (X(groups[k - 1].u) + X(x.u)) / 2 : L
          const right = k < groups.length - 1 ? (X(x.u) + X(groups[k + 1].u)) / 2 : W - R
          const show = () => setOpen(k)
          return (
            <rect key={`${x.day}:${x.future}`} data-step={k} x={left} y={T} width={Math.max(1, right - left)} height={H - T - B} fill="transparent"
              tabIndex={0} role="button" aria-expanded={open === k} style={{ cursor: 'pointer', outline: 'none' }}
              aria-label={`${shortOf(d.m)} ${x.day}${x.future ? ', still to come' : ''}: ${x.events.map((e) => `${e.name} ${signed(e.delta)}`).join(', ')}`}
              onPointerDown={(e) => { wasOpen.current = open === k && e?.pointerType !== 'mouse' }}
              onPointerEnter={(e) => { if (e.pointerType === 'mouse') show() }}
              onPointerLeave={(e) => { if (e.pointerType === 'mouse') setOpen(null) }}
              onFocus={show} onBlur={() => setOpen((cur) => (cur === k ? null : cur))}
              onClick={() => { if (wasOpen.current) setOpen(null); else show(); wasOpen.current = false }}
              onKeyDown={(e) => { if (e.key === 'Escape') setOpen(null) }} />
          )
        })}
      </svg>
      {tip && (
        <div role="status" className="pointer-events-none absolute z-10" data-step-tip="" style={{ ...tipBox, background: '#020617', left: tipLeft, top: H + 4, width: tipWidth, boxShadow: '0 10px 28px rgba(0,0,0,.6)' }}>
          <div className="mb-1 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">{tip.head}</div>
          {tip.rows.map((r) => (
            <div key={r.id} className="mb-1.5">
              <div className="flex justify-between gap-3 font-bold text-slate-100">
                <span className="min-w-0 break-words">{r.name}</span>
                <span className={`whitespace-nowrap font-mono ${r.up ? 'text-emerald-400' : ''}`}>{r.amount}</span>
              </div>
              <div className="text-[11px] text-slate-400">{r.note}</div>
            </div>
          ))}
          <div className="flex justify-between border-t border-slate-800 pt-1.5 text-slate-400">
            <span>Bills line after</span><span className="font-mono font-bold text-sky-400">{tip.after}</span>
          </div>
          {tip.afterCard && (
            <div className="flex justify-between pt-0.5 text-slate-400">
              <span>After card payments</span><span className="font-mono font-bold text-amber-300">{tip.afterCard}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * What the row calls the line's end. The row sits right under the summary card's After bills, which counts card
 * payments whole: with everyday spending on a card the two differ, and the row names that. The two can also
 * differ by a debt payment due on the 1st that starts, ends or changes, or by a guessed amount; the row does not
 * name those, the words under "What this shows" do.
 */
export const endWords = (d) => (d.cardEveryday > 0 ? 'month end, before card spending' : 'month end, bills only')

/** The legend's name for the zone. A finished month is judged against the envelopes as they are now, and the legend says so. */
export const zoneKey = (d) => (d.rel < 0 ? 'Green zone: everyday spending within today\'s envelopes' : 'Green zone: everyday spending within the envelopes')

/** What a month with no line says in its place. */
export function lackWords(d) {
  const month = MONTHS_FULL[d.m - 1]
  return d.why === 'not-begun'
    ? { row: 'Not begun yet', text: `${month} has not begun. Its line starts from the checking balances on its 1st.` }
    : { row: 'No checking balance on record', text: `No checking balance is on record for ${month}, so there is no line to draw.` }
}

const toggle = 'flex min-h-11 w-full items-center gap-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400'
const Turn = ({ open }) => <span aria-hidden="true" className={`inline-block w-3 shrink-0 text-center text-slate-400 transition-transform ${open ? 'rotate-90' : ''}`}>›</span>

/**
 * The card as drawn. Folded it is one row: the month and the two ends of its line. `open` adds the
 * chart with its legend; `words` (only when open) adds the explanation under it. `d` is
 * lib/checkingMonth's month; `zone` is zoneOf's answer, wanted only when open.
 */
export function CheckingView({ d, zone = null, open = false, words = false, onOpen, onWords }) {
  const title = `Checking · ${MONTHS_FULL[d.m - 1]} ${d.y}`
  const lack = d.ok ? null : lackWords(d)
  const end = d.ok ? lineOf(d).end : null
  const depth = zone?.ok ? zone.zone : null
  const current = d.rel === 0
  const r = d.ok && open ? readingOf(d, depth) : null
  const w = r ? readingWords(d, r) : null
  return (
    <Card className="mt-2 px-4">
      <button type="button" onClick={onOpen} aria-expanded={open} className={`${toggle} justify-between py-2`} data-checking-row="">
        <span className="min-w-0">
          <span className="block text-xs font-black uppercase tracking-widest text-slate-300">{title}</span>
          {d.ok
            ? <span className="mt-0.5 block text-xs text-slate-400">
                <span className="font-mono text-sm font-bold text-slate-100">{fmtSigned(d.start)}{d.carried > 0 && <span className="text-amber-400" title="Carried forward from last month, not recorded">*</span>}</span> on the 1st <span aria-hidden="true">→</span>{' '}
                <span className="font-mono text-sm font-bold text-slate-100" data-testid="checking-end">{fmtSigned(end)}</span> {endWords(d)}
              </span>
            : <span className="mt-0.5 block text-xs text-slate-400">{lack.row}</span>}
        </span>
        <Turn open={open} />
      </button>
      {open && !d.ok && <div className="pb-3" data-checking-body=""><Lacks>{lack.text}</Lacks></div>}
      {open && d.ok && (
        <div className="pb-2" data-checking-body="">
          <Chip tone={w.tone} className="whitespace-nowrap">{w.icon && <span aria-hidden="true">{w.icon}</span>}{w.word}</Chip>
          <div className="mt-2"><StepChart key={`${d.y}-${d.m}`} d={d} zone={depth} /></div>
          <p className="mt-1 text-center text-[11px] text-slate-400">Tap or hover on a step to see what it is.</p>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1" data-legend="">
            <Key color={LINE} line>Checking, bills and income only</Key>
            {depth != null && <Key color="rgba(52,211,153,.45)">{zoneKey(d)}</Key>}
            {d.cardEveryday > 0 && <Key color={AMBER} line>After card payments (everyday spending already paid)</Key>}
            {current && <span className="inline-flex items-center gap-1.5 text-xs text-slate-300"><span className="inline-block w-4 border-t-2 border-dashed border-sky-400" />Still to come</span>}
            {d.events.some((e) => e.guess) && <span className="inline-flex items-center gap-1.5 text-xs text-slate-300"><span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-sky-400" />A guessed amount</span>}
          </div>
          <button type="button" onClick={onWords} aria-expanded={words} className={`${toggle} mt-1 text-xs font-bold text-slate-300`} data-checking-explain="">
            <Turn open={words} />What this shows
          </button>
          {words && (
            <div className="pb-2" data-checking-words="">
              {depth != null
                ? <p className="text-xs text-slate-400">Green zone at month end: <span className="font-bold text-emerald-400">{fmtSigned(end - depth)} to {fmtSigned(end)}</span>. The envelopes come to {fmt(depth)} a month.</p>
                : <p className="text-xs text-slate-400">No green zone yet: the envelopes are sized from a typical month, and there are too few complete months on record for one.</p>}
              <p className="mt-2 text-xs text-slate-400" data-reading=""><span className="font-bold text-slate-300">Reading: </span>{w.text}</p>
              {d.notes.length > 0 && (
                <p className="mt-1 text-xs text-slate-400" data-guesses=""><span className="font-bold text-slate-300">Guessed: </span>{d.notes.map(noteWords).join(' ')}</p>
              )}
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-400" data-facts="">
                {countedWords(d, zone).map((s) => <li key={s}>{s}</li>)}
              </ul>
              <p className="mt-2 text-xs text-slate-400" data-rule=""><span className="font-bold text-slate-300">How this is counted: </span>{RULE}</p>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

/**
 * The Month screen's Checking card, for the month the screen is on. It starts folded, what is open
 * stays open as the month is stepped, and folding it puts the words away with the chart. The envelopes' typical month takes real work (every
 * complete month on record), so it is worked out only while the card is open.
 */
export function CheckingFold({ y, m }) {
  const { instances, templates, plan, prefs } = useData()
  const today = useToday()
  const [open, setOpen] = useState(false)
  const [words, setWords] = useState(false)
  const d = useMemo(() => checkingMonth({ instances, templates, today, y, m }), [instances, templates, today, y, m])
  const anchor = prefs?.regimeAnchor || null
  const anchorKey = anchor ? `${anchor.year}-${anchor.month}` : ''
  const minBurnOverride = prefs?.minBurnOverride ?? null
  const zone = useMemo(() => {
    if (!open) return null
    let basis = null
    try { basis = localStorage.getItem(BASIS_KEY) } catch { /* no storage: the last 12 months */ }
    const figures = typicalFigures({ templates, instances, today, anchor, minBurnOverride, basis })
    return zoneOf(figures, plan?.envelopes?.length ? plan.envelopes : DEFAULT_ENVELOPES)
  }, [open, templates, instances, today, anchorKey, minBurnOverride, plan])
  return <CheckingView d={d} zone={zone} open={open} words={words} onOpen={() => { if (open) setWords(false); setOpen(!open) }} onWords={() => setWords((v) => !v)} />
}
