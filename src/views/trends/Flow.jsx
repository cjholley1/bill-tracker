// Flow: where a typical month's income goes, what was kept month by month, the
// levers that moved most, and what the kept money could do. Every figure comes
// from lib/advisor. Display-only.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ComposedChart, Bar, Line, Cell, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine } from 'recharts'
import {
  typicalMonth, keptByMonth, keptPace, levers, missionsRead, cushionReach, spanName, dollars, MIN_MONTHS, YARDSTICKS,
} from '../../lib/advisor'
import {
  Panel, Fold, ChartBox, MonthTip, Lacks, Key, ZeroNote, tick, usd, usdAbs, usdSigned, axisUsd, plural, monthName, monthShort,
  zeroScale, allZero, axisWidthFor, AXIS_ROOM, textWidth, GOOD, BAD, LINE, GRID, MUTED,
} from './parts'

export function Flow({ L, missions }) {
  const tm = useMemo(() => typicalMonth(L), [L])
  const kept = useMemo(() => keptByMonth(L).map((p) => ({ ...p, label: monthShort(p) })), [L])
  const lv = useMemo(() => levers(L).slice(0, 8), [L])
  const ms = useMemo(() => missionsRead(L, missions), [L, missions])
  const reach = useMemo(() => cushionReach(L), [L])
  const pace = keptPace(L)
  const keptScale = zeroScale(kept.flatMap((p) => [p.kept, p.avg]))

  return (
    <>
      <Panel title="Where a typical month goes">
        {!tm.n ? <Lacks>There is no complete month on record yet.</Lacks> : <TypicalMonth tm={tm} />}
      </Panel>

      <Panel title="Kept, month by month">
        {!kept.length ? <Lacks>There is no complete month on record yet.</Lacks> : (
          <>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              <Key color={GOOD}>Kept that month (▼ red when short)</Key>
              <Key color="#e2e8f0" line>Average of up to 12 months to it</Key>
            </div>
            <div className="mt-2">
              <ChartBox height={190}>
                <ComposedChart data={kept} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="label" tick={tick} interval="preserveStartEnd" minTickGap={24} />
                  <YAxis tick={tick} width={axisWidthFor(keptScale.ticks.map(axisUsd), AXIS_ROOM)} tickFormatter={axisUsd} domain={keptScale.domain} ticks={keptScale.ticks} interval={0} />
                  <Tooltip cursor={{ fill: GRID, opacity: 0.5 }}
                    content={<MonthTip lines={(d) => [['Kept', d.kept == null ? 'nothing on record' : usdSigned(d.kept)], [`Average, ${plural(d.avgN, 'month')} to here`, usdSigned(d.avg)]]} />} />
                  <ReferenceLine y={0} stroke={MUTED} />
                  <Bar dataKey="kept" name="Kept" isAnimationActive={false}>
                    {kept.map((p, i) => <Cell key={i} fill={p.kept == null ? MUTED : p.kept >= 0 ? GOOD : BAD} />)}
                  </Bar>
                  <Line dataKey="avg" name="12-month average" stroke="#e2e8f0" strokeWidth={2} dot={false} isAnimationActive={false} />
                </ComposedChart>
              </ChartBox>
            </div>
            {allZero(kept.map((p) => p.kept)) && <ZeroNote>Every month kept exactly $0, so its bars have no height.</ZeroNote>}
            <p className="mt-2 text-xs text-slate-400">
              {`On average ${usdSigned(pace)} a month over ${spanName(kept.filter((p) => p.kept != null))}. Kept is income less spending: what was moved to savings or left in the account.`}
            </p>
          </>
        )}
      </Panel>

      <Panel title={lv.length && !fullYears(lv[0]) ? 'Levers: what moved against the months before' : 'Levers: what moved against the year before'}>
        {!lv.length ? (
          <Lacks>{`This needs ${MIN_MONTHS} complete months in each of the last two years, and a group whose spending moved by $5 a month or more.`}</Lacks>
        ) : <Levers rows={lv} />}
      </Panel>

      <Panel title="What the kept money could do">
        <Missions ms={ms} />
        <CushionReach reach={reach} />
      </Panel>
    </>
  )
}

