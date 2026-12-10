// Shared pieces of the Health, Flow and Long views: the verdict chip, a card
// frame, chart styling and a tooltip that names the month in full. Display-only.
import { Label, ReferenceLine, ResponsiveContainer } from 'recharts'
import { getNiceTickValues, getTickValuesFixedDomain } from 'recharts-scale' // recharts' own tick choice (a dependency of recharts)
import { Card, Chip } from '../../components/ui'
import { fmt, fmtSigned } from '../../lib/money'
import { monthName, monthShort, niceStep, spanName, dollars, roundToTotal } from '../../lib/advisor'

// The app's own good and bad; neither is ever the only signal (a sign, mark or word goes with it).
export const GOOD = '#34d399'
export const BAD = '#f87171'
export const LINE = '#38bdf8'
export const MUTED = '#64748b'
export const GRID = '#1e293b'
// Labels and values in text colours, at 11 px or more.
export const tick = { fill: '#94a3b8', fontSize: 11 }
/** A yardstick line's label. `others`: the values of the chart's other yardstick lines, which its text keeps clear of. */
export const refLabel = (value, position = 'insideTopLeft', others = []) => ({ value, position, others, fill: '#cbd5e1', fontSize: 11, content: KeptInLabel })
/**
 * Where a yardstick line's label goes when a chart has two: the upper line's label just above it
 * at the right, the lower line's just below it at the left, so each points away from the other
 * line and the two never meet, however close the lines sit on the scale. (Recharts' "insideBottom"
 * places text above a horizontal line, "insideTop" below it.)
 */
export const ABOVE = 'insideBottomRight'
export const BELOW = 'insideTopLeft'
/**
 * Measured in Chrome at 11 px: a label placed above its line reaches 15 px above the line. A
 * line nearer the top of the chart than that (a scale that runs far below zero puts "on track"
 * at the very top) would cut the label at the chart's edge, so that label goes just below its
 * line instead, still at the right: apart from the lower line's label, which is at the left.
 */
export const ROOM_ABOVE = 15
export const BELOW_RIGHT = 'insideTopRight'
export const fitPosition = (position, lineY) => (position === ABOVE && lineY < ROOM_ABOVE ? BELOW_RIGHT : position)
/**
 * Measured in Chrome at 11 px: a label placed below its line has its text from 2.8 px to 16 px
 * below the line. When another yardstick line runs inside that band, its dashes go through the text
 * (two lines a few pixels apart at the very top of a scale that runs far below zero), so the label
 * goes below that line instead, and past any further one the same way. A line above the label, or
 * one in the 2.8 px between its own line and its text, leaves it where it is.
 */
export const TEXT_FROM_BELOW = 2.8
export const REACH_BELOW = 16
export function clearBelow(lineY, otherYs) {
  let y = lineY
  for (const o of otherYs.filter(Number.isFinite).sort((a, b) => a - b)) if (o - y > TEXT_FROM_BELOW && o - y < REACH_BELOW) y = o
  return y
}
const BELOW_ITS_LINE = [BELOW, BELOW_RIGHT]
export function KeptInLabel({ others = [], yScale, ...props }) {
  const lineY = props.viewBox?.y ?? ROOM_ABOVE
  const position = fitPosition(props.position, lineY)
  const y = BELOW_ITS_LINE.includes(position) && yScale ? clearBelow(lineY, others.map((v) => yScale(v))) : lineY
  return <Label {...props} content={undefined} position={position} viewBox={y === lineY ? props.viewBox : { ...props.viewBox, y }} />
}
/**
 * A chart's yardstick lines, each a dashed recharts ReferenceLine with its label. Put in a chart as
 * `<Customized component={<Yardsticks lines={[...]} />} />`: recharts hands a Customized element the
 * chart's own y scale, and each label is given it with the other lines' values, so it can see where
 * they are drawn. `lines`: [{ y, stroke, text, position }].
 */
export function Yardsticks({ lines, yAxisMap }) {
  const yScale = yAxisMap?.[0]?.scale
  return lines.map((line) => (
    <ReferenceLine key={line.text} y={line.y} stroke={line.stroke} strokeDasharray="4 3"
      label={{ ...refLabel(line.text, line.position, lines.filter((o) => o !== line).map((o) => o.y)), yScale }} />
  ))
}

