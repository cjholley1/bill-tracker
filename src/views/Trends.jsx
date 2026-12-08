import { useMemo, useState } from 'react'
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, Cell, XAxis, YAxis, Text,
  Tooltip, CartesianGrid, ReferenceLine, LabelList,
} from 'recharts'
import { useData } from '../lib/DataContext'
import { buildLedger } from '../lib/advisor'
import { accountKindOf } from '../lib/projections'
import { Health } from './trends/Health'
import { Flow } from './trends/Flow'
import { LongView } from './trends/LongView'
import { textWidth, axisWidthFor, autoAxisLabels, autoAxisTicks } from './trends/parts'
import { trailingMonths, monthKey, MONTHS } from '../lib/dates'
import { useToday } from '../lib/useToday'
import { fmt, fmtSigned } from '../lib/money'
import { byMonth, monthTotals } from '../lib/calc'
import { PROPERTY_CATEGORIES, CATEGORY_EMOJI } from '../lib/status'
import { Card } from '../components/ui'
import { useDropChartMeasure } from '../components/chartMeasure'
import {
  categoryTotals, cardSpend, cardShortfall, axisMoney, checkingBalance, monthsBackToFirst, readRange, writeRange,
  readView, writeView,
} from '../lib/trends'

// The four views, Health first and the default. All charts is the screen as it was.
export const VIEWS = [['health', 'Health'], ['flow', 'Flow'], ['long', 'Long view'], ['all', 'All charts']]
const VIEW_KEYS = VIEWS.map(([k]) => k)

// 'All' has no fixed length: it reaches back to the first month that holds data.
const RANGES = [['12m', 12], ['24m', 24], ['All', null]]
const RANGE_KEYS = RANGES.map(([k]) => k)

const tickStyle = { fill: '#64748b', fontSize: 11 } // axis text no smaller than 11 px
// Twelve month names at 11 px do not fit side by side on a phone: every month keeps its tick, and
// every other one is named, counting back from the latest so the newest month always is.
export const everyOtherMonth = (count) => (value, i) => ((count - 1 - i) % 2 === 0 ? value : '')

// The category chart's names are the owner's own and may be long. Each sits on one line, cut to the
// room the axis has with an ellipsis, and the chart lists every cut name in full under it (a phone
// has no hover). Widths are measured as textWidth does (parts.jsx), so a name is cut whenever it
// might not fit.
const CAT_AXIS = 92 // the axis's width
const CAT_ROOM = 90 // the widest a name may draw, left of the tick
// Each bar's figure (10 px) sits LABEL_OFF px past its bar's end. The chart keeps 36 px right of the
// plot, as before, wherever every figure fits inside the chart with it (catRightFor); where one would
// run past the chart's edge, the least room that fits them all. catRight is the room for the widest
// figure past the plot's very end, with a pixel to spare: enough at any width, and what the chart
// keeps until its width is known.
const LABEL_OFF = 5
const CAT_LEFT = 8
// how far a figure may end past the chart's edge and still count as fitting in the 36 px the chart has
// always kept: half a pixel, inside the last letter's own blank side (the page check's allowance too)
const EDGE_SLACK = 0.5
export const catRight = (values) => Math.max(36, Math.ceil(Math.max(0, ...values.map((v) => textWidth(axisMoney(v), 10)))) + LABEL_OFF + 1)
/**
 * The room right of the category chart's plot, for a chart drawn `svgWidth` px wide. recharts' default
 * scale runs from the lowest tick to the highest (autoAxisTicks on RECHARTS_DOMAIN); a bar at a fraction f
 * of it ends f of the plot's width past the plot's left, the plot being the chart less the left margin,
 * the names' axis and this room r. Its figure ends LABEL_OFF and its own width past that, so it ends
 * `slack` px past the chart's edge or less when r >= A - (A - LABEL_OFF - width + slack) / f, A the chart
 * less the left margin and the axis. 36 px where every figure fits in it to EDGE_SLACK (as before);
 * else the least room where every figure ends inside the chart, with no slack (the measure can be a
 * tenth of a pixel out).
 * (A figure of a bar below zero is drawn left of its end, inside the plot.)
 */