/** A part below zero, as the list prints it (whole dollars), and what it was, in words. */
function belowWords(p) {
  const a = `$${(-p.shown).toLocaleString()}`
  if (p.kind === 'savings') return `${a} taken out of savings`
  if (p.kind === 'left') return `${a} out of the account`
  return `${a} from ${p.label} being below zero (refunds larger than its spending, or bills on cards with no card payment)`
}
// Red stripes: a part below zero, on the strip and on its chip in the list, so the two match by pattern as well as colour.
// They lean the other way from Moved to savings' green stripes (135deg), so the two differ without colour too.
const BELOW_FILL = { background: `repeating-linear-gradient(45deg, ${BAD} 0 4px, #7f1d1d 4px 7px)` }

function TypicalMonth({ tm }) {
  // The bar is where money went: the parts above zero. They add to income plus
  // whatever the parts below zero brought in (money taken out of savings or the
  // account, refunds), so those are drawn in red on a strip under the bar: income,
  // then each of them, the same length as the bar.
  const drawn = tm.parts.filter((p) => p.total > 0)
  // (a part that prints as $0 is too thin to see, and is left out of the strip)
  const below = tm.parts.filter((p) => p.total < 0 && p.shown < 0)
  // The strip's sum in the figures the list prints: income, plus each part below zero, makes the whole bar.
  const incomeD = Math.round(tm.income / 100)
  const barD = incomeD + below.reduce((s, p) => s - p.shown, 0)
  const drawnSum = drawn.reduce((s, p) => s + p.total, 0)
  const scale = Math.max(tm.incomeTotal, drawnSum)
  const at = (v) => `${scale > 0 ? (v / scale) * 100 : 0}%`
  // The mark is for one thing only: spending greater than income.
  const over = tm.spendTotal > tm.incomeTotal
  // Moved to savings is the app's green, striped so it stays apart from any green-ish group beside it.
  const fill = (p) => (p.total < 0 && p.shown < 0 ? BELOW_FILL : p.kind === 'group' ? { background: p.color }
    : p.kind === 'savings' ? { background: `repeating-linear-gradient(135deg, ${GOOD} 0 5px, #065f46 5px 8px)` }
      : { border: `2px dashed ${GOOD}` })
  return (
    <>
      <p className="mt-2 text-sm text-slate-300">
        {`Income of ${usd(tm.income)} in a typical month, ${spanName(tm.window)}.`}
      </p>
      <div className="relative mt-3">
        <div className="flex h-11 w-full overflow-hidden rounded-lg bg-slate-800" role="img"
          aria-label={tm.parts.map((p) => `${p.label} ${usd(p.cents)}`).join(', ')}>
          {drawn.map((p) => (
            <div key={p.key} title={`${p.label}: ${usd(p.cents)} a month`} className="h-full shrink-0"
              style={{ width: at(p.total), boxSizing: 'border-box', ...fill(p) }} />
          ))}
        </div>
        {below.length > 0 && (
          <div className="mt-1 flex h-3 w-full overflow-hidden rounded-sm bg-slate-800" role="img" data-sources
            aria-label={`Paid for by income ${usd(tm.income)}, then ${below.map((p) => `${p.label} ${usd(-p.cents)}`).join(', ')}`}>
            <div className="h-full shrink-0 bg-slate-500" style={{ width: at(tm.incomeTotal) }} title={`Income: ${usd(tm.income)} a month`} />
            {below.map((p) => (
              <div key={p.key} data-below={p.key} className="h-full shrink-0 border-l-2 border-slate-950" title={`${p.label}: ${usd(p.cents)} a month`}
                style={{ width: at(-p.total), boxSizing: 'border-box', ...BELOW_FILL }} />
            ))}
          </div>
        )}
        {over && (
          <div data-mark className="absolute -top-1 bottom-[-4px] w-0.5 bg-slate-100" style={{ left: at(tm.incomeTotal) }}
            title="Where income ran out" />
        )}
      </div>
      {below.length > 0 && (
        <p className="mt-1 text-xs text-slate-300" data-below-note>
          {`The striped strip under the bar is what paid for it: income $${incomeD.toLocaleString()} + ${below.map(belowWords).join(' + ')} = $${barD.toLocaleString()}, the whole bar. In the list, a part below zero has ▼ and a minus sign, and the strip's stripes on its chip.`}
        </p>
      )}
      {over && <p className="mt-1 text-xs text-slate-300" data-mark-note>The white mark is where income ran out: more went out than came in.</p>}
      <ul className="mt-3 divide-y divide-slate-800">
        {tm.parts.map((p) => (
          <li key={p.key} className="flex items-center gap-2 py-1.5 text-sm" data-part={p.key}>
            <span className="inline-block h-3 w-3 shrink-0 rounded-sm" style={fill(p)} />
            <span className="min-w-0 flex-1 break-words text-slate-200">{p.label}</span>
            <span className={`font-mono ${p.shown < 0 ? 'text-red-400' : 'text-slate-100'}`}>
              {p.shown < 0 ? '▼ ' : ''}{p.shown < 0 ? '-' : ''}${Math.abs(p.shown).toLocaleString()}
            </span>
            <span className="w-11 text-right font-mono text-xs text-slate-400">{p.pct == null ? '' : `${p.pct}%`}</span>
          </li>
        ))}
        <li className="flex items-center gap-2 py-1.5 text-sm font-bold">
          <span className="inline-block h-3 w-3 shrink-0" />
          <span className="flex-1 text-slate-200">Income</span>
          <span className="font-mono text-slate-100">${Math.round(tm.income / 100).toLocaleString()}</span>
          <span className="w-11 text-right font-mono text-xs text-slate-400">100%</span>
        </li>
      </ul>
      <Fold>
        Your own groups, largest first, with every rental folded into Rentals and past six into Other. Bills on cards sit in their own group and come off Credit Card. Moved to savings is transfers into savings less any taken out.
      </Fold>
    </>
  )
}

