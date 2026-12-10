// Health: one sentence on what was kept of each dollar, the vital signs, and
// "Look here first". Every figure comes from lib/advisor. Display-only.
import { useMemo } from 'react'
import { LineChart, Line, BarChart, Bar, Cell, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine, Customized } from 'recharts'
import { healthRead, spanName, YARDSTICKS, WINDOW, MIN_MONTHS, FIXED_TOLERANCE, FIXED_MIN_TIMES, FIXED_MIN_STRETCH, CARRY_MONTHS, LEFT_OUT_NAMED, REPRICED_MAX_RUNS } from '../../lib/advisor'
import {
  Vital, Fold, Panel, ChartBox, MonthTip, ReadingDot, Lacks, Key, tick, Yardsticks, ABOVE, BELOW, usd, usdAbs, usdSigned, axisUsd, plural,
  axisWidthFor, autoAxisLabels, AXIS_ROOM,
  monthName, monthShort, zeroScale, allZero, ZeroNote, carriedWords, missingWords, gapWords, dropWords, sameMoneyWords, GOOD, BAD, LINE, GRID, MUTED,
} from './parts'

const VERDICT_WORDS = { ok: 'on track', watch: 'watch', act: 'act' }

/**
 * The bills the fixed-bill rule left out for a changed amount, the largest of those repriced now and
 * then named, and when counting them would put the verdict in another band, what it would be:
 * "Left out: … (largest repriced now and then: Insurance $525). Counted, the share would change
 * band: with Insurance, 54%, watch; …". A bill that changes every time is in the total only.
 */
export function leftOutWords(fixed) {
  const named = fixed.leftOut.bills.slice(0, LEFT_OUT_NAMED).map((b) => `${b.name} ${usdAbs(b.perMonth)}`)
  const lead = `Left out: ${usdAbs(fixed.leftOut.card)} a month of steady bills paid by card, ${usdAbs(fixed.leftOut.moving)} a month of bills whose amount changed from one time to the next${named.length ? ` (largest repriced now and then: ${named.join(', ')})` : ''}.`
  const { each, all } = fixed.ifCounted
  const parts = [...each.map((x) => `with ${x.name}, ${x.share}%, ${VERDICT_WORDS[x.verdict]}`),
    ...(all ? [`with all those repriced, ${all.share}%, ${VERDICT_WORDS[all.verdict]}`] : [])]
  return parts.length ? `${lead} Counted, the share would change band: ${parts.join('; ')}.` : lead
}

const andWords = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)
/**
 * The debt card's line under its figure: the payments a month against the income on record (said
 * not to be income before tax), over the months read, the marked bills largest first, each in whole
 * dollars a month, adding to the payments printed before them (past three, the rest together), and
 * the part in a rental group, whose rent is in that income. More refunded than paid, or no income
 * to measure against, is said in its place.
 */
export function debtWords(debt, h) {
  const span = spanName(h.window)
  if (debt.noIncome) return `No income on record in ${span}, so there is nothing to measure the payments against. Marked: ${andWords(debt.names)}.`
  const income = `${usd(h.totals.income / Math.max(1, h.totals.n))} of income on record (not income before tax)`
  if (debt.refund) return `Refunds on the bills marked as debt came to ${usd(debt.refund)} a month more than was paid on them, so no payment counts, against ${income}, over ${span}.`
  const over = `${usd(debt.perMonth)} a month to bills marked as debt, against ${income}, over ${span}.`
  if (!debt.bills.length) return `${over} No marked bill had a payment in these months.`
  const amount = (c) => (c < 0 ? `${usd(-c)} refunded` : usd(c))
  const named = debt.bills.slice(0, DEBT_NAMED).map((b) => `${b.name}${b.active ? '' : ' (dormant)'} ${amount(b.shown * 100)}`)
  const rest = debt.bills.slice(DEBT_NAMED)
  const more = rest.length ? `, and ${plural(rest.length, 'other')} ${amount(rest.reduce((s, b) => s + b.shown, 0) * 100)}` : ''
  const rental = debt.rental
    ? ` Of it, ${usd(debt.rental.perMonth)} a month is in the rental group${debt.rental.groups.length === 1 ? '' : 's'} ${andWords(debt.rental.groups)}, whose rent is in that income.`
    : ''
  return `${over} ${debt.bills.length === 1 ? 'The marked bill' : 'Largest'}: ${named.join(', ')}${more}.${rental}`
}
const DEBT_NAMED = 3
/**
 * What the debt card says about this household's own marks, under the yardstick: a marked card
 * counting at its whole payment, a marked bill counted inside a marked card's payment, and the
 * months one counted at its own figure because the card had no payment. Null when there is
 * nothing of the kind.
 */