export function catRightFor(values, svgWidth) {
  const worst = catRight(values)
  const v = values.filter((x) => Number.isFinite(x))
  if (!(svgWidth > 0) || !v.length) return worst
  const ticks = autoAxisTicks(v, RECHARTS_DOMAIN)
  const lo = ticks[0], hi = ticks[ticks.length - 1]
  if (!(hi > lo)) return worst
  const A = svgWidth - CAT_LEFT - CAT_AXIS
  const bars = v.filter((x) => x >= 0 && x > lo).map((x) => [Math.min(1, (x - lo) / (hi - lo)), textWidth(axisMoney(x), 10)])
  const need = (slack) => Math.max(36, ...bars.map(([f, w]) => A - (A - LABEL_OFF - w + slack) / f))
  if (need(EDGE_SLACK) <= 36) return 36
  return Math.min(worst, Math.ceil(need(0) - 1e-9))
}
export { textWidth }
/** The name as the axis shows it: whole when it fits on one line, else cut with an ellipsis. */
export function fitName(name, room = CAT_ROOM) {
  if (textWidth(name) <= room) return name
  let cut = [...name]
  while (cut.length > 1 && textWidth(`${cut.join('').trimEnd()}…`) > room) cut = cut.slice(0, -1)
  return `${cut.join('').trimEnd()}…`
}
/**
 * A cut name that keeps its end after the ellipsis, in each of END_KINDS ways, best first: its last
 * word ("Ente…family"), its last two words, then its last 12 letters down to 3; null where a way does not
 * work. Each keeps at least three letters of the start, leaves something out, and fits the room.
 */
const END_KINDS = 12
export function endCuts(name, room) {
  const text = name.trim(), words = text.split(/\s+/)
  const ends = [words.length > 1 && words.at(-1), words.length > 2 && words.slice(-2).join(' ')]
  for (let k = 12; k >= 3; k--) ends.push([...text].slice(-k).join('').trimStart())
  return ends.map((end) => {
    if (!end || end.length >= text.length) return null
    const before = text.slice(0, text.length - end.length).trimEnd()
    let head = [...before]
    while (head.length > 3 && textWidth(`${head.join('').trimEnd()}…${end}`) > room) head = head.slice(0, -1)
    const start = head.join('').trimEnd()
    return [...start].length >= 3 && start !== before && textWidth(`${start}…${end}`) <= room ? `${start}…${end}` : null
  })
}
/**
 * The label each category name gets on the axis: no two the same, so each cut label stands for one
 * name. A name is whole when it fits, else cut (fitName). Cut names that come out the same, or as
 * another group's whole name, are told apart by their ends: each, in turn through the ways endCuts
 * has, takes the first that is its own (no other name of the lot comes out the same that way, and
 * no label already has it); one that none of them sets apart is numbered after its cut, in turn
 * ("Entertai… (1)", "Entertai… (2)"), skipping any number whose label some other name already has.
 */
export function axisNames(names, room = CAT_ROOM) {
  const all = [...new Set(names)]
  const label = new Map(all.map((n) => [n, fitName(n, room)]))
  const lots = new Map()
  for (const n of all) lots.set(label.get(n), [...(lots.get(label.get(n)) || []), n])
  const clashes = [...lots.values()].filter((lot) => lot.length > 1).map((lot) => lot.filter((n) => label.get(n) !== n))
  const taken = new Set(all.filter((n) => !clashes.some((lot) => lot.includes(n))).map((n) => label.get(n)))
  const give = (n, l) => { label.set(n, l); taken.add(l) }
  for (const lot of clashes) {
    const ways = new Map(lot.map((n) => [n, endCuts(n, room)]))
    let left = lot
    for (let k = 0; k < END_KINDS && left.length; k++) {
      const c = left.map((n) => ways.get(n)[k])
      const own = left.filter((_, i) => c[i] && !taken.has(c[i]) && c.indexOf(c[i]) === c.lastIndexOf(c[i]))
      for (const n of own) give(n, ways.get(n)[k])
      left = left.filter((n) => !own.includes(n))
    }
    let k = 1
    for (const n of left) {
      let c
      do { c = `${fitName(n, room - textWidth(` (${k})`))} (${k})`; k++ } while (taken.has(c))
      give(n, c)
    }
  }
  return label
}
/**
 * The width a money axis needs so its widest label is drawn whole: 44 px (as before) unless a label
 * at 11 px is wider than that leaves room for. The labels are the ticks recharts picks for the data on
 * its default domain, [0, 'auto']: from 0 or the lowest value, whichever is lower, to the highest value
 * (not to 0: months all below zero, and all alike, give a domain of one value), five nice ticks across
 * it, each as axisMoney writes it.
 */