/** Cents to "$1,234" / "-$1,234". */
export const usd = (c) => fmtSigned((c || 0) / 100)
/** Cents to "+$1,234" / "-$1,234" / "$0". */
export const usdSigned = (c) => (Math.round((c || 0) / 100) > 0 ? `+${fmt(c / 100)}` : fmtSigned((c || 0) / 100))
/** Cents to "$1,234" with no sign. */
export const usdAbs = (c) => fmt((c || 0) / 100)
/** Axis money from cents: "$500", "$1.5k". */
export const axisUsd = (c) => {
  const v = c / 100, a = Math.abs(v)
  const sign = v < 0 && Math.round(a) !== 0 ? '-' : ''
  if (a < 1000) return `${sign}$${Math.round(a)}`
  return `${sign}$${(a / 1000).toFixed(a < 10000 ? 1 : 0).replace(/\.0$/, '')}k`
}
/**
 * How wide a line of axis text draws at `px`: measured with the page's own font where a canvas can,
 * else estimated on the wide side, so a label is taken for too wide whenever it might be.
 */
let measureCtx, measureFamily
export function textWidth(s, px = 11) {
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null
      if (measureCtx) measureFamily = getComputedStyle(document.body).fontFamily
    } catch { measureCtx = null }
  }
  if (measureCtx) {
    measureCtx.font = `${px}px ${measureFamily}`
    return measureCtx.measureText(s).width
  }
  let em = 0
  for (const ch of s) em += /[iljtfrI.,;:!|' ()]/.test(ch) ? 0.32 : /[mwMW@%]/.test(ch) ? 0.9 : /[A-Z]/.test(ch) ? 0.7 : /[0-9]/.test(ch) ? 0.58 : 0.56
  return em * px
}
/**
 * The width a y axis needs so its widest label (11 px) is drawn whole: `least` (44 px, or the 40 px
 * Health's share axes always had) unless a label needs more. `room` is the space the label needs past
 * its own width inside the axis: the tick and its gap (8 px) less any chart margin left of the axis.
 */
export function axisWidthFor(labels, room, least = 44) {
  return Math.max(least, Math.ceil(Math.max(0, ...labels.map((s) => textWidth(s)))) + room)
}
/** A chart's money or share axis with no margin left of it: its label needs the tick and gap, 8 px, past itself. */
export const AXIS_ROOM = 8
/**
 * The labels recharts draws on a number axis given a domain but no ticks of its own (recharts 2,
 * getTicksOfScale). Each end of the domain applies to the data's lowest or highest value: a number
 * reaches at least that far, a function is called with it, 'auto' is the value itself. With an 'auto'
 * end, five nice ticks across the ends (around the one value, where they meet); with both ends set,
 * ticks from the low end by a round step, and the high end itself. Whole numbers only when
 * `allowDecimals` is false. Each tick as `format` writes it; recharts may leave some out where they
 * crowd, never adds one.
 */
export function autoAxisLabels(values, domain, format, allowDecimals = true) {
  return autoAxisTicks(values, domain, allowDecimals).map(format)
}
/** The tick values autoAxisLabels writes; the first and last are the ends of the scale recharts draws. */
export function autoAxisTicks(values, [lo, hi], allowDecimals = true) {
  const v = values.filter((x) => Number.isFinite(x))
  if (!v.length) return []
  const end = (spec, d, pick) => (typeof spec === 'number' ? pick(spec, d) : typeof spec === 'function' ? spec(d) : d)
  const ends = [end(lo, Math.min(...v), Math.min), end(hi, Math.max(...v), Math.max)]
  return lo === 'auto' || hi === 'auto' ? getNiceTickValues(ends, 5, allowDecimals) : getTickValuesFixedDomain(ends, 5, allowDecimals)
}
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * A money axis (cents) that always holds $0: its ends are whole steps past the highest and
 * lowest values (a step is 1, 2 or 5 times a power of ten dollars, at least $1), and a tick sits
 * on every step. So every tick is a distinct round figure, bars for short months hang below the
 * zero line and the rest rise above it, whatever the values: all equal, all below zero, all zero,
 * or one. The top is at least one step above zero, so the zero line is never the plot's top edge.
 * With nothing but zero the axis runs from $0 to $1. `values` may hold nulls.
 */
export function zeroScale(values) {
  const v = values.filter((x) => Number.isFinite(x))
  const top = Math.max(0, ...v), bottom = Math.min(0, ...v)
  const step = niceStep((top - bottom) / 4, 1)
  // a value below zero exactly on a step gets one more step under it, so a line there is not lost in the x-axis
  const lo = Math.floor(bottom / step) * step - (bottom < 0 && bottom % step === 0 ? step : 0)
  // at least one step above zero, so the zero line sits inside the plot even when every value is short
  const hi = Math.max(Math.ceil(top / step) * step, step)
  const ticks = []
  for (let t = lo; t <= hi; t += step) ticks.push(t)
  return { domain: [lo, hi], ticks }
}