export function debtFacts(debt) {
  const cards = debt.cards || []
  const one = cards.length === 1
  const whole = cards.length ? ` ${andWords(cards)} ${one ? 'counts at its whole payment' : 'count at their whole payments'}, new spending on ${one ? 'it' : 'them'} included.` : ''
  const byCard = new Map()
  for (const x of debt.inside) byCard.set(x.card, [...(byCard.get(x.card) || []), x.name])
  const inside = [...byCard].map(([card, names]) => ` ${andWords(names)} ${names.length === 1 ? 'is' : 'are'} paid with ${card}, which is marked too: ${names.length === 1 ? 'it counts' : 'they count'} inside its payment.`)
  const own = debt.ownMonths.map((x) => ` ${x.card} has no payment in ${andWords(x.months.map(monthName))}, so ${x.name} counts at its own figure ${x.months.length === 1 ? 'that month' : 'those months'}.`)
  return [whole, ...inside, ...own].join('').trim() || null
}
// Round steps for the debt chart's percent axis, smallest first: 10, 20, 25, 50, 100, 200, 250, 500, …
// (The act line at 43% means the scale never ends below 50, so a step under 10 never fits in six ticks.)
function* debtSteps() { for (let p = 10; ; p *= 10) for (const f of [1, 2, 2.5, 5]) yield f * p }
/**
 * The debt chart's scale: evenly spaced round percent ticks from 0 (or a step below the lowest
 * point, for a value below zero, which the share never is: lib/advisor debtShare) to the first tick at least 3 points (or 8% of that
 * height, when larger) above both the highest point and the act line, at most six ticks. So the top tick is
 * a round number and never reads as a data value, both yardstick lines are inside, and the higher
 * of the data and the act line has room above it for its label, however large the share.
 */
export function debtScale(values) {
  const v = values.filter((x) => Number.isFinite(x))
  const hi = Math.max(YARDSTICKS.debt.watch, ...v), low = Math.min(0, ...v)
  const room = Math.max(3, hi * 0.08)
  for (const step of debtSteps()) {
    const lo = Math.floor(low / step) * step
    const top = Math.ceil((hi + room) / step) * step
    if ((top - lo) / step + 1 <= 6) {
      const ticks = []
      for (let t = lo; t <= top; t += step) ticks.push(t)
      return { domain: [lo, top], ticks }
    }
  }
}
const DEBT_NOTE = 'Counted: every payment on a bill marked as a debt payment, at what was paid each month (an extra payment included, a refund taken off; more refunded than paid reads as 0%), over the same months as the other cards. A marked bill paid with a card counts once: at its own figure, or inside the card\'s payment when the card is marked too and has a payment that month. A marked card counts at its whole payment, new spending on it included. A marked bill made dormant counts for the months it was paid. A marked bill in a rental group counts like any other, as its rent counts in income. Income is every income row on record, as on the other cards: income paid onto a card, or filed under Transfer, is not counted. A lender reads income before tax, so if yours is take-home pay this share reads higher than a lender\'s would. With fewer than 12 complete months, the share reads the months there are. Mark or unmark a bill under More, then Bills & Income.'