function Levers({ rows }) {
  const max = Math.max(...rows.map((r) => Math.abs(r.delta)))
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <Key color={BAD}>▲ spending more</Key>
        <Key color={GOOD}>▼ spending less</Key>
      </div>
      <p className="mt-2 text-xs text-slate-400" data-facts>{leverWindowWords(rows[0])}</p>
      <ul className="mt-2 space-y-1.5">
        {rows.map((r) => {
          const up = r.delta > 0
          const w = `${(Math.abs(r.delta) / max) * 50}%`
          const perMonth = Math.abs(r.step)
          return (
            <li key={r.group} className="text-sm" data-lever={r.group}
              title={`${r.group}: ${usd(r.then)} a month in the ${r.priorN} months before, ${usd(r.now)} a month in the last ${r.n}`}>
              {/* The group's name is the owner's own and may be long: it has its own line and wraps, never cut short. */}
              <span className="block break-words text-slate-200" data-lever-name>{r.group}</span>
              <span className="mt-0.5 grid grid-cols-[1fr_auto] items-center gap-2">
                <span className="relative h-5">
                  <span className="absolute inset-y-0 left-1/2 w-px bg-slate-600" />
                  <span className="absolute inset-y-0.5 rounded-sm" style={{ background: up ? BAD : GOOD, width: w, ...(up ? { left: '50%' } : { right: '50%' }) }} />
                </span>
                <span className="text-right font-mono text-xs leading-tight text-slate-100">
                  {up ? '▲' : '▼'} ${perMonth.toLocaleString()}/mo<br /><span className="text-slate-400">${(perMonth * 12).toLocaleString()}/yr</span>
                </span>
              </span>
            </li>
          )
        })}
      </ul>
      <Fold>Each group's average spending a month in the one span against the other, rentals folded into one. A year is twelve times the month.</Fold>
    </>
  )
}

/** Both spans of complete months Levers compares are a full year. */
export const fullYears = (r) => r.n >= 12 && r.priorN >= 12

/** The months Levers compares, always stated: a span shorter than a year is said to be one. */
export function leverWindowWords(r) {
  const words = `The last ${plural(r.n, 'complete month')} against the ${plural(r.priorN, 'month')} before them`
  return fullYears(r) ? `${words}.` : `${words}: not a full year on both sides.`
}

/**
 * Whether the pace kept covers a mission, and by how much it falls short, from the two figures
 * printed beside it (whole dollars a month): the shortfall is the printed need less the printed
 * pace, so the sentence never disagrees with the bars' own figures. A pace below the need is short
 * by the difference, even when the need prints as $0 (a pace below zero is short by itself). With
 * no complete month there is no pace: a need of $1 or more says so, and one under $1 is still met.
 */
export function paceWords(need, pace) {
  const n = dollars(need), p = pace == null ? 0 : dollars(pace)
  const met = n <= 0 ? '✓ Under $1 a month is still needed.' : '✓ The pace kept covers it on its own.'
  if (pace == null) return n <= 0 ? met : '! There is no complete month on record yet, so no pace kept to set against it.'
  return p >= n ? met : `! Short by ${usdAbs((n - p) * 100)} a month at the pace kept.`
}