/**
 * How much of a cash or savings figure is carried from an earlier month, and from which: "" when
 * nothing is; ", of which $10,000 is Larkspur Savings Balance carried from February 2027" for one
 * account; ", of which $10,500 is carried: A $10,000 from February 2027; B $500 from January 2027".
 * The parts are rounded to add to the total printed before them (largest remainder).
 */
export function carriedWords(carried = []) {
  if (!carried.length) return ''
  if (carried.length === 1) return `, of which ${usd(carried[0].v)} is ${carried[0].name} carried from ${monthName(carried[0].from)}`
  const sum = carried.reduce((s, c) => s + c.v, 0)
  const shown = roundToTotal(carried.map((c) => c.v / 100), dollars(sum))
  return `, of which ${usd(sum)} is carried: ${carried.map((c, i) => `${c.name} ${usd(shown[i] * 100)} from ${monthName(c.from)}`).join('; ')}`
}

/**
 * The accounts left out of a cash figure for having no balance entered for too long, in words, or
 * "": each by name with the last month typed, then what would count it again and, given
 * `ifEntered` ({ cash, months }), what the figure would be with it at its last figure: the cash
 * printed beside it plus the figure printed here, so the three add up as printed.
 */
export function missingWords(missing = [], ifEntered = null) {
  if (!missing.length) return ''
  const each = missing.map((x) => (x.last
    ? ` ${x.name} has no balance entered since ${monthName(x.last)}, so it is left out.`
    : ` ${x.name} has no balance entered yet, so it is left out.`)).join('')
  const one = missing.length === 1
  const add = missing.reduce((s, x) => s + x.v, 0)
  const at = one ? `its last figure, ${usd(add)}` : `their last figures, ${usd(add)} in all`
  const total = ifEntered == null ? null : usd((dollars(ifEntered.cash - add) + dollars(add)) * 100)
  const would = ifEntered == null ? ''
    : ifEntered.months != null ? `; at ${at}, the cushion would be ${ifEntered.months} months (${total})`
      : `; at ${at}, the cash would be ${total}`
  return `${each} Enter this month's balance to count ${one ? 'it' : 'them'} again${would}.`
}

/**
 * The long gaps in the middle of a cash history, in words, or "": "Savings had no balance entered
 * from June to September 2026; those months use its May 2026 figure, and their dots are hollow."
 */
export function gapWords(gaps = []) {
  return gaps.map((g) => ` ${g.name} had no balance entered from ${spanName([g.first, g.last])}; those months use its ${monthName(g.from)} figure, and their dots are hollow.`).join('')
}

/**
 * Where each account the latest cash leaves out dropped out of the cash history, in words, or "":
 * "From April 2026 on, Savings is left out." Why it is left out ("no balance entered since …") is said
 * once, by missingWords beside it; an account that drops out in the latest month itself (`latest`,
 * { y, m }) is said there only.
 */
export function dropWords(dropped = [], latest = null) {
  return dropped.filter((d) => d.from && !(latest && d.from.y === latest.y && d.from.m === latest.m))
    .map((d) => ` From ${monthName(d.from)} on, ${d.name} is left out.`).join('')
}

/**
 * Whether the missions and the cushion read the same savings, in one sentence, or "" with no
 * savings figure for missions: "Every mission and this cushion draw on the same money." only when
 * the figures match and no savings account is left out; otherwise what each reads.
 */
export function sameMoneyWords(same, leftOut = []) {
  if (!same) return ''
  if (same.same) return ' Every mission and this cushion draw on the same money.'
  const out = leftOut.length ? ` and leaves ${leftOut.join(' and ')} out` : ''
  return ` Missions are measured against ${usd(same.missions)} of savings (${monthName(same.at)}, as on the Missions tab); this cushion counts ${usd(same.cushion)} of savings${out}.`
}

/** Whether every value a chart draws (nulls aside) prints as zero, so its bars have no height. */
export const allZero = (values, prints = (x) => Math.round(x / 100)) => {
  const v = values.filter((x) => Number.isFinite(x))
  return v.length > 0 && v.every((x) => prints(x) === 0)
}

/** The line under a chart whose every value is zero, so it does not read as empty. */
export function ZeroNote({ children }) {
  return <p className="mt-1 text-xs text-slate-300" data-zero-note>{children}</p>
}
export { monthName, monthShort }

const VERDICTS = {
  ok: { tone: 'green', icon: '✓', word: 'On track' },
  watch: { tone: 'amber', icon: '◐', word: 'Watch' },
  act: { tone: 'red', icon: '!', word: 'Act' },
}

/** A verdict as an icon and a word, never colour alone. No verdict reads as what is missing. */
export function VerdictChip({ verdict, missing = 'Not enough data' }) {
  const v = VERDICTS[verdict]
  if (!v) return <Chip tone="slate" className="shrink-0 whitespace-nowrap"><span aria-hidden="true">–</span>{missing}</Chip>
  return <Chip tone={v.tone} className="shrink-0 whitespace-nowrap"><span aria-hidden="true">{v.icon}</span>{v.word}</Chip>
}