// The last 24 points of a history: enough to see a trend without crowding a phone.
const SHOWN = 24
const centsLabel = (v) => `${v}¢`
const pctLabel = (v) => `${v}%`
const recent = (h) => h.filter((p) => p.value != null).slice(-SHOWN).map((p) => ({ ...p, label: monthShort(p) }))

/** "kept 13¢ of every dollar that came in" / "spent $1.04 for every dollar that came in" */
export function keptPhrase(c) {
  return c >= 0 ? `kept ${c}¢ of every dollar that came in` : `spent $${((100 - c) / 100).toFixed(2)} for every dollar that came in`
}
const keptShort = (c) => (c >= 0 ? `${c}¢` : `$${((100 - c) / 100).toFixed(2)} out for every dollar in`)
const pct = (p) => `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p)}%`

/** The one-sentence verdict over the last 12 complete months, against the 12 before. */
export function verdictSentence(h) {
  const k = h.kept
  if (k.cents == null) return 'There is no complete month with income on record yet, so there is nothing to judge.'
  const win = h.window
  const first = k.n === WINDOW
    ? `In the 12 months to ${monthName(win[win.length - 1])} you ${keptPhrase(k.cents)}.`
    : `In the ${plural(k.n, 'complete month')} on record (${spanName(win)}) you ${keptPhrase(k.cents)}.`
  const second = k.prior == null
    ? ' There is no earlier year on record to set it against.'
    : k.priorN === WINDOW ? ` In the 12 before, ${keptShort(k.prior)}.` : ` In the ${plural(k.priorN, 'month')} before, ${keptShort(k.prior)}.`
  return `${first}${second} Kept means moved to savings or left in the account.`
}

/**
 * The growth chart's scale: from 0 (or below, to the lowest bar or income's line) to the highest bar
 * or 2 points past the act line, each end rounded outward to a whole percent, so the end ticks read
 * "31%" and never "30.9%" (which is wider than the axis and was cut off at its left edge).
 */
export const growthDomain = (growth) => [
  (d) => Math.floor(Math.min(0, d, growth.incomePct)),
  (d) => Math.ceil(Math.max(d, growth.incomePct + YARDSTICKS.growth.act + 2)),
]