function PaceBars({ need, pace }) {
  const top = Math.max(need, pace > 0 ? pace : 0, 1)
  const bar = (v, color) => <span className="block h-2.5 rounded-sm" style={{ width: `${Math.max(0, (v / top) * 100)}%`, background: color }} />
  return (
    <div className="mt-1.5 grid grid-cols-[5.5rem_1fr_auto] items-center gap-x-2 gap-y-1 text-xs">
      <span className="text-slate-400">Needs</span>{bar(need, LINE)}<span className="font-mono text-slate-100">{usdAbs(need)}/mo</span>
      <span className="text-slate-400">Being kept</span>{bar(pace, dollars(pace) >= dollars(need) ? GOOD : BAD)}<span className="font-mono text-slate-100">{usdSigned(pace)}/mo</span>
    </div>
  )
}

/**
 * The savings figure every mission is measured against (the one Projections uses), in words that
 * cannot be read as today's when it is older: "Savings now: $10,000 (March 2027)" only when typed
 * this month; otherwise "Savings as last entered (January 2026): $10,000", or, when the app's
 * estimate has moved it from what was typed, "Savings estimated for March 2027 from the balance last
 * entered (January 2026)". When the cushion leaves the account out, it says so.
 */
export function savingsWords(s) {
  const figure = usd(s.savings)
  // a savings balance typed as $0 after the month Projections reads: Projections skips $0 rows
  const head = s.zeroed ? `Savings were entered as $0 in ${monthName(s.zeroed)}; missions are still measured against ${figure} from ${monthName(s)}`
    : s.current && !s.estimated ? `Savings now: ${figure} (${monthName(s)})`
    : !s.estimated ? `Savings as last entered (${monthName(s)}): ${figure}`
      : !s.typed ? `Savings as the app filled it in for ${monthName(s)}, with no balance typed yet: ${figure}`
        : s.typedSum === s.savings ? `Savings as last entered (${monthName(s.typed)}): ${figure}`
          : `Savings estimated for ${monthName(s)} from the balance last entered (${monthName(s.typed)}): ${figure}`
  const out = s.leftOut.length ? ` The cushion on Health leaves ${s.leftOut.join(' and ')} out until a balance is entered.` : ''
  return `${head}.${out} Every mission is measured against this one balance, as on the Missions tab.`
}

function Missions({ ms }) {
  if (!ms.rows.length) return <Lacks>No active mission with a target and a month. Set one up on the Missions tab.</Lacks>
  return (
    <>
      <p className="mt-2 text-sm text-slate-300">
        {ms.savings
          ? savingsWords(ms.savings)
          : 'No savings balance is on record, so the pace a mission needs cannot be worked out.'}
      </p>
      <ul className="mt-2 divide-y divide-slate-800">
        {ms.rows.map((r) => (
          <li key={r.id} className="py-2" data-mission={r.id}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 break-words text-sm font-bold text-slate-100">{r.description || 'Untitled'}</span>
              <span className="shrink-0 font-mono text-sm text-slate-200">{usdAbs(r.target)}</span>
            </div>
            <div className="text-xs text-slate-400">{`by ${monthName(r.at)}${r.months > 0 ? `, ${plural(r.months, 'month')} away` : r.months === 0 ? ', this month' : ''}`}</div>
            {r.passed ? <p className="mt-1 text-xs text-slate-300">Its month has gone by.</p>
              : r.reached ? <p className="mt-1 text-xs text-emerald-400">✓ Savings already cover it.</p>
                : r.need == null ? null
                  : (
                    <>
                      <PaceBars need={r.need} pace={ms.pace ?? 0} />
                      <p className="mt-1 text-xs text-slate-300">{paceWords(r.need, ms.pace)}</p>
                    </>
                  )}
          </li>
        ))}
      </ul>
      <Fold>The pace kept is the average of the last complete months, up to 12, and it is shared: every mission and the cushion draw on the same money. Every active mission is listed here; the figure to save each month on the Missions tab counts only the missions ticked there.</Fold>
    </>
  )
}

/**
 * Where the cushion bar's marker labels go, on a bar `width` px wide with the markers at `pcts` (per
 * cent of it, lowest first): null while they sit centred over their lines, as they always have, with
 * at least CENTRED_GAP px between neighbours: 6, as when they are set apart, so never closer than a
 * clear gap (at 4 px, "3 mo 6 mo" still read as one phrase, its gap like the space inside a label). Where centred labels would come
 * closer, each label's left
 * edge in px from its own line instead: the first ends MARK_OFF px left of its line (or starts at the
 * bar's left end when there is no room for that), and each next one starts MARK_OFF px right of its
 * line, or MARK_GAP px after the one before it if that is further right. So no two ever meet.
 */