export const RECHARTS_DOMAIN = [0, 'auto']
export function moneyAxisWidth(values) {
  // the label ends 8 px left of the axis line (tick 6, margin 2); the chart's own 5 px margin is room too
  return axisWidthFor(autoAxisLabels(values, RECHARTS_DOMAIN, axisMoney), 4)
}
/** A category axis label: its own label from `labels` (axisNames), else the name cut to fit. */
export function CategoryTick({ payload, labels, ...props }) {
  const { width: _w, height: _h, tickFormatter: _f, visibleTicksCount: _v, verticalAnchor: _va, ...rest } = props
  const name = String(payload.value)
  return <Text {...rest} verticalAnchor="middle">{labels?.get(name) ?? fitName(name)}</Text>
}
// itemStyle is not optional: recharts colors tooltip rows from the series' own
// fill/stroke and falls back to BLACK when there isn't one. The bar charts below
// color per-Cell rather than on the <Bar>, so their readouts came out black on
// the near-black panel (1.18:1). Naming the color keeps every row legible no
// matter how a series is filled.
const tooltipStyle = {
  contentStyle: { background: '#0f172a', border: '1px solid #334155', borderRadius: 12, fontSize: 12 },
  labelStyle: { color: '#94a3b8' },
  itemStyle: { color: '#e2e8f0' },
}
// recharts paints a light-gray (#ccc) full-height slab behind a tapped bar unless
// told otherwise, which hides the bar on this dark card. Bar charts take this one.
const barTooltipStyle = { ...tooltipStyle, cursor: { fill: '#1e293b', opacity: 0.5 } }
const money = (v) => fmtSigned(v)
const label = ({ y, m }) => `${MONTHS[m - 1]} ${String(y).slice(2)}`
// the rows a month's income and spending are counted from: no transfers, no balances
const flowRows = (list) => list.filter((i) => i.category !== 'Transfer' && i.type !== 'Balance')

// Year-over-year pair: current window keeps the app's spend red, the year-ago
// window is a recessive gray so it reads as the baseline, not a rival series.
const C_NOW = '#f87171'
const C_PRIOR = '#64748b'

const isCashFlow = (i) => i.category !== 'Transfer' && i.type !== 'Balance'
const isSpend = (i) => i.type === 'Expense' && i.category !== 'Transfer'

// "+$412" / "-$212"
const signed = (v) => (v > 0 ? `+${fmt(v)}` : fmtSigned(v))
const pctOf = (delta, base) => (base > 0 ? Math.round((delta / base) * 100) : null)
const pctText = (p) => `${p > 0 ? '+' : ''}${p}%`

function monthCashFlow(map, y, m) {
  const list = map.get(monthKey(y, m))
  if (!list) return null
  const t = monthTotals(list.filter(isCashFlow))
  return { income: t.income, spend: Math.abs(t.expense), net: t.net }
}

export function Trends() {
  useDropChartMeasure()
  const { instances, templates, missions } = useData()
  const today = useToday()
  const [view, setView] = useState(() => readView(VIEW_KEYS, 'health'))
  const pickView = (k) => { setView(k); writeView(k) }
  const ledger = useMemo(() => (view === 'all' ? null
    : buildLedger({ instances, templates, rentalGroups: PROPERTY_CATEGORIES, today })), [view, instances, templates, today])

  return (
    <div className="mx-auto max-w-xl px-4 pt-4 pb-nav">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-extrabold text-slate-100">📈 Trends</h1>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-1 rounded-xl bg-slate-800 p-1" role="tablist" aria-label="Trends view">
        {VIEWS.map(([k, name]) => (
          <button key={k} role="tab" aria-selected={view === k} onClick={() => pickView(k)}
            className={`min-h-[44px] rounded-lg px-1 text-xs font-bold leading-tight ${view === k ? 'bg-emerald-500 text-slate-950' : 'text-slate-300'}`}>
            {name}
          </button>
        ))}
      </div>
      {view === 'health' && <Health L={ledger} />}
      {view === 'flow' && <Flow L={ledger} missions={missions} />}
      {view === 'long' && <LongView L={ledger} />}
      {view === 'all' && <AllCharts />}
    </div>
  )
}

