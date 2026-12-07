// Long view: what each calendar year kept, the seasons, cash over time against
// the cushion lines, and each rental as a business. Every figure comes from
// lib/advisor. Display-only.
import { useMemo, useState } from 'react'
import { BarChart, Bar, LineChart, Line, Cell, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine } from 'recharts'
import { yearsRead, seasonsRead, cashSeries, healthRead, rentalBusiness, dollars, YARDSTICKS, MONTH_LETTERS, CARRY_MONTHS } from '../../lib/advisor'
import {
  Panel, Fold, ChartBox, MonthTip, ReadingDot, Lacks, Key, tick, refLabel, ABOVE, BELOW, usd, usdAbs, usdSigned, axisUsd, axisWidthFor, plural,
  monthName, monthShort, zeroScale, allZero, ZeroNote, carriedWords, missingWords, gapWords, dropWords, GOOD, BAD, LINE, GRID, MUTED,
} from './parts'

// A money axis here sits at the chart's left edge (no margin): its label needs the tick and gap, 8 px, past itself.
const MONEY_ROOM = 8
// Three series that are not groups: drawn from the validated set, in order.
const C_IN = '#338ced', C_OUT = '#e76624', C_KEPT = '#00a888'
// The seasons' diverging scale, short to kept. Short months also carry a "−" mark.
// "Kept, least" is a blue so it stays apart from "short, least" for red-green
// colour-blind readers (Machado model, CIE76: 40 and 30 apart, was 8 and 4).
export const BAND_COLORS = { [-3]: '#b91c1c', [-2]: '#dc5a5a', [-1]: '#7a4a52', 1: '#306090', 2: '#2f9c7a', 3: '#34d399' }

export function LongView({ L }) {
  const years = useMemo(() => yearsRead(L), [L])
  const seasons = useMemo(() => seasonsRead(L), [L])
  const cash = useMemo(() => cashSeries(L).map((p) => ({ ...p, label: monthShort(p) })), [L])
  const health = useMemo(() => healthRead(L), [L])
  const avgSpend = health.cushion.avgSpend
  const rentals = useMemo(() => rentalBusiness(L), [L])

  return (
    <>
      <Panel title="What each year kept">
        {!years.length ? <Lacks>There is no complete month on record yet.</Lacks> : <Years years={years} />}
      </Panel>

      <Panel title="Seasons">
        {!years.length ? <Lacks>There is no complete month on record yet.</Lacks> : <Seasons s={seasons} />}
      </Panel>

      <Panel title="Cash you could reach">
        {!cash.length ? (health.cushion.cash
          ? <Lacks>{`No checking or savings balance has been typed, so there is no line to draw.${missingWords(health.cushion.cash.missing, health.cushion.ifEntered)}`}</Lacks>
          : <Lacks>No checking or savings balance is on record. Type a balance on the Month screen to see this.</Lacks>
        ) : <Cash cash={cash} avgSpend={avgSpend} n={health.totals.n} latest={health.cushion.cash} gaps={health.cushion.gaps} dropped={health.cushion.dropped} ifEntered={health.cushion.ifEntered} />}
      </Panel>

      <Panel title="Each rental as a business">
        {!rentals.length ? <Lacks>No rental group has rows in the last 12 complete months. Rental groups are set in Settings.</Lacks>
          : <Rentals rows={rentals} />}
      </Panel>
    </>
  )
}

/** A year's kept as printed beside its in and out: the printed in less the printed out, in cents. */
export const keptPrinted = (y) => (dollars(y.income) - dollars(y.spend)) * 100