/** A section card with a title, an optional right-hand chip, and its body. */
export function Panel({ title, chip, children, className = '' }) {
  return (
    <Card className={`mt-4 p-4 ${className}`}>
      <div className="flex items-start justify-between gap-2" data-panel={title}>
        <h2 className="text-sm font-black uppercase tracking-wide text-slate-300">{title}</h2>
        {chip}
      </div>
      {children}
    </Card>
  )
}

/** One vital sign: its figure, its verdict, a chart of its history with the yardstick drawn on it, and the yardstick in words. */
/**
 * A vital sign: its figure and verdict, the words about this household's own figures (`sub` above the
 * chart, `facts` under the yardstick), and the general rule (`note`) folded under "How this is counted".
 */
export function Vital({ title, figure, sub, verdict, missing, chart, yardstick, facts, note }) {
  return (
    <Panel title={title} chip={<VerdictChip verdict={verdict} missing={missing} />}>
      <div className="mt-2 font-mono text-2xl font-extrabold text-slate-100">{figure}</div>
      {sub && <p className="mt-1 text-xs text-slate-400">{sub}</p>}
      {chart && <div className="mt-3">{chart}</div>}
      {yardstick && <p className="mt-2 text-xs text-slate-400"><span className="font-bold text-slate-300">Yardstick: </span>{yardstick}</p>}
      {facts && <p className="mt-1 text-xs text-slate-400" data-facts>{facts}</p>}
      <Fold>{note}</Fold>
    </Panel>
  )
}

/**
 * The general rule behind a card, closed until asked for: a native disclosure (a button to keyboards
 * and screen readers, with its open state announced), at least 44 px tall, its state kept nowhere.
 * Nothing when there is no rule to show.
 */
export function Fold({ children }) {
  if (!children) return null
  return (
    <details className="group mt-1" data-fold>
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-1.5 rounded-lg text-xs font-bold text-slate-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="inline-block w-3 transition-transform group-open:rotate-90">›</span>How this is counted
      </summary>
      <p className="pb-1 text-xs text-slate-500">{children}</p>
    </details>
  )
}

export function ChartBox({ height = 150, children }) {
  return <ResponsiveContainer width="100%" height={height}>{children}</ResponsiveContainer>
}

/** A swatch and a name, for a chart's legend. `hollow` draws a dashed outline. */
export function Key({ color, children, hollow = false, line = false }) {
  const swatch = line
    ? <span className="inline-block h-0.5 w-4" style={{ background: color }} />
    : <span className="inline-block h-3 w-3 rounded-sm" style={hollow ? { border: `2px dashed ${color}` } : { background: color }} />
  return <span className="inline-flex items-center gap-1.5 text-xs text-slate-300">{swatch}{children}</span>
}

export const tipBox = { background: '#0f172a', border: '1px solid #334155', borderRadius: 12, padding: '8px 10px', fontSize: 12 }

/**
 * A tooltip that names the month in full, then the lines `lines(point)` gives
 * as [label, value]. Every point carries its own { y, m }.
 */
export function MonthTip({ active, payload, lines }) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  return (
    <div style={tipBox}>
      <div className="text-slate-400">{d.title || monthName(d)}</div>
      {lines(d).map(([k, v]) => (
        <div key={k} className="text-slate-100">{k}: <span className="font-mono">{v}</span></div>
      ))}
    </div>
  )
}

/** A dot for a line point: hollow when the reading is an estimate, small and solid otherwise. */
export function ReadingDot({ cx, cy, payload, dataKey, stroke = LINE }) {
  if (cx == null || cy == null || payload?.[dataKey] == null) return null
  // a month that leaves an account out is a square, hollow when part of it is carried too
  if (payload.partial) {
    return payload.estimated
      ? <rect x={cx - 3.5} y={cy - 3.5} width={7} height={7} fill="#0f172a" stroke={stroke} strokeWidth={2} data-dot="left-out" />
      : <rect x={cx - 3.5} y={cy - 3.5} width={7} height={7} fill={stroke} data-dot="left-out" />
  }
  return payload.estimated
    ? <circle cx={cx} cy={cy} r={3.5} fill="#0f172a" stroke={stroke} strokeWidth={2} />
    : <circle cx={cx} cy={cy} r={2} fill={stroke} />
}

/** A short line of what the card lacks, in place of a chart or figure. */
export function Lacks({ children }) {
  return <p className="mt-2 rounded-xl bg-slate-800/60 px-3 py-2 text-xs text-slate-400">{children}</p>
}