/** The Trends screen as it was before the four views, unchanged in what it shows. */
function AllCharts() {
  const { instances, templates } = useData()
  const today = useToday()
  const [rangeKey, setRangeKey] = useState(() => readRange(RANGE_KEYS))
  const pickRange = (k) => { setRangeKey(k); writeRange(k) }

  const map = useMemo(() => byMonth(instances), [instances])
  const n = RANGES.find(([k]) => k === rangeKey)[1] ?? monthsBackToFirst([...map.keys()], today)
  const templateByKey = useMemo(() => new Map(templates.map((t) => [t.key, t])), [templates])

  const months = useMemo(() => {
    const all = trailingMonths(n, today).filter(({ y, m }) => map.has(monthKey(y, m)))
    return all
  }, [n, map, today])

  const series = useMemo(() => months.map((ym) => {
    const list = map.get(monthKey(ym.y, ym.m)) || []
    const real = flowRows(list)
    const t = monthTotals(real)
    const chk = checkingBalance(list, templateByKey)
    // A rental's own bill counts against it even when it goes on a card: the
    // card payment is not filed under any rental, so nothing is counted twice.
    const rentals = list.filter((i) => PROPERTY_CATEGORIES.includes(i.category))
    const rt = monthTotals(rentals, { withCards: true })
    return { name: label(ym), net: Math.round(t.net), income: Math.round(t.income),
      spend: Math.round(t.expense), rentals: Math.round(rt.net),
      checking: chk ? Math.round(chk.value) : null, checkingEst: !!chk?.estimated }
  }), [months, map, templateByKey])

  const avgs = useMemo(() => {
    const t12 = trailingMonths(12, today).filter(({ y, m }) => map.has(monthKey(y, m)))
    let inc = 0, exp = 0
    for (const ym of t12) {
      const t = monthTotals((map.get(monthKey(ym.y, ym.m)) || [])
        .filter((i) => i.category !== 'Transfer' && i.type !== 'Balance'))
      inc += t.income; exp += t.expense
    }
    const k = t12.length || 1
    const onCards = t12.some(({ y, m }) => (map.get(monthKey(y, m)) || []).some((i) => i.onCard))
    return { income: inc / k, spend: exp / k, net: (inc + exp) / k, n: t12.length, onCards }
  }, [map, today])

  // the category chart's width as drawn (its container's, as recharts reports it), for the room right of its bars
  const [catWidth, setCatWidth] = useState(0)
  const catAvg = useMemo(() => {
    const t12 = trailingMonths(12, today).filter(({ y, m }) => map.has(monthKey(y, m)))
    const lists = t12.map((ym) => map.get(monthKey(ym.y, ym.m)))
    const sums = categoryTotals(lists, isSpend)
    const k = t12.length || 1
    const rows = [...sums.entries()].map(([cat, s]) => ({ name: cat, value: Math.round(s / k) }))
      .sort((a, b) => b.value - a.value)
    const labels = axisNames(rows.map((r) => r.name))
    const cut = rows.map((r) => [labels.get(r.name), r.name]).filter(([s, full]) => s !== full)
    return { rows, labels, cut, onCards: cardSpend(lists, isSpend) / k, short: cardShortfall(lists, isSpend) / k,
      anyOnCards: lists.some((l) => (l || []).some((i) => i.onCard)) }
  }, [map, today])

  // This month beside the same month a year ago.
  const vsLast = useMemo(() => ({
    now: monthCashFlow(map, today.y, today.m),
    then: monthCashFlow(map, today.y - 1, today.m),
    cards: [map.get(monthKey(today.y, today.m)), map.get(monthKey(today.y - 1, today.m))]
      .some((l) => (l || []).some((i) => i.onCard)),
  }), [map, today])

  // Last 12 complete months against the 12 before them, lined up Jan-vs-Jan.
  const yoy = useMemo(() => {
    const win = trailingMonths(24, today)
    const prior = win.slice(0, 12)
    const rows = win.slice(12).map((ym, idx) => {
      const p = prior[idx]
      const a = monthCashFlow(map, ym.y, ym.m)
      const b = monthCashFlow(map, p.y, p.m)
      return {
        name: MONTHS[ym.m - 1],
        now: a ? Math.round(a.spend) : null,
        prior: b ? Math.round(b.spend) : null,
        nowLabel: label(ym), priorLabel: label(p),
      }
    })
    // Total only months present in BOTH windows -- a short history would
    // otherwise weigh 12 months of spend against 3 and read as a huge jump.
    const paired = rows.filter((r) => r.now != null && r.prior != null)
    const sum = (k) => paired.reduce((s, r) => s + r[k], 0)
    const nowTotal = sum('now'), priorTotal = sum('prior')
    // a bar to draw: a month whose spending, rounded to the dollar as the bars are, is not $0. Without one
    // every bar has no height; `spent` says whether that is because there is no spending at all
    const drawn = rows.some((r) => !!r.now || !!r.prior)
    const spent = win.some((ym) => !!monthCashFlow(map, ym.y, ym.m)?.spend)
    return { rows, drawn, spent, nowTotal, priorTotal, delta: nowTotal - priorTotal, paired: paired.length,
      pct: pctOf(nowTotal - priorTotal, priorTotal), has: paired.length > 0 }
  }, [map, today])

  // Categories whose average monthly spend moved most between the two windows.
  const movers = useMemo(() => {
    const win = trailingMonths(24, today)
    const avgByCat = (ws) => {
      const lists = ws.map((ym) => map.get(monthKey(ym.y, ym.m))).filter(Boolean)
      const k = lists.length
      const sums = categoryTotals(lists, isSpend)
      const avg = new Map()
      for (const [c, s] of sums) avg.set(c, s / (k || 1))
      return { avg, n: k }
    }
    const A = avgByCat(win.slice(12)), B = avgByCat(win.slice(0, 12))
    const rows = [...new Set([...A.avg.keys(), ...B.avg.keys()])].map((cat) => {
      const now = A.avg.get(cat) || 0, then = B.avg.get(cat) || 0
      return { cat, now, then, delta: now - then, pct: pctOf(now - then, then) }
    }).filter((r) => Math.abs(r.delta) >= 5) // ignore rounding-level noise
    return {
      up: rows.filter((r) => r.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 5),
      down: rows.filter((r) => r.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 5),
      n: A.n, priorN: B.n,
    }
  }, [map, today])

  // A chart with nothing to draw says so in a line instead of drawing an empty frame.
  const noChecking = series.every((d) => d.checking == null)
  // a checking balance of $0 is on record, though this chart (as before) leaves $0 out
  const zeroChecking = noChecking && months.some(({ y, m }) => (map.get(monthKey(y, m)) || [])
    .some((i) => i.type === 'Balance' && i.amount === 0 && accountKindOf(templateByKey.get(i.templateKey) || { name: i.name }) === 'checking'))
  // no month in range holds income or spending (none on record, or only balance rows): a row of
  // zero-height bars would read as nothing. A month whose income and spending net to $0 is drawn.
  const noFlow = !months.some(({ y, m }) => { const t = monthTotals(flowRows(map.get(monthKey(y, m)) || [])); return t.income !== 0 || t.expense !== 0 })
  const noRentals = !months.some(({ y, m }) => (map.get(monthKey(y, m)) || []).some((i) => PROPERTY_CATEGORIES.includes(i.category)))

  const thisMonth = `${MONTHS[today.m - 1]} ${today.y}`
  const lastYear = `${MONTHS[today.m - 1]} ${today.y - 1}`

  return (
    <>
      <Card className="mt-4 grid grid-cols-3 divide-x divide-slate-800 text-center">
        <div className="p-3">
          <div className="font-mono font-bold text-emerald-400">{fmt(avgs.income)}</div>
          <div className="text-[10px] font-bold uppercase text-slate-500">Avg income</div>
        </div>
        <div className="p-3">
          <div className="font-mono font-bold text-red-400">{fmt(avgs.spend)}</div>
          <div className="text-[10px] font-bold uppercase text-slate-500">Avg spend</div>
        </div>
        <div className="p-3">
          <div className={`font-mono font-bold ${avgs.net >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{fmtSigned(avgs.net)}</div>
          <div className="text-[10px] font-bold uppercase text-slate-500">Avg net /mo</div>
        </div>
      </Card>
      <p className="mt-1 px-1 text-[10px] text-slate-600">Averages over last {avgs.n} complete months, transfers excluded.{avgs.onCards ? ' Bills on cards count once, in the card payment.' : ''}</p>

      <Card className="mt-4 p-4">
        <div className="mb-1 text-sm font-black uppercase tracking-wide text-slate-300">
          🔁 {thisMonth} vs {lastYear}
        </div>
        {!vsLast.now ? (
          <p className="mt-2 text-xs text-slate-500">Nothing scheduled for {thisMonth} yet.</p>
        ) : (
          <>
            <div className="divide-y divide-slate-800">
              <CompareRow label="Income" now={vsLast.now.income} then={vsLast.then?.income}
                tone="text-emerald-400" upIsGood />
              <CompareRow label="Expenses" now={vsLast.now.spend} then={vsLast.then?.spend}
                tone="text-red-400" />
              <CompareRow label="Net" now={vsLast.now.net} then={vsLast.then?.net} signed upIsGood
                tone={vsLast.now.net >= 0 ? 'text-emerald-400' : 'text-red-400'} />
            </div>
            <p className="mt-2 text-[10px] text-slate-600">
              {vsLast.then
                ? `This month counts everything scheduled, paid or not.${vsLast.cards ? ' Bills on cards count in the card payment.' : ''}`
                : `No ${lastYear} data to compare against.`}
            </p>
          </>
        )}
      </Card>

      {yoy.has && (
        <ChartCard
          title="📆 Spend this year vs last"
          height={200}
          empty={!yoy.drawn && (yoy.spent ? 'Spending in the last 24 complete months rounds to $0 in every month, so there is nothing to draw.' : 'No spending is on record in the last 24 complete months.')}
          legend={yoy.drawn &&
            <div className="flex gap-4">
              <Key color={C_NOW}>Last 12 mo</Key>
              <Key color={C_PRIOR}>12 mo before</Key>
            </div>
          }
          footer={yoy.drawn &&
            <div className="text-[11px] text-slate-500">
              <span className="font-mono text-slate-300">{fmt(yoy.nowTotal)}</span> vs{' '}
              <span className="font-mono">{fmt(yoy.priorTotal)}</span> —{' '}
              <span className={`font-mono font-bold ${yoy.delta > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                {signed(yoy.delta)}{yoy.pct != null && ` (${pctText(yoy.pct)})`}
              </span>
              {yoy.paired < 12 && <span className="text-slate-600"> · {yoy.paired} matched mo</span>}
            </div>
          }>
          <BarChart data={yoy.rows} barGap={2} barCategoryGap="18%">
            <CartesianGrid stroke="#1e293b" vertical={false} />
            <XAxis dataKey="name" tick={tickStyle} interval={0} tickFormatter={everyOtherMonth(yoy.rows.length)} />
            <YAxis tick={tickStyle} width={moneyAxisWidth(yoy.rows.flatMap((r) => [r.now, r.prior]))} tickFormatter={axisMoney} />
            <Tooltip content={<YoyTooltip />} cursor={{ fill: '#1e293b', opacity: 0.5 }} />
            <Bar dataKey="prior" name="12 mo before" fill={C_PRIOR} radius={[4, 4, 0, 0]} />
            <Bar dataKey="now" name="Last 12 mo" fill={C_NOW} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartCard>
      )}

      <Card className="mt-4 p-4">
        <div className="mb-1 text-sm font-black uppercase tracking-wide text-slate-300">🚨 Biggest movers</div>
        {!movers.up.length && !movers.down.length ? (
          <p className="mt-2 text-xs text-slate-500">Not enough history to compare yet.</p>
        ) : (
          <>
            <MoverList title="Spending more" rows={movers.up} dot={C_NOW} tone="text-red-400" />
            <MoverList title="Spending less" rows={movers.down} dot="#34d399" tone="text-emerald-400" />
          </>
        )}
        <p className="mt-3 text-[10px] text-slate-600">
          Avg spend per month over the last {movers.n} months vs the {movers.priorN} before them.
        </p>
      </Card>

      <div className="mt-4 flex items-center justify-between gap-2 px-1">
        <div className="text-[10px] font-bold uppercase leading-tight text-slate-500">
          Range for the next 3 charts
        </div>
        <div className="flex shrink-0 gap-1 rounded-xl bg-slate-800 p-1">
          {RANGES.map(([k]) => (
            <button key={k} onClick={() => pickRange(k)}
              className={`min-h-[44px] min-w-[44px] rounded-lg px-3 py-1.5 text-xs font-bold ${rangeKey === k ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'}`}>
              {k}
            </button>
          ))}
        </div>
      </div>

      <ChartCard title="🏦 Checking balance" empty={noChecking && (zeroChecking ? 'Every checking balance in this range is $0, and this chart leaves $0 out, so it has nothing to draw.' : 'No checking balance is on record in this range.')} footer={
        series.some((d) => d.checkingEst) && (
          <div className="text-[10px] text-slate-600">Hollow dots are estimates carried forward until a real balance is typed.</div>
        )}>
        <LineChart data={series}>
          <CartesianGrid stroke="#1e293b" vertical={false} />
          <XAxis dataKey="name" tick={tickStyle} interval="preserveStartEnd" />
          <YAxis tick={tickStyle} width={moneyAxisWidth(series.map((d) => d.checking))} tickFormatter={axisMoney} />
          <Tooltip {...tooltipStyle}
            formatter={(v, _name, item) => (item?.payload?.checkingEst ? `${money(v)} (estimated)` : money(v))} />
          <Line type="monotone" dataKey="checking" name="Total checking" stroke="#38bdf8" strokeWidth={2.5}
            connectNulls={false} dot={<EstimateDot />} activeDot={{ r: 4 }} />
        </LineChart>
      </ChartCard>

      <ChartCard title="💰 Monthly net cash flow" empty={noFlow && 'No income or spending is on record in this range.'}>
        <BarChart data={series}>
          <CartesianGrid stroke="#1e293b" vertical={false} />
          <XAxis dataKey="name" tick={tickStyle} interval="preserveStartEnd" />
          <YAxis tick={tickStyle} width={moneyAxisWidth(series.map((d) => d.net))} tickFormatter={axisMoney} />
          <Tooltip {...barTooltipStyle} formatter={money} />
          <ReferenceLine y={0} stroke="#475569" />
          <Bar dataKey="net" name="Net">
            {series.map((d, i) => <Cell key={i} fill={d.net >= 0 ? '#34d399' : '#f87171'} />)}
          </Bar>
        </BarChart>
      </ChartCard>

      <ChartCard title="🏠 Rental portfolio cash flow" empty={noRentals && 'No rental rows are on record in this range.'}>
        <BarChart data={series}>
          <CartesianGrid stroke="#1e293b" vertical={false} />
          <XAxis dataKey="name" tick={tickStyle} interval="preserveStartEnd" />
          <YAxis tick={tickStyle} width={moneyAxisWidth(series.map((d) => d.rentals))} tickFormatter={axisMoney} />
          <Tooltip {...barTooltipStyle} formatter={money} />
          <ReferenceLine y={0} stroke="#475569" />
          <Bar dataKey="rentals" name="Rentals net">
            {series.map((d, i) => <Cell key={i} fill={d.rentals >= 0 ? '#34d399' : '#f87171'} />)}
          </Bar>
        </BarChart>
      </ChartCard>

      <ChartCard title="📊 Avg monthly spend by category (12mo)" height={Math.max(180, catAvg.rows.length * 28)} onResize={(w) => setCatWidth(Math.round(w))}
        empty={!catAvg.rows.length && 'No spending is on record in the last 12 months.'}
        footer={(catAvg.anyOnCards || catAvg.cut.length > 0) && (
          <div className="text-[10px] text-slate-500">
            {catAvg.cut.length > 0 && <p className="mb-1 break-words text-[11px] text-slate-400" data-full-names>{`Names cut short on the chart: ${catAvg.cut.map(([s, full]) => `${s} is ${full}`).join('; ')}.`}</p>}
            {catAvg.anyOnCards && <>
            {`💳 ${fmt(catAvg.onCards)}/mo of bills go on cards. They show under their own category, so Credit Card here is the card payments less that.`}
            {catAvg.short > 0 && ` That is ${fmt(catAvg.short)}/mo more than the card payments here, so Credit Card shows $0 and that much is in no card payment.`}
            </>}
          </div>
        )}>
        <BarChart data={catAvg.rows} layout="vertical" margin={{ left: CAT_LEFT, right: catRightFor(catAvg.rows.map((r) => r.value), catWidth) }}>
          <XAxis type="number" tick={tickStyle} tickFormatter={axisMoney} />
          <YAxis type="category" dataKey="name" tick={<CategoryTick {...tickStyle} labels={catAvg.labels} />} width={CAT_AXIS} />
          <Tooltip {...barTooltipStyle} formatter={(v) => fmt(v)} />
          <Bar dataKey="value" name="Avg /mo" fill="#f87171" radius={[0, 6, 6, 0]}>
            <LabelList dataKey="value" position="right" offset={LABEL_OFF} formatter={axisMoney} fill="#94a3b8" fontSize={10} />
          </Bar>
        </BarChart>
      </ChartCard>
    </>
  )
}