export function Health({ L }) {
  const h = useMemo(() => healthRead(L), [L])
  const { kept, cushion, fixed, growth, rentals, debt } = h
  // balances on record, but every account left out of the latest: there is no figure to judge
  const noneCounts = cushion.cash != null && cushion.cash.cash == null
  const Y = YARDSTICKS
  const rentalScale = zeroScale(rentals.history.map((p) => p.value))
  const debtAxis = debtScale(recent(debt.history).map((p) => p.value))
  // Each axis is as wide as its widest label, as recharts picks the labels: 40 px (44 for money) where
  // they fit, as before, wider where a figure of any size would otherwise run past the chart's edge.
  const shareAxis = (values, domain, format) => axisWidthFor(autoAxisLabels(values, domain, format, false), AXIS_ROOM, 40)
  const keptDomain = [(d) => Math.min(0, d), (d) => Math.max(Y.kept.onTrack + 5, d)]
  const cushionDomain = [(d) => Math.min(0, Math.floor(d)), (d) => Math.max(Y.cushion.onTrack + 1, Math.ceil(d))]
  const fixedDomain = [0, (d) => Math.max(Y.fixed.watch + 10, d)]
  const growthBars = growth.months.filter((p) => p.pct != null).map((p) => ({ ...p, label: monthShort(p) }))

  return (
    <>
      <p className="mt-4 text-base font-semibold leading-snug text-slate-100" data-testid="verdict">{verdictSentence(h)}</p>

      <Vital title="Share of income kept"
        figure={kept.cents == null ? '—' : `${kept.cents}¢ of each $1`}
        sub={kept.cents == null ? null : `Over ${spanName(h.window)}: ${usd(h.totals.kept)} kept of ${usd(h.totals.income)} that came in.`}
        verdict={kept.verdict}
        chart={recent(kept.history).length ? (
          <ChartBox>
            <LineChart data={recent(kept.history)} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={tick} interval="preserveStartEnd" minTickGap={24} />
              <YAxis tick={tick} width={shareAxis(recent(kept.history).map((p) => p.value), keptDomain, centsLabel)} tickFormatter={centsLabel} domain={keptDomain} allowDecimals={false} />
              <Tooltip content={<MonthTip lines={(d) => [['Kept of each $1, 12 months to here', `${d.value}¢`]]} />} />
              <Customized component={<Yardsticks lines={[
                { y: Y.kept.onTrack, stroke: GOOD, text: `${Y.kept.onTrack}¢ on track`, position: ABOVE },
                { y: Y.kept.watch, stroke: BAD, text: `${Y.kept.watch}¢`, position: BELOW },
              ]} />} />
              <Line type="monotone" dataKey="value" name="Kept of each $1" stroke={LINE} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            </LineChart>
          </ChartBox>
        ) : <Lacks>{`The chart needs ${MIN_MONTHS} complete months on record.`}</Lacks>}
        yardstick={`${Y.kept.onTrack}¢ or more of each dollar on track, ${Y.kept.watch} to ${Y.kept.onTrack}¢ watch, under ${Y.kept.watch}¢ act. Each point covers the 12 months up to it, or as many as are on record.`} />

      <Vital title="Cushion"
        figure={cushion.months != null ? `${cushion.months} months` : noneCounts ? 'No balance counts now' : '—'}
        sub={cushion.cash == null
          ? null
          : noneCounts
            ? `No checking or savings balance counts in ${monthName(cushion.cash)}.${missingWords(cushion.cash.missing, cushion.ifEntered)}`
          : cushion.avgSpend == null
            ? `Checking and savings: ${usd(cushion.cash.cash)} in ${monthName(cushion.cash)}${carriedWords(cushion.cash.carried)}. There is no complete month of spending to measure it against.${missingWords(cushion.cash.missing, cushion.ifEntered)}`
            : `Checking and savings: ${usd(cushion.cash.cash)} in ${monthName(cushion.cash)}${cushion.cash.estimated ? ' (estimated)' : ''}${carriedWords(cushion.cash.carried)}, over spending of ${usd(cushion.avgSpend)} a month.${missingWords(cushion.cash.missing, cushion.ifEntered)}`}
        verdict={cushion.verdict}
        missing={cushion.cash == null ? 'No balance on record' : noneCounts ? 'Not measured' : undefined}
        chart={cushion.cash == null
          ? <Lacks>No checking or savings balance is on record, so there is no cushion to measure. Type a balance on the Month screen to see it.</Lacks>
          : !cushion.history.length
            ? <Lacks>No balance has been typed for these accounts, so there is no line to draw. Type a balance on the Month screen to see it.</Lacks>
          : recent(cushion.history).length ? (
            <ChartBox>
              <LineChart data={recent(cushion.history)} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="label" tick={tick} interval="preserveStartEnd" minTickGap={24} />
                <YAxis tick={tick} width={shareAxis(recent(cushion.history).map((p) => p.value), cushionDomain, String)} tickFormatter={(v) => String(v)} domain={cushionDomain} allowDecimals={false} />
                <Tooltip content={<MonthTip lines={(d) => [['Months of spending', `${d.value}${d.estimated ? ' (estimated balance)' : ''}${d.partial ? ' (an account left out)' : ''}`]]} />} />
                <Customized component={<Yardsticks lines={[
                  { y: Y.cushion.onTrack, stroke: GOOD, text: `${Y.cushion.onTrack} mo on track`, position: ABOVE },
                  { y: Y.cushion.watch, stroke: BAD, text: `${Y.cushion.watch} mo`, position: BELOW },
                ]} />} />
                <Line type="monotone" dataKey="value" name="Months of spending" stroke={LINE} strokeWidth={2.5} isAnimationActive={false}
                  connectNulls={false} dot={<ReadingDot dataKey="value" />} activeDot={{ r: 4 }} />
              </LineChart>
            </ChartBox>
          ) : null}
        yardstick={`${Y.cushion.onTrack} months of spending or more on track, ${Y.cushion.watch} to ${Y.cushion.onTrack} watch, under ${Y.cushion.watch} act.`}
        facts={cushion.cash ? `${recent(cushion.history).some((p) => p.estimated) ? ' A hollow dot is a month whose balance was not typed, using the last one typed.' : ''}${recent(cushion.history).some((p) => p.partial) ? ' A square dot is a month that leaves an account out.' : ''}${gapWords(cushion.gaps)}${cushion.history.length ? dropWords(cushion.dropped, cushion.cash) : ''}${sameMoneyWords(cushion.sameMoney, cushion.cash.missing.filter((x) => x.savings).map((x) => x.name))}`.trim() : null}
        note={cushion.cash ? `Cash is every checking and savings balance row; spending is the average of up to 12 complete months to each point. A month whose balance was not typed (one the app filled in, marked estimated, or one with no row) uses the last balance typed. At the end of the record that lasts ${plural(CARRY_MONTHS, 'month')} past the last one typed; after that the account is left out until a balance is entered. A balance entered as $0 counts as $0.` : null} />

      <Vital title="Bills that do not move"
        figure={fixed.share == null ? '—' : `${fixed.share}% of income`}
        sub={fixed.share == null ? null : `${plural(fixed.bills.length, 'bill')}, ${usd(fixed.total / Math.max(1, fixed.n))} a month on average, against ${usd(h.totals.income / Math.max(1, h.totals.n))} of income. ${leftOutWords(fixed)}`}
        verdict={fixed.verdict}
        chart={recent(fixed.history).length ? (
          <ChartBox>
            <LineChart data={recent(fixed.history)} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={tick} interval="preserveStartEnd" minTickGap={24} />
              <YAxis tick={tick} width={shareAxis(recent(fixed.history).map((p) => p.value), fixedDomain, pctLabel)} tickFormatter={pctLabel} domain={fixedDomain} allowDecimals={false} />
              <Tooltip content={<MonthTip lines={(d) => [['Share of income, 12 months to here', `${d.value}%`]]} />} />
              <Customized component={<Yardsticks lines={[
                { y: Y.fixed.onTrack, stroke: GOOD, text: `${Y.fixed.onTrack}% on track`, position: BELOW },
                { y: Y.fixed.watch, stroke: BAD, text: `${Y.fixed.watch}% act above`, position: ABOVE },
              ]} />} />
              <Line type="monotone" dataKey="value" name="Share of income" stroke={LINE} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            </LineChart>
          </ChartBox>
        ) : <Lacks>{`The chart needs ${MIN_MONTHS} complete months on record.`}</Lacks>}
        yardstick={`${Y.fixed.onTrack}% of income or less on track, ${Y.fixed.onTrack} to ${Y.fixed.watch}% watch, above ${Y.fixed.watch}% act.`}
        note={`Counted as not moving: a bill that came due at least ${FIXED_MIN_TIMES} times in the months read (up to 12), not on a card, at one amount each time to within ${FIXED_TOLERANCE * 100}%, or repriced now and then with each amount held ${FIXED_MIN_STRETCH} times or more in a row (the first and last amounts may show fewer times where the months read cut them off, as long as one amount held ${FIXED_MIN_STRETCH} times or more); it counts at what was paid. Of the bills left out, only one repriced now and then (at most ${REPRICED_MAX_RUNS} runs at one amount) is named or weighed for a change of band; one that changes every time is in the left-out total only.`}
        facts={fixed.bills.length ? `Largest: ${fixed.bills.slice(0, 3).map((b) => b.name).join(', ')}.` : null} />

      <Vital title="Spending against the year before"
        figure={growth.spendPct == null ? '—' : `${pct(growth.spendPct)} spending`}
        sub={growth.spendPct == null ? null : `Income ${pct(growth.incomePct)} over the same ${plural(growth.pairs, 'month')}: ${usd(growth.spendNow)} spent against ${usd(growth.spendThen)}.`}
        verdict={growth.verdict}
        chart={growth.enough ? (
          <>
          <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1">
            <Key color={LINE}>Spending against a year before</Key>
            <Key color={GOOD} line>{`Income ${pct(growth.incomePct)}`}</Key>
            <Key color={BAD} line>{`Act above ${pct(Math.round((growth.incomePct + Y.growth.act) * 10) / 10)}`}</Key>
          </div>
          <ChartBox>
            <BarChart data={growthBars} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={tick} interval="preserveStartEnd" minTickGap={24} />
              <YAxis tick={tick} width={shareAxis(growthBars.map((p) => p.pct), growthDomain(growth), pctLabel)} tickFormatter={pctLabel} allowDecimals={false} domain={growthDomain(growth)} />
              <Tooltip cursor={{ fill: GRID, opacity: 0.5 }} content={<MonthTip lines={(d) => [['Spending against a year before', pct(d.pct)], ['Spent', usd(d.now)], ['A year before', usd(d.then)]]} />} />
              <ReferenceLine y={0} stroke={MUTED} />
              <ReferenceLine y={growth.incomePct} stroke={GOOD} strokeDasharray="4 3" />
              <ReferenceLine y={growth.incomePct + Y.growth.act} stroke={BAD} strokeDasharray="4 3" />
              <Bar dataKey="pct" name="Spending against a year before" fill={LINE} isAnimationActive={false} />
            </BarChart>
          </ChartBox>
          {allZero(growth.months.map((p) => p.pct), (x) => x) && <ZeroNote>Spending matched the same month a year before in every month: each bar is 0%, so it has no height.</ZeroNote>}
          </>
        ) : <Lacks>{`This needs at least ${MIN_MONTHS} months on record in both this year and the year before; there ${growth.pairs === 1 ? 'is' : 'are'} ${growth.pairs}.`}</Lacks>}
        yardstick={`Spending growing no faster than income on track, faster watch, more than ${Y.growth.act} points faster act.`}
        note="Each bar is a month's spending against the same month a year before." />

      <Vital title="Rentals after their costs"
        figure={rentals.perMonth == null ? '—' : `${usdSigned(rentals.perMonth)} a month`}
        sub={rentals.each.length ? rentals.each.map((r) => `${r.name} ${usdSigned(r.shown * 100)}${r.months < WINDOW ? ` over ${plural(r.months, 'month')}` : ''}`).join(' · ') : null}
        verdict={rentals.verdict}
        missing={rentals.each.length ? undefined : 'No rentals'}
        chart={rentals.each.length ? (
          <>
          <ChartBox>
            <BarChart data={rentals.history.map((p) => ({ ...p, label: monthShort(p) }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={tick} interval="preserveStartEnd" minTickGap={24} />
              <YAxis tick={tick} width={axisWidthFor(rentalScale.ticks.map(axisUsd), AXIS_ROOM)} tickFormatter={axisUsd} domain={rentalScale.domain} ticks={rentalScale.ticks} interval={0} />
              <Tooltip cursor={{ fill: GRID, opacity: 0.5 }} content={<MonthTip lines={(d) => [['Rentals after their costs', d.value == null ? 'no rental on record' : usdSigned(d.value)]]} />} />
              <ReferenceLine y={0} stroke={MUTED} />
              <Bar dataKey="value" name="Rentals after their costs" isAnimationActive={false}>
                {rentals.history.map((p, i) => <Cell key={i} fill={p.value == null ? MUTED : p.value >= 0 ? GOOD : BAD} />)}
              </Bar>
            </BarChart>
          </ChartBox>
          {allZero(rentals.history.map((p) => p.value)) && <ZeroNote>The rentals came to exactly $0 after their costs every month, so the bars have no height.</ZeroNote>}
          </>
        ) : <Lacks>No rental group has rows in the last 12 months. Rental groups are set in Settings.</Lacks>}
        yardstick="On track when every rental's 12-month net is zero or better; watch when one is below zero; act when the rentals together are below zero."
        facts={rentals.each.length ? `The figure is the rentals together, averaged over the ${plural(rentals.months, 'month')} any rental is on record, as the bars give it.` : null}
        note={rentals.each.length ? "Each rental's rent less its own bills, cards included. Bars below the line are months the rentals cost more than they brought in. Each rental's own figure is averaged over its own months." : null} />

      <Vital title="Share of income to debt payments"
        figure={debt.noIncome ? 'No income on record' : debt.share == null ? '—' : `${debt.share}% of income`}
        sub={debt.share == null && !debt.noIncome ? null : debtWords(debt, h)}
        verdict={debt.verdict}
        missing={!debt.marked ? 'None marked' : debt.noIncome ? 'No income' : undefined}
        chart={!debt.marked
          ? <Lacks>No bill is marked as a debt payment, so there is nothing to count. To mark one, open the bill under More, then Bills &amp; Income, and turn on “This is a debt payment”.</Lacks>
          : debt.noIncome ? <Lacks>There is no income on record in these months, so there is no share to draw.</Lacks>
          : recent(debt.history).length ? (
          <ChartBox>
            <LineChart data={recent(debt.history)} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={tick} interval="preserveStartEnd" minTickGap={24} />
              <YAxis tick={tick} width={axisWidthFor(debtAxis.ticks.map(pctLabel), AXIS_ROOM, 40)} tickFormatter={(v) => `${v}%`} domain={debtAxis.domain} ticks={debtAxis.ticks} interval={0} />
              <Tooltip content={<MonthTip lines={(d) => [['Share of income to debt, 12 months to here', `${d.value}%`]]} />} />
              <Customized component={<Yardsticks lines={[
                { y: Y.debt.onTrack, stroke: GOOD, text: `${Y.debt.onTrack}% on track`, position: BELOW },
                { y: Y.debt.watch, stroke: BAD, text: `${Y.debt.watch}% act above`, position: ABOVE },
              ]} />} />
              <Line type="monotone" dataKey="value" name="Share of income to debt" stroke={LINE} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            </LineChart>
          </ChartBox>
        ) : <Lacks>{`The chart needs ${MIN_MONTHS} complete months on record.`}</Lacks>}
        yardstick={`${Y.debt.onTrack}% of income or less on track, ${Y.debt.onTrack} to ${Y.debt.watch}% watch, above ${Y.debt.watch}% act. This is the lenders' common rule of thumb, measured here against the income on record.`}
        facts={debt.marked ? debtFacts(debt) : null}
        note={debt.marked ? DEBT_NOTE : null} />

      <Findings list={h.findings} />
      <p className="mt-3 px-1 text-xs text-slate-500">These are rules of thumb, not financial advice. Every figure uses complete months only.</p>
    </>
  )
}

function Findings({ list }) {
  return (
    <Panel title="Look here first">
      {!list.length ? (
        <p className="mt-2 text-sm text-slate-400">Nothing stands out by these rules right now.</p>
      ) : (
        <ol className="mt-2 space-y-3">
          {list.map((f, i) => (
            <li key={f.key} className="flex gap-3" data-finding={f.key}>
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-black text-slate-200">{i + 1}</span>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-100">{f.title}</div>
                <p className="text-sm text-slate-300">{f.text}</p>
                <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-xs text-slate-200">
                  <span>{f.about ? 'about ' : ''}{usdAbs(f.perMonth * 100)} a month</span><span>{usdAbs(f.perYear * 100)} a year</span>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
      {list.length > 0 && <Fold>{`Each is priced at its gap a month, and a year. A year is twelve of the months, or the gap its sentence prints; where those differ, the month says about.${list.map((f, i) => ` ${i + 1}. ${f.rule}`).join('')}`}</Fold>}
    </Panel>
  )
}