function Years({ years }) {
  const data = years.map((y) => ({ ...y, label: y.n === 12 ? String(y.y) : `${y.y}*`, title: y.n === 12 ? String(y.y) : `${y.y}, ${plural(y.n, 'month')} on record` }))
  const short = years.filter((y) => y.n < 12)
  const values = years.flatMap((y) => [y.income, y.spend, y.kept])
  const scale = zeroScale(values)
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <Key color={C_IN}>Came in</Key><Key color={C_OUT}>Went out</Key><Key color={C_KEPT}>Kept</Key>
      </div>
      <div className="mt-2">
        <ChartBox height={200}>
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="label" tick={tick} />
            <YAxis tick={tick} width={axisWidthFor(scale.ticks.map(axisUsd), MONEY_ROOM)} tickFormatter={axisUsd} domain={scale.domain} ticks={scale.ticks} interval={0} />
            <Tooltip cursor={{ fill: GRID, opacity: 0.5 }}
              content={<MonthTip lines={(d) => [['Came in', usd(d.income)], ['Went out', usd(d.spend)], ['Kept', usdSigned(keptPrinted(d))]]} />} />
            <ReferenceLine y={0} stroke={MUTED} />
            <Bar dataKey="income" name="Came in" fill={C_IN} isAnimationActive={false} />
            <Bar dataKey="spend" name="Went out" fill={C_OUT} isAnimationActive={false} />
            <Bar dataKey="kept" name="Kept" fill={C_KEPT} isAnimationActive={false} />
          </BarChart>
        </ChartBox>
      </div>
      {allZero(values) && <ZeroNote>Nothing came in or went out in any year on record, so the bars have no height.</ZeroNote>}
      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-400">
            <th className="py-1 font-bold">Year</th><th className="py-1 text-right font-bold">In</th>
            <th className="py-1 text-right font-bold">Out</th><th className="py-1 text-right font-bold">Kept</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800 font-mono">
          {years.map((y) => (
            <tr key={y.y} data-year={y.y}>
              <td className="py-1.5 font-sans text-slate-200">{y.n === 12 ? y.y : `${y.y}*`}</td>
              <td className="py-1.5 text-right text-slate-100">{usd(y.income)}</td>
              <td className="py-1.5 text-right text-slate-100">{usd(y.spend)}</td>
              <td className={`py-1.5 text-right ${keptPrinted(y) < 0 ? 'text-red-400' : 'text-slate-100'}`}>{keptPrinted(y) < 0 ? '▼ ' : ''}{usdSigned(keptPrinted(y))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {short.length > 0 && (
        <p className="mt-2 text-xs text-slate-500">{`* Part of a year: ${short.map((y) => `${y.y} has ${plural(y.n, 'complete month')}`).join('; ')}. The current month is left out until it ends.`}</p>
      )}
    </>
  )
}

// The grid is drawn in its own units: wide enough that 11-unit text renders at
// 11 px or more on a 360 px screen (the card's inner width there is about 296 px).
const GW = 290, LABEL_W = 36, CW = (GW - LABEL_W) / 12, CH = 22, HEAD = 16

function Seasons({ s }) {
  const cells = s.rows.flatMap((r) => r.cells)
  const latest = [...cells].reverse().find((c) => c.kept != null)
  const [pick, setPick] = useState(null)
  const shown = pick || latest
  const height = HEAD + s.rows.length * CH
  const at = (e) => {
    const box = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - box.left) / box.width) * GW, y = ((e.clientY - box.top) / box.height) * height
    const col = Math.floor((x - LABEL_W) / CW), row = Math.floor((y - HEAD) / CH)
    const c = s.rows[row]?.cells[col]
    if (c && c.kept != null) setPick(c)
  }
  const edges = [-2, -1, 0, 1, 2].map((k) => k * s.step)
  return (
    <>
      <svg viewBox={`0 0 ${GW} ${height}`} className="mt-3 w-full touch-none select-none" role="img"
        aria-label="What each month kept, one row per year" onPointerDown={at} onPointerMove={(e) => e.buttons && at(e)}>
        {MONTH_LETTERS.map((l, i) => (
          <text key={i} x={LABEL_W + i * CW + CW / 2} y={11} textAnchor="middle" fontSize={11} fill="#94a3b8">{l}</text>
        ))}
        {s.rows.map((r, ri) => (
          <g key={r.y}>
            <text x={0} y={HEAD + ri * CH + CH / 2 + 4} fontSize={11} fill="#cbd5e1">{r.y}</text>
            {r.cells.map((c, ci) => {
              const x = LABEL_W + ci * CW + 1, y = HEAD + ri * CH + 1, w = CW - 2, h = CH - 2
              const on = shown && shown.idx === c.idx
              return (
                <g key={ci} data-cell={`${c.y}-${c.m}`} data-band={c.band}>
                  <title>{c.kept == null ? `${monthName(c)}: ${c.pending ? 'not over yet' : 'nothing on record'}` : `${monthName(c)}: ${c.kept < 0 ? `short ${usdAbs(c.kept)}` : `kept ${usdAbs(c.kept)}`}`}</title>
                  {c.kept == null
                    ? <rect x={x + 0.5} y={y + 0.5} width={w - 1} height={h - 1} rx={3} fill="none" stroke="#334155" />
                    : <rect x={x} y={y} width={w} height={h} rx={3} fill={BAND_COLORS[c.band]} stroke={on ? '#f8fafc' : 'none'} strokeWidth={2} />}
                  {c.kept != null && c.kept < 0 && <text x={x + w / 2} y={y + h / 2 + 4} textAnchor="middle" fontSize={12} fontWeight={900} fill="#f8fafc">−</text>}
                </g>
              )
            })}
          </g>
        ))}
      </svg>
      <p className="mt-1 min-h-[1.25rem] text-sm text-slate-200" data-testid="season-readout">
        {shown ? `${monthName(shown)}: ${shown.kept < 0 ? `▼ short ${usdAbs(shown.kept)}` : `kept ${usdAbs(shown.kept)}`}` : ''}
      </p>
      <div className="mt-2" aria-label="Scale">
        <div className="flex">
          {[-3, -2, -1, 1, 2, 3].map((b) => (
            <span key={b} className="flex h-4 flex-1 items-center justify-center text-[11px] font-black text-slate-50" style={{ background: BAND_COLORS[b] }}>{b < 0 ? '−' : ''}</span>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[11px] text-slate-300">
          <span>{`short ${usdAbs(edges[4])}+`}</span><span>0</span><span>{`kept ${usdAbs(edges[4])}+`}</span>
        </div>
        <p className="mt-1 text-xs text-slate-500">{`Each step is ${usdAbs(s.step)}. Short months carry a − mark. Tap or drag across the grid to read a month; an empty square is a month with nothing on record, or one not over yet.`}</p>
      </div>
    </>
  )
}

function Cash({ cash, avgSpend, n, latest, gaps, dropped, ifEntered }) {
  const lines = avgSpend == null ? [] : [YARDSTICKS.cushion.watch, YARDSTICKS.cushion.onTrack].map((k) => ({ k, v: k * avgSpend }))
  const est = cash.some((p) => p.estimated), part = cash.some((p) => p.partial)
  // the on-track line, with a little room above it for its label, stays in view
  const scale = zeroScale([...cash.map((p) => p.cash), ...lines.map((l) => l.v * 1.05)])
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <Key color={LINE} line>Checking and savings</Key>
        {lines.length > 0 && <Key color={GOOD} line>{`${YARDSTICKS.cushion.onTrack} months of spending`}</Key>}
        {lines.length > 0 && <Key color={BAD} line>{`${YARDSTICKS.cushion.watch} months`}</Key>}
      </div>
      <div className="mt-2">
        <ChartBox height={200}>
          <LineChart data={cash} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="label" tick={tick} interval="preserveStartEnd" minTickGap={24} />
            <YAxis tick={tick} width={axisWidthFor(scale.ticks.map(axisUsd), MONEY_ROOM)} tickFormatter={axisUsd} domain={scale.domain} ticks={scale.ticks} interval={0} />
            <Tooltip content={<MonthTip lines={(d) => [['Checking and savings', `${usd(d.cash)}${d.estimated ? ' (estimated)' : ''}${d.partial ? ' (an account left out)' : ''}`],
              ...(d.months == null ? [] : [['Months of spending', String(d.months)]])]} />} />
            {lines.map(({ k, v }) => (
              <ReferenceLine key={k} y={v} stroke={k === YARDSTICKS.cushion.onTrack ? GOOD : BAD} strokeDasharray="4 3"
                label={refLabel(`${k} mo ${usdAbs(v)}`, k === YARDSTICKS.cushion.onTrack ? ABOVE : BELOW)} />
            ))}
            <Line type="monotone" dataKey="cash" name="Checking and savings" stroke={LINE} strokeWidth={2.5} isAnimationActive={false}
              connectNulls={false} dot={<ReadingDot dataKey="cash" />} activeDot={{ r: 4 }} />
          </LineChart>
        </ChartBox>
      </div>
      {allZero(cash.map((p) => p.cash)) && <ZeroNote>Every balance on record is $0, so the line runs along the zero line.</ZeroNote>}
      <p className="mt-2 text-xs text-slate-400" data-facts>
        {`${lines.length ? ` The lines are ${YARDSTICKS.cushion.watch} and ${YARDSTICKS.cushion.onTrack} times spending of ${usd(avgSpend)} a month (the last ${n === 12 ? '12 complete months' : plural(n, 'complete month')}).` : ' There is no complete month of spending to draw the cushion lines from.'}${est ? ' A hollow dot is a month whose balance was not typed, using the last one typed.' : ''}${part ? ' A square dot is a month that leaves an account out.' : ''}${gapWords(gaps)}${dropWords(dropped, latest)}${!latest ? '' : latest.cash == null ? ` Nothing counts in ${monthName(latest)}, so the line stops before it.${missingWords(latest.missing, ifEntered)}` : latest.carried.length || latest.missing.length ? ` The latest, ${usd(latest.cash)} in ${monthName(latest)}${carriedWords(latest.carried)}.${missingWords(latest.missing, ifEntered)}` : ''}`.trim()}
      </p>
      <Fold>{`Cash is every checking and savings balance row, by month. A month whose balance was not typed uses the last one typed; at the end of the record that lasts ${plural(CARRY_MONTHS, 'month')} past the last one typed, and after that the account is left out until a balance is entered.`}</Fold>
    </>
  )
}

function Rentals({ rows }) {
  return (
    <>
      <ul className="mt-2 divide-y divide-slate-800">
        {rows.map((r) => (
          <li key={r.name} className="py-3" data-rental={r.name}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 break-words text-sm font-bold text-slate-100">{r.name}</span>
              <span className={`shrink-0 font-mono text-sm ${r.net < 0 ? 'text-red-400' : 'text-slate-100'}`}>{r.net < 0 ? '▼ ' : ''}{usdSigned(r.shown * 100)} a month</span>
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-400">
              {r.months < 12 && <span>{`Average over ${plural(r.months, 'month')} on record`}</span>}
              <span>{`Rent came in ${r.monthsIn} of ${r.months} months`}</span>
              <span>{r.costShare == null ? 'No rent came in' : `Spending ${r.costShare}% of rent`}</span>
            </div>
            <div className="mt-1">
              <ChartBox height={64}>
                <BarChart data={r.history.map((p) => ({ ...p, label: monthShort(p) }))} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
                  <YAxis hide domain={zeroScale(r.history.map((p) => p.net)).domain} />
                  <ReferenceLine y={0} stroke={MUTED} />
                  <Tooltip cursor={{ fill: GRID, opacity: 0.5 }} wrapperStyle={{ zIndex: 10 }}
                    content={<MonthTip lines={(d) => [['After its costs', d.net == null ? 'nothing on record' : usdSigned(d.net)], ['Rent came in', d.rentIn ? 'yes' : 'no']]} />} />
                  <Bar dataKey="net" name="After its costs" isAnimationActive={false}>
                    {r.history.map((p, i) => <Cell key={i} fill={p.net == null ? MUTED : p.net >= 0 ? GOOD : BAD} />)}
                  </Bar>
                </BarChart>
              </ChartBox>
            </div>
            {allZero(r.history.map((p) => p.net)) && <ZeroNote>It came to exactly $0 after its costs every month on record, so its bars have no height.</ZeroNote>}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-slate-400" data-facts>{`The last ${plural(rows[0].n, 'complete month')}, one bar a month.`}</p>
      <Fold>
        {`Bars below the line are months it cost more than it brought in. Spending as a share of rent is shown without a rule of thumb: the usual one leaves the mortgage out, and nothing stored says which bill is the mortgage.`}
      </Fold>
    </>
  )
}