function ChartCard({ title, children, height = 210, legend, footer, empty, onResize }) {
  return (
    <Card className="mt-4 p-4">
      <div className="mb-3 text-sm font-black uppercase tracking-wide text-slate-300">{title}</div>
      {legend && <div className="-mt-1 mb-2">{legend}</div>}
      {empty
        ? <p className="text-xs text-slate-400" data-chart-empty>{empty}</p>
        : <ResponsiveContainer width="100%" height={height} onResize={onResize}>{children}</ResponsiveContainer>}
      {footer && <div className="mt-2">{footer}</div>}
    </Card>
  )
}

// A month whose balance is a carried-forward guess is drawn hollow; recorded
// months get no marker so the line itself stays clean.
// Hollow dot for an estimated month. A recorded month also gets a small solid
// dot: with gaps on both sides the line has nothing to connect to and would
// otherwise not be drawn at all.
function EstimateDot({ cx, cy, payload }) {
  if (cx == null || cy == null || payload?.checking == null) return null
  return payload.checkingEst
    ? <circle cx={cx} cy={cy} r={3.5} fill="#0f172a" stroke="#38bdf8" strokeWidth={2} />
    : <circle cx={cx} cy={cy} r={1.75} fill="#38bdf8" stroke="none" />
}

function Key({ color, children }) {
  return (
    <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-slate-400">
      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} />
      {children}
    </span>
  )
}