const CENTRED_GAP = 6, MARK_GAP = 6, MARK_OFF = 3
export function markerLefts(pcts, words, width) {
  if (!width) return null
  const x = pcts.map((p) => (p / 100) * width), w = words.map((t) => textWidth(t))
  const centred = x.map((xi, i) => xi - w[i] / 2)
  if (centred.every((l, i) => i === 0 || l >= centred[i - 1] + w[i - 1] + CENTRED_GAP)) return null
  const lefts = []
  x.forEach((xi, i) => lefts.push(i === 0 ? Math.max(0, xi - MARK_OFF - w[0]) : Math.max(xi + MARK_OFF, lefts[i - 1] + w[i - 1] + MARK_GAP)))
  return lefts.map((l, i) => l - x[i])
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

function CushionReach({ reach }) {
  const [barRef, barWidth] = useWidth()
  if (reach.cash == null) return <Lacks>No checking or savings balance is on record, so the months to a cushion cannot be worked out.</Lacks>
  if (reach.cash.cash == null) return <Lacks>No checking or savings balance counts now (Health's cushion says which accounts need one), so the months to a cushion cannot be worked out.</Lacks>
  if (reach.avgSpend == null) return <Lacks>There is no complete month of spending to size a cushion against.</Lacks>
  const targets = [reach.three, reach.six]
  const top = Math.max(reach.cash.cash, reach.six.target) * 1.05
  const pctOf = (v) => Math.max(0, Math.min(100, (v / top) * 100))
  const at = (v) => `${pctOf(v)}%`
  const lefts = markerLefts(targets.map((t) => pctOf(t.target)), targets.map((t) => `${t.months} mo`), barWidth)
  return (
    <div className="mt-4">
      <h3 className="text-xs font-black uppercase tracking-wide text-slate-400">Months to a cushion</h3>
      <div ref={barRef} className="relative mt-6 h-5 rounded-md bg-slate-800" role="img"
        aria-label={`Cash ${usd(reach.cash.cash)}; three months ${usd(reach.three.target)}; six months ${usd(reach.six.target)}`}>
        <div className="h-full rounded-md" style={{ width: at(reach.cash.cash), background: LINE }} title={`Checking and savings: ${usd(reach.cash.cash)}`} />
        {targets.map((t, i) => (
          <div key={t.months} className="absolute -top-5 bottom-0" style={{ left: at(t.target) }}>
            <div className="absolute bottom-0 h-7 w-0.5 -translate-x-1/2 bg-slate-100" />
            {lefts
              ? <div className="absolute -top-0.5 whitespace-nowrap text-[11px] text-slate-300" style={{ left: lefts[i] }}>{t.months} mo</div>
              : <div className="absolute -top-0.5 -translate-x-1/2 whitespace-nowrap text-[11px] text-slate-300">{t.months} mo</div>}
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <Key color={LINE}>{`Checking and savings, ${usd(reach.cash.cash)}`}</Key>
        <Key color="#f1f5f9" line>{`${YARDSTICKS.cushion.watch} and ${YARDSTICKS.cushion.onTrack} months of spending`}</Key>
      </div>
      <ul className="mt-2 space-y-1 text-sm text-slate-200">
        {targets.map((t) => (
          <li key={t.months} data-reach={t.months}>
            <span className="font-bold">{`${t.months} months (${usdAbs(t.target)}): `}</span>
            {t.monthsToGo === 0 ? (t.within ? `✓ already there as Health rounds it; the cash is ${usdAbs((dollars(t.target) - dollars(reach.cash.cash)) * 100)} short of it in dollars.` : '✓ already there.')
              : t.monthsToGo == null ? `not at the pace kept: ${reach.pace == null || reach.pace <= 0 ? 'nothing is being kept' : 'too slow'}.`
                : `${plural(t.monthsToGo, 'month')} at the pace kept, by ${monthName(t.at)}.`}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-slate-400" data-facts>
        {`Spending of ${usd(reach.avgSpend)} a month; the pace kept is ${usdSigned(reach.pace)} a month, as if all of it went to the cushion.`}
      </p>
    </div>
  )
}