// One metric this month, the same month last year, and the move between them.
function CompareRow({ label, now, then, tone, upIsGood = false, signed: isSigned = false }) {
  const show = (v) => (isSigned ? fmtSigned(v) : fmt(v))
  const delta = then == null ? null : now - then
  const flat = delta != null && Math.round(delta) === 0
  const pct = delta == null ? null : pctOf(delta, Math.abs(then))
  const chip = delta == null || flat
    ? 'bg-slate-500/15 text-slate-400'
    : (delta > 0) === upIsGood ? 'bg-emerald-500/15 text-emerald-400' : 'bg-red-500/15 text-red-400'

  return (
    <div className="flex items-center gap-2 py-2.5">
      <div className="w-[62px] shrink-0 text-[10px] font-bold uppercase text-slate-500">{label}</div>
      <div className="min-w-0 flex-1 text-right">
        <div className={`font-mono text-base font-bold ${tone}`}>{show(now)}</div>
        <div className="font-mono text-[10px] text-slate-600">{then == null ? 'no data last year' : `was ${show(then)}`}</div>
      </div>
      <div className="w-[86px] shrink-0 text-right">
        {delta == null ? (
          <span className="font-mono text-xs text-slate-600">—</span>
        ) : (
          <>
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold ${chip}`}>
              <span>{flat ? '·' : delta > 0 ? '↑' : '↓'}</span>
              <span className="font-mono">{fmt(delta)}</span>
            </span>
            {pct != null && pct !== 0 && !flat && (
              <div className="mt-0.5 font-mono text-[10px] text-slate-600">{pctText(pct)}</div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function MoverList({ title, rows, dot, tone }) {
  if (!rows.length) return null
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
        <span className="h-2 w-2 rounded-full" style={{ background: dot }} />
        {title}
      </div>
      <div className="divide-y divide-slate-800">
        {rows.map((r) => (
          <div key={r.cat} className="flex items-center gap-2 py-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm text-slate-200">{CATEGORY_EMOJI[r.cat] || '📁'} {r.cat}</div>
              <div className="font-mono text-[10px] text-slate-600">{fmt(r.now)}/mo · was {fmt(r.then)}</div>
            </div>
            <div className="shrink-0 text-right">
              <div className={`font-mono text-sm font-bold ${tone}`}>{signed(r.delta)}</div>
              <div className="font-mono text-[10px] text-slate-600">{r.pct == null ? 'new' : pctText(r.pct)}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function YoyTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  const delta = d.now != null && d.prior != null ? d.now - d.prior : null
  const line = (color, name, v) => (
    <div className="flex items-center gap-2">
      <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: color }} />
      <span className="text-slate-400">{name}</span>
      <span className="ml-auto font-mono text-slate-200">{v == null ? '—' : fmt(v)}</span>
    </div>
  )
  return (
    <div className="min-w-[150px] rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs">
      {line(C_NOW, d.nowLabel, d.now)}
      {line(C_PRIOR, d.priorLabel, d.prior)}
      {delta != null && (
        <div className={`mt-1.5 border-t border-slate-800 pt-1.5 font-mono font-bold ${delta > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
          {signed(delta)} vs last year
        </div>
      )}
    </div>
  )
}
