import { takeDraft, useKeepDraft } from '../lib/drafts'
import { DraftBack } from '../components/DraftBack'
import { formChanged } from '../lib/formChanged'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ResponsiveContainer, ComposedChart, Area, Line, XAxis, YAxis, Tooltip,
  CartesianGrid, ReferenceDot, ReferenceLine,
} from 'recharts'
import { useData } from '../lib/DataContext'
import { newAccountFields } from '../lib/balances'
import { useToday } from '../lib/useToday'
import { MONTHS, MONTHS_FULL, addMonths } from '../lib/dates'
import { fmt, fmtSigned, isNegative, dollars, parseAmount, amountProblem, storedText } from '../lib/money'
import {
  ITEM_NOUN, BASES, HORIZONS, MIN_MONTHS, BASIS_KEY, buildHistory, applyMissions, dotLabels, monthsUntil, midx,
} from '../lib/projections'
import { Card, Sheet, SheetFooter, Field, TextInput, Btn, AmountEditor, Chip } from '../components/ui'
import { useDropChartMeasure } from '../components/chartMeasure'
import { planMissionSave, missionDropFields, canDropMission, canRestoreMission, missionRestoreFields,
  canAccomplishMission, missionAccomplishedFields, canReopenAchievedMission } from '../lib/writeGuards'

const K = { basis: BASIS_KEY, horizon: 'bt.projHorizon', mode: 'bt.projMode' }
const N = ITEM_NOUN

const C_GREEN = '#34d399'
const C_RED = '#f87171'
const C_BLUE = '#38bdf8'
const C_SAW = '#a3e635'

const tickStyle = { fill: '#64748b', fontSize: 10 }
const monthLabel = ({ y, m }) => `${MONTHS[m - 1]} ${String(y).slice(2)}`

export function Projections({ onNavigate }) {
  useDropChartMeasure()
  const { templates, instances, missions, prefs, savePrefs, addTemplate } = useData()
  const today = useToday()

  const [basis, setBasis] = useState(() => localStorage.getItem(K.basis) || '12m')
  const [horizon, setHorizon] = useState(() => Number(localStorage.getItem(K.horizon)) || 5)
  const [mode, setMode] = useState(() => localStorage.getItem(K.mode) || 'cumulative')
  const [editing, setEditing] = useState(null)
  const [adding, setAdding] = useState(false)
  const [filter, setFilter] = useState('active')

  useEffect(() => { localStorage.setItem(K.basis, basis) }, [basis])
  useEffect(() => { localStorage.setItem(K.horizon, String(horizon)) }, [horizon])
  useEffect(() => { localStorage.setItem(K.mode, mode) }, [mode])

  const horizonMonths = (HORIZONS.find((h) => h.id === horizon) || HORIZONS[1]).months

  // Two steps, so ticking a mission does not re-scan the whole history. The first
  // depends on the ledger and the basis only; the second on the missions, mode
  // and horizon, and is cheap. The anchor and the leanest-spending override are
  // keyed by value: the prefs object is a new one on every snapshot.
  const anchor = prefs?.regimeAnchor || null
  const anchorKey = anchor ? `${anchor.year}-${anchor.month}` : ''
  const minBurnOverride = prefs?.minBurnOverride ?? null
  const history = useMemo(() => buildHistory({
    templates, instances, today, basis, anchor, minBurnOverride,
  }), [templates, instances, today, basis, anchorKey, minBurnOverride])
  const p = useMemo(
    () => applyMissions(history, { missions, today, mode, horizonMonths }),
    [history, missions, today, mode, horizonMonths])

  // Only a genuine lack of history is a dead end. An empty basis is the user's
  // own selection and must always come with the control to undo it.
  if (!p.ok && !p.recoverable) return <NotEnough p={p} />

  const toggles = (
    <Toggles
      basis={basis} setBasis={setBasis}
      horizon={horizon} setHorizon={setHorizon}
      anchor={prefs?.regimeAnchor} onAnchor={(v) => savePrefs({ regimeAnchor: v })}
      today={today} p={p}
    />
  )

  return (
    <div className="mx-auto max-w-xl px-4 pt-4 pb-nav">
      <h1 className="text-xl font-extrabold text-slate-100">🎯 Missions</h1>
      <p className="mt-1 text-sm text-slate-500">
        What you can save, and whether your {N.plural} land.
      </p>

      {!p.ok ? (
        <>
          <Card className="mt-4 border-amber-400/30 p-5">
            <div className="text-3xl">🔍</div>
            <h2 className="mt-2 font-black text-slate-100">Nothing to work from on this basis</h2>
            <p className="mt-2 text-sm text-slate-400">{p.reason}</p>
            <p className="mt-2 text-xs text-slate-600">
              You have {p.complete} complete months on record — pick a wider basis below.
            </p>
            <Btn className="mt-4 w-full" onClick={() => setBasis('12m')}>
              Back to the last 12 months
            </Btn>
          </Card>
          {toggles}
        </>
      ) : (
        <>
          <Setup p={p} addTemplate={addTemplate} onNavigate={onNavigate} templates={templates} />

          <Headline p={p} mode={mode} setMode={setMode} />
          {/* The tiles, then the chart; how they are worked out, Basis and Horizon below it. */}
          <Metrics p={p} part="tiles" today={today} />
          <Chart p={p} today={today} horizon={horizon} />
          {toggles}
          <Metrics p={p} part="explain" />

          <Btn className="mt-4 w-full" onClick={() => setAdding(true)}>+ Add {N.singular}</Btn>

          <MissionList
            p={p} today={today} filter={filter} setFilter={setFilter} onOpen={setEditing}
          />

          <Assumptions p={p} prefs={prefs} savePrefs={savePrefs} />
        </>
      )}

      <MissionSheet open={adding} onClose={() => setAdding(false)} today={today} />
      <MissionSheet g={editing} onClose={() => setEditing(null)} today={today} />
    </div>
  )
}

// ------------------------------------------------------------------ guards

function NotEnough({ p }) {
  return (
    <div className="mx-auto max-w-xl px-4 pt-4 pb-nav">
      <h1 className="text-xl font-extrabold text-slate-100">🎯 Missions</h1>
      <Card className="mt-4 border-amber-400/30 p-5">
        <div className="text-3xl">📉</div>
        <h2 className="mt-2 font-black text-slate-100">Not enough to forecast on yet</h2>
        <p className="mt-2 text-sm text-slate-400">{p.reason}</p>
        <p className="mt-3 text-xs text-slate-600">
          A forecast built on less than {MIN_MONTHS} months would be a guess wearing a chart's
          clothes. It'll switch on by itself once the history is there.
        </p>
      </Card>
    </div>
  )
}

// The setup card folded to one line, so the chart is near the top: the first
// problem's own title, how many more, and a tap opens the card. Open, that
// title heads the card and is what folds it again (`focus`: it was just
// folded by a tap, so the tap's focus lands here).
export function SetupLine({ titles, onToggle, focus = false, keep = null }) {
  const focusHere = useQuietFocus(focus, keep)
  return (
    <button type="button" aria-expanded="false" aria-controls="setup-card" ref={focusHere} onClick={onToggle}
      className="mt-4 flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border border-amber-400/30 bg-slate-900 px-4 py-2 text-left">
      <span className="min-w-0 text-sm font-black text-amber-300">⚠️ {titles[0]}{titles.length > 1 ? ` and ${titles.length - 1} more` : ''}</span>
      <span className="shrink-0 text-xs font-bold text-slate-500">Show ▸</span>
    </button>
  )
}
export { Setup }   // for its tests

// Focus that does not move the page: a control that takes the place of the one
// tapped gets focus where it is, and the page stays where it was when tapped
// (keep holds that scroll position, taken once). autoFocus scrolled the control
// fully into view, so a line tapped while half off the top jumped the page to
// the top; and the browser's scroll anchoring, holding the chart below still
// while the card grew, pushed the page down by the card's height.
export function useQuietFocus(on, keep = null) {
  return useCallback((el) => {
    if (!on || !el) return
    const y = keep?.current
    if (keep) keep.current = null
    if (y != null && globalThis.scrollY !== y) globalThis.scrollTo(globalThis.scrollX, y)
    el.focus({ preventScroll: true })
  }, [on, keep])
}

// Things that have to exist before the numbers mean anything.
function Setup({ p, addTemplate, onNavigate, templates }) {
  // A bill is created once per tap of its button: the button goes once it has
  // been used, and a second quick tap is ignored (nothing waits for the server).
  const created = useRef(new Set())
  const [, setCreatedCount] = useState(0)
  const missing = []

  if (!p.hasSavingsAccount) {
    missing.push({
      id: 'savings',
      title: 'No savings account yet',
      body: 'Every mission is measured against a savings balance you record each month, the same way you record the checking balances.',
      action: 'Create savings account',
      run: () => addTemplate(newAccountFields('SAVINGS BALANCE', 'savings')),
    })
  } else if (p.savings == null) {
    missing.push({
      id: 'balance',
      title: 'Savings account has no balance recorded',
      body: 'Enter it on the Month tab, in the Grouped view, alongside the checking balances.',
    })
  }

  if (p.committedDetail.value == null) {
    // Set to save counts only the transfer you mark, so the transfers you already
    // have are named: one of them may be it.
    const transfers = templates.filter((t) => t.active && t.type === 'Transfer')
    missing.push({
      id: 'contribution',
      title: 'No savings contribution marked',
      body: '“Set to save” counts only the transfer you mark as your savings contribution. Once marked, it is due and ticked off like a bill.',
      note: transfers.length
        ? `Your transfers: ${transfers.slice(0, 3).map((t) => t.name).join(' · ')}${transfers.length > 3 ? ` +${transfers.length - 3} more` : ''}. If one of them is it, open it in Bills & Income and turn on "My savings contribution".`
        : null,
      action: 'Create contribution bill',
      run: () => addTemplate({
        name: 'SAVINGS CONTRIBUTION', category: 'Transfer', type: 'Transfer',
        frequency: 'monthly', dueDay: 1, amount: 0, savingsContribution: true,
      }),
      ...(transfers.length ? { action2: 'Open Bills & Income', run2: () => onNavigate?.('templates') } : {}),
    })
  }

  if (p.baselines.unresolved.length) {
    missing.push({
      id: 'unresolved',
      title: `${p.baselines.unresolved.length} live ${p.baselines.unresolved.length === 1 ? 'biller has' : 'billers have'} no usable amount`,
      body: p.baselines.unresolved.slice(0, 4).map((r) => r.name).join(' · ') +
        (p.baselines.unresolved.length > 4 ? ` +${p.baselines.unresolved.length - 4} more` : ''),
      note: 'They are left out of the baselines entirely rather than counted as zero, so capacity is understated until they are set or made dormant.',
      action: 'Open Bills & Income',
      run: () => onNavigate?.('templates'),
    })
  }

  // The card is one line until it is tapped open, on every visit. Each tap
  // puts focus on what replaces the control tapped (the card is only ever
  // open after a tap).
  const [opened, setOpened] = useState(false)
  const tapped = useRef(false)
  const keepY = useRef(null)
  const toggle = () => { tapped.current = true; keepY.current = globalThis.scrollY ?? null; setOpened((o) => !o) }
  const focusHead = useQuietFocus(true, keepY)
  if (!missing.length) return null
  if (!opened) return <SetupLine titles={missing.map((x) => x.title)} onToggle={toggle} focus={tapped.current} keep={keepY} />

  return (
    <div id="setup-card">
      <Card className="mt-4 border-amber-400/30 divide-y divide-slate-800">
        {missing.map((x, i) => (
          <div key={x.id} className="p-4">
            {i === 0 ? (
              // The title is the tap target, reaching up over the card's top
              // edge, where Hide sits: the title keeps its width and the card
              // its height.
              <button type="button" aria-expanded="true" aria-controls="setup-card" ref={focusHead} onClick={toggle}
                className="relative -mx-2 -mb-3 -mt-4 block w-[calc(100%+1rem)] px-2 pb-3 pt-4 text-left text-sm font-black text-amber-300 outline-none focus-visible:underline focus-visible:decoration-2 focus-visible:underline-offset-4">
                ⚠️ {x.title}
                <span className="absolute right-2 top-0.5 text-[11px] font-bold leading-none text-slate-500">Hide ▾</span>
              </button>
            ) : (
              <div className="text-sm font-black text-amber-300">⚠️ {x.title}</div>
            )}
            <p className="mt-1 text-pretty text-xs text-slate-400">{x.body}</p>
            {x.note && <p className="mt-1 text-pretty text-xs text-slate-600">{x.note}</p>}
            {x.action && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn tone="dark" className="!py-2 text-sm"
                  disabled={created.current.has(x.id)}
                  onClick={() => {
                    if (created.current.has(x.id)) return
                    if (x.id !== 'unresolved') { created.current.add(x.id); setCreatedCount((n) => n + 1) }
                    x.run()
                  }}>
                  {x.action}
                </Btn>
                {x.action2 && (
                  <Btn tone="dark" className="!py-2 text-sm" onClick={() => x.run2()}>
                    {x.action2}
                  </Btn>
                )}
              </div>
            )}
          </div>
        ))}
      </Card>
    </div>
  )
}

// --------------------------------------------------------------- headline

function Headline({ p, mode, setMode }) {
  const m = p.missions
  const h = m.headline
  const stacked = mode === 'cumulative'
  return (
    <Card className="mt-4 p-5">
      <div className="text-xs font-black uppercase tracking-widest text-slate-500">
        {stacked ? 'Save this much every month' : `Largest single ${N.singular} needs`}
      </div>
      {h == null ? (
        <>
          <div className="mt-1 text-4xl font-black text-slate-600">—</div>
          <p className="mt-1 text-sm text-slate-500">
            {m.reason || (m.checked === 0
              ? `No ${N.plural} ticked. Add one and tick it to see the figure.`
              : `Every ticked ${N.singular} is out of reach — see the list below.`)}
          </p>
        </>
      ) : (
        <>
          <div className={`mt-1 font-mono text-4xl font-black ${m.overCapacity ? 'text-amber-300' : 'text-emerald-400'}`}>
            {fmt(h)}
          </div>
          <div className="mt-1 text-sm text-slate-400">
            {stacked
              ? `covers ${m.plan.length} ${m.plan.length === 1 ? N.singular : N.plural}`
              : 'a month, each one judged on its own'}
            {m.unreachable.length > 0 && (
              <span className="text-red-400"> · {m.unreachable.length} unreachable</span>
            )}
          </div>
          {!stacked && m.together != null && m.plan.length > 1 && (
            <p className="mt-2 text-xs text-slate-400">
              All {m.plan.length} {N.plural} together need <span className="font-mono font-bold text-slate-200">{fmt(m.together)}</span> a month.
              Switch to Cumulative for that figure.
            </p>
          )}
          {m.overCapacity && (
            <p className="mt-2 rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-300">
              Each of these is possible on its own, but not all of them together — {fmt(m.together)} a month
              is more than the {fmt(p.rates.maxPossible)} you could manage at your leanest.
            </p>
          )}
        </>
      )}
      {p.savingsEstimated && p.savings != null && (
        <p className="mt-2 rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-300">
          Based on an estimated {monthLabel(p.savingsAt)} savings balance ({fmtSigned(p.savings)}), not one you
          recorded. Record the real one on the Month tab.
        </p>
      )}

      <div className="mt-4 flex gap-1 rounded-xl bg-slate-800 p-1">
        {[['cumulative', 'Cumulative'], ['individual', 'Individual']].map(([id, label]) => (
          <button key={id} onClick={() => setMode(id)}
            className={`flex-1 rounded-lg py-2 text-sm font-bold transition ${
              mode === id ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'}`}>
            {label}
          </button>
        ))}
      </div>
      <p className="mt-1 px-1 text-[11px] text-slate-600">
        {stacked
          ? `Each ${N.singular} carries the ones before it — what you actually need in the pot by then.`
          : `Each ${N.singular} judged on its own, as if it were the only one.`}
      </p>

      <Explain title="How this is worked out">
        <Formula>
          required = (need by that date − savings now) ÷ months until then
          <br />headline = the largest of those (Individual: need = that {N.singular} alone)
        </Formula>
        <dl className="mt-2 space-y-1">
          <Row k="Savings now" v={p.savings == null ? '—' : fmtSigned(p.savings)}
            note={p.savingsAt ? `recorded ${monthLabel(p.savingsAt)}${p.savingsEstimated ? ' · estimated' : ''}` : ''} />
          <Row k="Mode" v={p.mode === 'cumulative' ? 'Cumulative' : 'Individual'} />
          <Row k="Ticked" v={`${m.checked}`} />
          <Row k="Unreachable" v={`${m.unreachable.length}`}
            note={`more than ${p.rates.maxPossible == null ? 'your maximum' : fmt(p.rates.maxPossible)}/mo would be needed`} />
        </dl>
        <p className="mt-2 text-[11px] text-slate-500">
          Recomputed from the actual savings balance every month, so a month of underpaying simply
          raises next month's figure. Unreachable {N.plural} are excluded — one fantasy would
          otherwise dominate the number and make it useless.
        </p>
      </Explain>
    </Card>
  )
}

/**
 * The Saved tile's month: its short name alone ("Nov") when it is one of the eleven
 * months before `today`'s, which is nearly always; otherwise with its four-digit year
 * ("Nov 2025", the month and year held together), so a month is never read as a day
 * ("Nov 26" as the 26th of November).
 */
export function savedMonthLabel(month, today) {
  const back = (today.y * 12 + today.m) - (month.y * 12 + month.m)
  const name = MONTHS_FULL[month.m - 1].slice(0, 3)
  return back >= 1 && back <= 11 ? name : `${name}\u00a0${month.y}`
}

function Metrics({ p, part, today }) {   // part: 'tiles' (above the chart) or 'explain' (below it)
  const r = p.rates
  const sm = p.savedMissions
  const blocked = p.savedBlocked
  // Money meant for a mission leaving that month explains a fall; it is not a
  // failure to save, so it is not painted red or scolded.
  // In the dollars printed on the two tiles, so the line under them agrees with them.
  const gap = r.committed != null && p.saved != null && !sm ? dollars(p.saved) - dollars(r.committed) : null
  const savedTone = sm ? (sm.short >= 1 ? 'text-amber-300' : 'text-slate-300') : isNegative(p.saved) ? 'text-red-400' : 'text-emerald-400'
  const landedIn = monthLabel(p.savedMonth)
  return (
    <>
      {part === 'tiles' && <>
      <Card className="mt-3 grid grid-cols-3 divide-x divide-slate-800 text-center">
        {/* A marked contribution set to take money back out commits a minus, and shows it. */}
        <Metric label="Set to save" value={r.committed} tone={r.committed < 0 ? 'text-amber-300' : 'text-sky-300'} signed={r.committed < 0} />
        <Metric label="Capacity" value={r.capacity} tone={r.capacity >= 0 ? 'text-emerald-400' : 'text-red-400'} signed />
        {/* Its month in its own label, so it reads as one month's change, never a running total. */}
        <Metric label={`Saved in ${savedMonthLabel(p.savedMonth, today)}`} value={p.saved} tone={savedTone} signed
          sub={p.saved == null ? 'balance not recorded' : null} />
      </Card>
      {gap != null && Math.abs(gap) >= 1 && (
        <p className={`mt-1 px-1 text-[11px] font-bold ${gap < 0 ? 'text-amber-300' : 'text-emerald-400'}`}>
          {gap < 0
            ? `${fmt(-gap)} less went in during ${landedIn} than you set out to save.`
            : `${fmt(gap)} more went in during ${landedIn} than you set out to save.`}
        </p>
      )}
      {sm && (
        <p className="mt-1 px-1 text-[11px] font-bold text-slate-400">
          {sm.items.map((x) => `${x.description} (${fmt(x.amount)})`).join(', ')} fell due in {landedIn}.
          If {sm.items.length === 1 ? 'it' : 'they'} came out of savings, {fmtSigned(sm.ifSpent)} went in
          {sm.shortIfNot == null ? '.'
            : sm.committed > 0
              ? `, which covers what you set out to save. If ${sm.items.length === 1 ? 'it was' : 'they were'} paid from elsewhere, ${fmt(sm.shortIfNot)} less went in than you set out to save.`
              : `. If ${sm.items.length === 1 ? 'it was' : 'they were'} paid from elsewhere, savings fell by ${fmt(sm.shortIfNot)}.`}
        </p>
      )}
      {sm && sm.short >= 1 && (
        <p className="mt-1 px-1 text-[11px] font-bold text-amber-300">
          {sm.committed > 0
            ? `${fmt(sm.short)} less went in during ${landedIn} than you set out to save, even counting the mission money as spent.`
            : `Savings fell by ${fmt(sm.short)} during ${landedIn}, even counting the mission money as spent.`}
        </p>
      )}
      {blocked && (
        <p className="mt-1 px-1 text-[11px] font-bold text-amber-300">
          {monthLabel(blocked.landed)}'s saving can't be worked out yet:{' '}
          {blocked.why === 'missing'
            ? `there is no ${monthLabel(blocked.month)} savings balance.`
            : `the ${monthLabel(blocked.month)} savings balance is an estimate, not one you recorded.`}
          {p.saved != null ? ` Showing ${landedIn} instead.` : ''} Record it on the Month tab.
        </p>
      )}
      </>}

      {part === 'explain' && <Card className="mt-3 p-4">
        <Explain title="Where Capacity comes from" open>
          <Formula>capacity = recurring income − recurring bills − everyday spending</Formula>
          <dl className="mt-2 space-y-1">
            <Row k="Recurring income" v={fmt(p.baselines.income)} note="active billers, one-offs excluded" />
            <Row k="Recurring bills" v={fmtSigned(p.baselines.bills)}
              note={cardBillsNote(p.baselines.rows)} />
            <Row k="Everyday spending" v={p.burn.ok ? `-${fmt(p.burn.value)}` : '—'}
              note={p.burn.ok ? `${p.burn.months} mo of ${monthLabel(p.burn.from)} → ${monthLabel(p.burn.flowTo)}` : p.burn.reason} />
            <Row k="= Capacity" v={r.capacity == null ? '—' : fmtSigned(r.capacity)} strong />
            <Row k="At your leanest" v={r.maxPossible == null ? '—' : fmtSigned(r.maxPossible)}
              note={r.leanClamped
                ? "you're already spending less than you ever have"
                : p.minBurnIsOverride ? 'using your own figure' : 'from your leanest stretches'} />
          </dl>
        </Explain>
        <Explain title="Where “Set to save” and “Saved” come from">
          <Formula>
            set to save = the transfer you marked as your savings contribution, its usual amount
            <br />saved = what landed in savings in a month = the balance at the start of the next month − the balance at its start
            <br />(both balances recorded, never estimated)
          </Formula>
          <dl className="mt-2 space-y-1">
            {p.committedDetail.rows.map((r) => (
              <Row key={r.name} k={r.name} v={r.value == null ? '—' : fmtSigned(r.value)} note={r.how} />
            ))}
            {!p.committedDetail.rows.length && (
              <p className="text-slate-500">{p.committedDetail.reason}</p>
            )}
            <Row k="= Set to save" v={r.committed == null ? '—' : fmtSigned(r.committed)} strong />
            <Row k={`Saved in ${landedIn}`} v={p.saved == null ? '—' : fmtSigned(p.saved)}
              note={p.saved == null ? 'needs a recorded savings balance at both ends'
                : `${monthLabel(addMonths(p.savedMonth.y, p.savedMonth.m, 1))} balance − ${monthLabel(p.savedMonth)} balance`}
              strong />
            {blocked?.guess != null && (
              <Row k={`${monthLabel(blocked.landed)} on estimated balances`} v={`about ${fmtSigned(blocked.guess)}`} below
                note="a guess: the app fills a missing balance in from the month before, so it is not used" />
            )}
          </dl>
          <p className="mt-2 text-[11px] text-slate-500">
            Saved is what actually landed in the savings account, so it can differ from what you
            set out to save. When a {N.singular} fell due in the month and Saved is short, the app
            cannot tell whether its money came out of savings or was paid from elsewhere, so the
            screen gives both readings and only calls it a shortfall when it is one either way.
            With nothing set to save, short means savings fell.
          </p>
        </Explain>
      </Card>}
    </>
  )
}

function Metric({ label, value, tone, sub, signed = false }) {
  return (
    <div className="p-3">
      <div className={`font-mono font-bold ${value == null ? 'text-slate-600' : tone}`}>
        {value == null ? '—' : signed ? fmtSigned(value) : fmt(value)}
      </div>
      <div className="text-[10px] font-bold uppercase text-slate-500">{label}</div>
      {sub && <div className="text-[9px] text-slate-600">{sub}</div>}
    </div>
  )
}

// ---------------------------------------------------------------- toggles

function Toggles({ basis, setBasis, horizon, setHorizon, anchor, onAnchor, today, p }) {
  const [pick, setPick] = useState(false)
  const hint = (BASES.find((b) => b.id === basis) || {}).hint
  return (
    <div className="mt-4">
      <div className="mb-1 px-1 text-[10px] font-black uppercase tracking-widest text-slate-500">Basis</div>
      <div className="flex gap-1 overflow-x-auto rounded-xl bg-slate-800 p-1">
        {BASES.map((b) => (
          <button key={b.id}
            // "Since…" opens the picker first and only switches basis once a
            // month is actually chosen. Switching on tap stranded anyone who
            // then cancelled: the basis selected no months, so the screen had
            // no toggle left to change it back with.
            onClick={() => (b.id === 'anchor' ? setPick(true) : setBasis(b.id))}
            className={`shrink-0 rounded-lg px-3 py-2 text-xs font-bold transition ${
              basis === b.id ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'}`}>
            {b.id === 'anchor' && anchor ? `Since ${MONTHS[anchor.month - 1]} ${String(anchor.year).slice(2)}` : b.label}
          </button>
        ))}
      </div>
      <p className="mt-1 px-1 text-[11px] text-slate-600">
        {hint} · using {p.window.months.length} month{p.window.months.length === 1 ? '' : 's'}
        {p.window.months.length > 0 && ` (${monthLabel(p.window.months[0])} → ${monthLabel(p.window.months.at(-1))})`}
      </p>

      {basis === 'anchor' && (
        <button onClick={() => setPick(true)} className="mt-1 px-1 text-[11px] font-bold text-sky-400">
          {anchor ? 'Change the anchor month' : 'Set the anchor month →'}
        </button>
      )}

      <div className="mt-3 mb-1 px-1 text-[10px] font-black uppercase tracking-widest text-slate-500">Horizon</div>
      <div className="flex gap-1 rounded-xl bg-slate-800 p-1">
        {HORIZONS.map((h) => (
          <button key={h.id} onClick={() => setHorizon(h.id)}
            className={`flex-1 rounded-lg py-2 text-xs font-bold transition ${
              horizon === h.id ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'}`}>
            {h.label}
          </button>
        ))}
      </div>

      <AnchorSheet open={pick} onClose={() => setPick(false)} anchor={anchor} today={today}
        completeList={p.completeList || []}
        onSave={(v) => { onAnchor(v); setBasis('anchor') }} />
    </div>
  )
}

function AnchorSheet({ open, onClose, anchor, onSave, today, completeList }) {
  // Default a year back, not to this month. Defaulting to today meant one stray
  // tap on "Set" chose an anchor with no complete months after it at all.
  const fallback = addMonths(today.y, today.m, -12)
  const [y, setY] = useState(anchor?.year || fallback.y)
  const [m, setM] = useState(anchor?.month || fallback.m)
  useEffect(() => {
    if (open) { setY(anchor?.year || fallback.y); setM(anchor?.month || fallback.m) }
  }, [open])
  if (!open) return null
  const years = []
  for (let k = today.y - 8; k <= today.y; k++) years.push(k)

  // Say up front how much history the choice leaves, and refuse one that leaves
  // too little, rather than accepting it and showing an empty screen afterwards.
  const covers = completeList.filter((x) => midx(x.y, x.m) >= midx(y, m)).length
  const tooShort = covers < 2

  return (
    <Sheet open={open} onClose={onClose} title="Anchor month">
      <p className="-mt-2 mb-4 text-sm text-slate-400">
        The month things changed — a new job, a house sold. Everything from here on is treated as
        the current regime, and it grows more reliable each month rather than staying at one.
      </p>
      <div className="flex gap-2">
        <select value={m} onChange={(e) => setM(Number(e.target.value))}
          className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
          {MONTHS_FULL.map((mo, i) => <option key={mo} value={i + 1}>{mo}</option>)}
        </select>
        <select value={y} onChange={(e) => setY(Number(e.target.value))}
          className="w-28 rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
          {years.map((yy) => <option key={yy} value={yy}>{yy}</option>)}
        </select>
      </div>

      <p className={`mt-2 text-xs font-bold ${tooShort ? 'text-amber-300' : 'text-slate-500'}`}>
        {tooShort
          ? `Only ${covers} complete month${covers === 1 ? '' : 's'} since then — not enough to work from. Pick something earlier.`
          : `Covers ${covers} complete months of history.`}
      </p>

      <div className="mt-5 flex gap-3">
        <Btn tone="dark" className="flex-1" onClick={onClose}>Cancel</Btn>
        <Btn className="flex-1" disabled={tooShort}
          onClick={() => { if (!tooShort) { onSave({ year: y, month: m }); onClose() } }}>
          Set
        </Btn>
      </div>
    </Sheet>
  )
}

// ------------------------------------------------------------------ chart

// Display helpers for the chart. Exported so the smoke test can pin them down;
// none of them is used on a write path.

// Round, readable axis: ticks on 1/2/5 steps, floor and ceiling on a tick, and
// a floor below zero only when the forecast line actually dips there.
export function chartScale({ series, plan, savings, horizonMonths, today }) {
  const end = series.at(-1)
  // Only missions that are drawn and reachable may set the scale. One
  // unreachable 'fantasy' target would otherwise flatten every other line;
  // those dots are pinned to the top edge instead.
  const planMax = Math.max(0, ...(plan || [])
    .filter((g) => g.targetDate && monthsUntil(g.targetDate, today) <= horizonMonths)
    .map((g) => g.targetAmount))
  const raw = Math.max(planMax * 1.2, (end.green ?? 0) * 1.1, (savings || 0) * 1.5, 1000)
  const top = Math.pow(10, Math.floor(Math.log10(raw))) / 2
  const hi = Math.ceil(raw / top) * top

  const lows = series.map((d) => d.saw).filter((v) => v != null)
  const lo = Math.max(Math.min(0, ...lows), -hi * 0.5)

  const f = (hi - lo) / 5
  const pow = Math.pow(10, Math.floor(Math.log10(f)))
  const q = f / pow
  const step = (q <= 1 ? 1 : q <= 2 ? 2 : q <= 2.5 ? 2.5 : q <= 5 ? 5 : 10) * pow
  const yMax = Math.ceil(hi / step) * step
  const yMin = Math.floor(lo / step) * step
  const ticks = []
  for (let v = yMin; v <= yMax + step / 2; v += step) ticks.push(Math.round(v * 100) / 100)
  return { yMin, yMax, ticks }
}

// 12k, -17.5k, 1.2M. Negatives keep their sign instead of printing raw.
export function fmtTick(v) {
  const a = Math.abs(v)
  const s = a >= 1e6 ? `${Math.round(a / 1e5) / 10}M` : a >= 1000 ? `${Math.round(a / 100) / 10}k` : String(a)
  return v < 0 ? `-${s}` : s
}

// The dot's colour, using the same names as the legend and the same figure as
// the mission's row: on track (what it needs each month is covered by what is
// already committed), needs more (reachable, but not at the committed rate), out
// of reach (the app's own verdict). "Needs each month" already allows for
// earlier missions drawing on the same pot when missions are stacked.
export function dotZone(g, committed) {
  if (g.reachable === false) return 'out'
  return committed != null && g.required != null && g.required <= committed ? 'on' : 'more'
}

// Labels sit above their dot. A label moves below, then to the right, then to the
// left, when the space it would take is worse: the share of it lying on another
// label counts 10 times over, each other dot's marker it lies on counts 1, and
// the cheapest side wins (ties go to the earlier side). Positions are fractions
// of the plot (0-1); a label is p.w wide (0.2 if not given) and 0.06 tall. Two
// missions with the same amount and month land on one spot: that marker is not
// "in the way" of the other's label, but the first one's label is, so the second
// goes elsewhere.
export function labelPositions(pts) {
  const H = 0.06
  const placed = []
  const out = new Map()
  const rect = (p, pos) => {
    const w = p.w ?? 0.2
    if (pos === 'right') return { x0: p.nx + 0.02, x1: p.nx + 0.02 + w, y0: p.ny - H / 2, y1: p.ny + H / 2 }
    if (pos === 'left') return { x0: p.nx - 0.02 - w, x1: p.nx - 0.02, y0: p.ny - H / 2, y1: p.ny + H / 2 }
    return pos === 'top'
      ? { x0: p.nx - w / 2, x1: p.nx + w / 2, y0: p.ny + 0.03, y1: p.ny + 0.03 + H }
      : { x0: p.nx - w / 2, x1: p.nx + w / 2, y0: p.ny - 0.03 - H, y1: p.ny - 0.03 }
  }
  const overlap = (r, o) =>
    Math.max(0, Math.min(r.x1, o.x1) - Math.max(r.x0, o.x0)) * Math.max(0, Math.min(r.y1, o.y1) - Math.max(r.y0, o.y0))
  const cost = (p, pos) => {
    const r = rect(p, pos)
    if (r.x0 < -0.05 || r.x1 > 1.05) return 100      // would run off the plot
    const markers = pts.filter((q) => q !== p && !(Math.abs(q.nx - p.nx) < 0.005 && Math.abs(q.ny - p.ny) < 0.005) &&
      q.nx >= r.x0 && q.nx <= r.x1 && q.ny >= r.y0 && q.ny <= r.y1).length
    const area = (r.x1 - r.x0) * (r.y1 - r.y0)
    return markers + 10 * placed.reduce((sum, q) => sum + overlap(r, rect(q, q.pos)) / area, 0)
  }
  for (const p of [...pts].sort((x, y) => x.nx - y.nx)) {
    let pos = 'top', best = Infinity
    for (const c of ['top', 'bottom', 'right', 'left']) {
      const k = cost(p, c)
      if (k < best - 1e-9) { best = k; pos = c }
    }
    placed.push({ ...p, pos })
    out.set(p.id, pos)
  }
  return out
}

const ZONES = {
  on: { color: C_GREEN, text: '#a7f3d0', name: 'On track', shape: 'circle' },
  more: { color: C_BLUE, text: '#bae6fd', name: 'Needs more', shape: 'diamond' },
  out: { color: C_RED, text: '#fca5a5', name: 'Out of reach', shape: 'triangle' },
}

// Colour plus shape, so the meaning does not rest on colour alone.
function Mark({ shape, color, cx, cy, size = 5 }) {
  const common = { fill: color, stroke: '#0f172a', strokeWidth: 1.5 }
  if (shape === 'diamond') {
    return <rect x={cx - size + 0.5} y={cy - size + 0.5} width={size * 2 - 1} height={size * 2 - 1}
      transform={`rotate(45 ${cx} ${cy})`} {...common} />
  }
  if (shape === 'triangle') {
    return <polygon points={`${cx},${cy - size - 1} ${cx + size + 1},${cy + size - 1} ${cx - size - 1},${cy + size - 1}`} {...common} />
  }
  return <circle cx={cx} cy={cy} r={size} {...common} />
}

// Exported for the hook-count test. The wrapper owns no hooks. It used to return early and then call useMemo, so
// the hook count changed when a savings balance first appeared and React threw.
export function Chart({ p, today, horizon }) {
  if (!p.series) {
    return (
      <Card className="mt-4 p-5 text-center">
        <div className="text-3xl">🏦</div>
        <p className="mt-2 text-sm text-slate-400">
          The chart starts from your savings balance. Record one and it appears.
        </p>
      </Card>
    )
  }
  return <ChartBody p={p} today={today} horizon={horizon} />
}

function ChartBody({ p, today, horizon }) {
  const series = p.series
  const dots = p.missions.rows.filter((g) => g.targetDate)
  const labels = dotLabels(dots)

  const { yMin, yMax, ticks: yTicks } = useMemo(() => chartScale({
    series, plan: p.missions.plan, savings: p.savings, horizonMonths: p.horizonMonths, today,
  }), [series, p.missions.plan, p.savings, p.horizonMonths, today])

  const data = useMemo(() => series.map((d) => {
    const g = d.green == null ? null : Math.min(d.green, yMax)
    const r = d.red == null ? null : Math.min(d.red, yMax)
    return {
      ...d,
      zGreen: g,
      zBlue: g == null || r == null ? null : Math.max(0, r - g),
      zRed: r == null ? null : Math.max(0, yMax - r),
    }
  }), [series, yMax])

  const drawn = dots
    .map((g) => ({ g, x: Math.max(0, monthsUntil(g.targetDate, today)) }))
    .filter((d) => d.x <= p.horizonMonths)
  // Label width as a share of the plot: about 6.5px a letter on a plot about 290px wide.
  const pos = labelPositions(drawn.map(({ g, x }) => ({
    id: g.id, nx: x / p.horizonMonths,
    ny: (Math.min(g.targetAmount, yMax) - yMin) / (yMax - yMin),
    w: Math.min(0.4, (String(labels.get(g.id)).length + 2) * 6.5 / 290),
  })))

  const ticks = []
  for (let t = 0; t <= p.horizonMonths; t += 12) ticks.push(t)
  const shortHistory = p.complete < 24

  return (
    <Card className="mt-3 p-4">
      <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1">
        <Key color={C_GREEN} shape="circle">On track</Key>
        <Key color={C_BLUE} shape="diamond">Needs more</Key>
        <Key color={C_RED} shape="triangle">Out of reach</Key>
        <Key color={C_SAW}>Forecast</Key>
      </div>

      <ResponsiveContainer width="100%" height={260}>
        <ComposedChart data={data} margin={{ top: 18, right: 10, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#1e293b" vertical={false} />
          <XAxis dataKey="t" type="number" domain={[0, p.horizonMonths]} ticks={ticks}
            tick={tickStyle} tickFormatter={(t) => (t === 0 ? 'now' : `+${Math.round(t / 12)}y`)} />
          {/* allowDataOverflow keeps the red boundary (and a deep dip in the
              forecast) from stretching the axis; they are clipped at the edge. */}
          <YAxis domain={[yMin, yMax]} ticks={yTicks} allowDataOverflow tick={tickStyle} width={44}
            tickFormatter={fmtTick} />

          <Area dataKey="zGreen" stackId="z" stroke="none" fill={C_GREEN} fillOpacity={0.12} isAnimationActive={false} />
          <Area dataKey="zBlue" stackId="z" stroke="none" fill={C_BLUE} fillOpacity={0.10} isAnimationActive={false} />
          <Area dataKey="zRed" stackId="z" stroke="none" fill={C_RED} fillOpacity={0.08} isAnimationActive={false} />

          <Line dataKey="green" stroke={C_GREEN} strokeWidth={1.5} dot={false} isAnimationActive={false} />
          <Line dataKey="red" stroke={C_RED} strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
          <Line dataKey="saw" stroke={C_SAW} strokeWidth={2.5} dot={false} isAnimationActive={false}
            strokeDasharray={horizon === 10 ? '2 3' : undefined} />

          {yMin < 0 && <ReferenceLine y={0} stroke="#64748b" strokeDasharray="2 3" />}
          <ReferenceLine x={0} stroke="#475569" />
          {/* Hollow when the balance it starts from is the app's guess, not a recorded one. */}
          <ReferenceDot x={0} y={p.savings} r={4}
            fill={p.savingsEstimated ? '#0f172a' : '#e2e8f0'}
            stroke={p.savingsEstimated ? '#e2e8f0' : 'none'} strokeWidth={p.savingsEstimated ? 1.5 : 0} />

          {drawn.map(({ g, x }) => {
            // Anything above the scale (an unreachable target) is pinned to the top edge with an arrow.
            const over = g.targetAmount > yMax
            const z = ZONES[dotZone(g, p.rates?.committed)]
            return (
              <ReferenceDot key={g.id} x={x} y={Math.min(g.targetAmount, yMax)} r={5}
                shape={(pt) => <Mark shape={z.shape} color={z.color} cx={pt.cx} cy={pt.cy} />}
                label={{ value: `${labels.get(g.id)}${over ? ' ↑' : ''}`, position: pos.get(g.id) || 'top',
                  fill: z.text, fontSize: 10, fontWeight: 700 }} />
            )
          })}

          <Tooltip content={<ChartTip savings={p.savings} />} cursor={{ stroke: '#475569' }} />
        </ComposedChart>
      </ResponsiveContainer>

      <div className="mt-2 space-y-1 text-[11px] text-slate-500">
        <p>
          Starts from {p.savingsEstimated ? `an estimated ${fmtSigned(p.savings)} (hollow dot)` : fmtSigned(p.savings)} today and
          resets to your real balance every month, so if mission money actually goes out the
          whole chart re-derives from the truth.
        </p>
        {p.burnRange && (
          <p>
            For scale: across {p.burnRange.n} six-month stretches your everyday spending has run
            anywhere from {fmt(p.burnRange.min)} to {fmt(p.burnRange.max)} a month. The forecast
            line assumes none of that variation.
          </p>
        )}
        {horizon === 10 && (
          <p className="text-amber-300/80">
            Ten years is an opinion, not a forecast{shortHistory ? ` — on ${p.complete} months of history` : ''}.
            Interest isn't modelled anywhere in here, and over a decade that stops being negligible.
          </p>
        )}
      </div>
    </Card>
  )
}

function Key({ color, shape, children }) {
  return (
    <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-slate-400">
      {shape ? (
        <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
          <Mark shape={shape} color={color} cx={6} cy={6} size={4} />
        </svg>
      ) : (
        <span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} />
      )}
      {children}
    </span>
  )
}

function ChartTip({ active, payload, savings }) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  const line = (color, name, v) => (
    <div className="flex items-center gap-2">
      <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: color }} />
      <span className="text-slate-400">{name}</span>
      <span className="ml-auto font-mono text-slate-200">{v == null ? '—' : fmtSigned(v)}</span>
    </div>
  )
  // The two boundary lines are named for the zones they close, as in the legend.
  return (
    <div className="min-w-[200px] rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs">
      <div className="mb-1 font-bold text-slate-300">{monthLabel(d)}</div>
      {line(C_SAW, 'Forecast', d.saw)}
      {line(C_GREEN, 'On track up to', d.green)}
      {line(C_RED, 'Needs more up to', d.red)}
      {d.saw != null && (
        <div className="mt-1.5 border-t border-slate-800 pt-1.5 font-mono text-slate-400">
          {fmtSigned(d.saw - savings)} vs today
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------ mission list

const STATUS_PILL = {
  active: { cls: 'bg-sky-400/15 text-sky-300', label: 'ACTIVE' },
  achieved: { cls: 'bg-emerald-500/15 text-emerald-400', label: 'ACHIEVED' },
  lapsed: { cls: 'bg-amber-400/15 text-amber-300', label: 'LAPSED' },
  abandoned: { cls: 'bg-slate-500/15 text-slate-400', label: 'DROPPED' },
}
const FILTERS = [['active', 'Active'], ['achieved', 'Achieved'], ['lapsed', 'Lapsed'], ['abandoned', 'Dropped']]

const PAGE = 20

function MissionList({ p, today, filter, setFilter, onOpen }) {
  const { missions, saveMission } = useData()
  const [limit, setLimit] = useState(PAGE)
  const sentinel = useRef(null)

  const required = useMemo(() => {
    const m = new Map()
    for (const r of p.missions.rows) m.set(r.id, r)
    return m
  }, [p.missions])

  const counts = useMemo(() => {
    const c = {}
    for (const g of missions) c[g.status || 'active'] = (c[g.status || 'active'] || 0) + 1
    return c
  }, [missions])

  const list = useMemo(() => missions
    .filter((g) => (g.status || 'active') === filter)
    .sort((a, b) => {
      const av = a.targetDate ? midx(a.targetDate.year, a.targetDate.month) : Infinity
      const bv = b.targetDate ? midx(b.targetDate.year, b.targetDate.month) : Infinity
      return av - bv
    }), [missions, filter])

  useEffect(() => { setLimit(PAGE) }, [filter])

  // Endless scroll: reveal another page whenever the foot of the list appears.
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver((e) => {
      if (e[0].isIntersecting) setLimit((n) => (n < list.length ? n + PAGE : n))
    }, { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [list.length])

  return (
    <div className="mt-5">
      <div className="flex gap-1 overflow-x-auto rounded-xl bg-slate-800 p-1">
        {FILTERS.map(([id, label]) => (
          <button key={id} onClick={() => setFilter(id)}
            className={`shrink-0 rounded-lg px-3 py-2 text-xs font-bold transition ${
              filter === id ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'}`}>
            {label}{counts[id] ? ` ${counts[id]}` : ''}
          </button>
        ))}
      </div>

      {!list.length ? (
        <Card className="mt-3 p-5 text-center text-sm text-slate-500">
          {filter === 'active'
            ? `No ${N.plural} yet. Add one above.`
            : `Nothing ${filter === 'abandoned' ? 'dropped' : filter} yet.`}
        </Card>
      ) : (
        <Card className="mt-3 divide-y divide-slate-800">
          {list.slice(0, limit).map((g) => (
            <MissionRow key={g.id} g={g} r={required.get(g.id)} today={today}
              onOpen={onOpen} onToggle={() => saveMission(g, { checked: !g.checked })} />
          ))}
        </Card>
      )}
      <div ref={sentinel} className="h-1" />
      {limit < list.length && (
        <p className="mt-2 text-center text-xs text-slate-600">{list.length - limit} more…</p>
      )}
    </div>
  )
}

export function MissionRow({ g, r, today, onOpen, onToggle }) {
  const status = g.status || 'active'
  const pill = STATUS_PILL[status] || STATUS_PILL.active
  const resolved = status !== 'active'
  const mo = g.targetDate ? monthsUntil(g.targetDate, today) : null

  return (
    <div className={`flex items-center ${resolved ? 'opacity-70' : ''}`}>
      {!resolved && (
        <button onClick={onToggle} aria-label={g.checked ? 'Untick' : 'Tick'}
          className={`ml-3 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-sm font-black transition ${
            g.checked ? 'bg-emerald-500 text-slate-950' : 'border border-slate-600 text-transparent'}`}>
          ✓
        </button>
      )}
      <button onClick={() => onOpen(g)} className="min-w-0 flex-1 px-3 py-3 text-left active:bg-slate-800/50">
        <div className="flex items-center gap-2">
          <span className={`truncate font-semibold ${status === 'achieved' ? 'text-slate-400 line-through' : 'text-slate-100'}`}>
            {g.description || 'Untitled'}
          </span>
          {resolved && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-black ${pill.cls}`}>{pill.label}</span>}
        </div>
        <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
          <span className="font-mono">{fmt(g.targetAmount)}</span>
          {g.targetDate && (
            <span>
              · {MONTHS[g.targetDate.month - 1]} {g.targetDate.year}
              {mo != null && !resolved && (mo < 0
                ? <span className="text-amber-300">{` (overdue ${-mo} mo)`}</span>
                : <span className="text-slate-600"> ({mo === 0 ? 'this month' : `${mo} mo`})</span>)}
            </span>
          )}
        </div>
        {!resolved && !g.checked && mo != null && mo < 0 && (
          <div className="mt-1 text-[11px] text-amber-300">Date passed and it was never ticked — re-date it or drop it.</div>
        )}
        {status === 'lapsed' && (
          <div className="mt-1 text-[11px] text-amber-300">Date passed without the balance covering it — re-date it or drop it.</div>
        )}
      </button>
      {!resolved && (
        <div className="mr-3 shrink-0 text-right">
          {r?.reachable === false ? (
            <span className="rounded-lg bg-red-500/15 px-2 py-1 text-[10px] font-black text-red-400">OUT OF REACH</span>
          ) : r && g.checked ? (
            <>
              <div className="font-mono text-sm font-bold text-emerald-400">{fmt(r.required)}</div>
              <div className="text-[9px] font-bold uppercase text-slate-600">per month</div>
            </>
          ) : null}
        </div>
      )}
    </div>
  )
}

export function MissionSheet({ g, open, onClose, today }) {
  const { addMission, saveMission, deleteMission } = useData()
  const isNew = !g
  const isOpen = isNew ? !!open : !!g
  const [form, setForm] = useState(null)
  const [lastKey, setLastKey] = useState(null)
  const [seedForm, setSeedForm] = useState(null)   // the form as it opened, to tell a change
  const [restored, setRestored] = useState(false)
  // A figure being typed and not yet left: kept aside with the rest (lib/drafts).
  const [typedNow, setTypedNow] = useState({})
  const typeInto = (k) => (v) => setTypedNow((cur) => ({ ...cur, [k]: v }))
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [tried, setTried] = useState(false)   // Save was pressed once: say what is missing
  const handedOver = useRef(false)            // a write has gone to the database from this sheet

  const key = isNew ? 'new' : g?.id
  if (isOpen && key !== lastKey) {
    setLastKey(key)
    setConfirmDelete(false)
    setTried(false)
    handedOver.current = false
    const seeded = (isNew
      ? { description: '', targetAmount: '', year: today.y + 1, month: today.m }
      : { description: g.description || '', targetAmount: g.targetAmount ? storedText(Math.abs(g.targetAmount)) : '',
          year: g.targetDate?.year || today.y + 1, month: g.targetDate?.month || today.m })
    const { value: d, stale } = takeDraft(`mission:${key}`, isNew ? null : seeded)
    setForm(d ?? seeded)
    setSeedForm(seeded)
    setTypedNow({})
    setRestored(d ? 'back' : stale ? 'stale' : false)
  }
  const draft = form && { ...form, ...typedNow }
  const finish = useKeepDraft(isOpen ? `mission:${key}` : null, isOpen && !!form, draft, !!form && formChanged(seedForm, draft), isNew ? null : seedForm)
  const close = () => { finish(); onClose() }
  if (!isOpen && lastKey) setLastKey(null)
  if (!isOpen || !form) return null

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  // The list has to include the mission's own year even when that is in the past,
  // or the select shows the wrong year while the form still holds the real one.
  const years = []
  for (let k = Math.min(form.year, today.y); k <= Math.max(form.year, today.y + 12); k++) years.push(k)
  const inPast = midx(Number(form.year), Number(form.month)) < midx(today.y, today.m)
  const { problems, fields: toSave } = planMissionSave(form, today, g)

  // Hand one write to the database and close. The sheet does not wait for the
  // server: offline, that answer comes whenever the phone is back, and a
  // refusal is said on screen by the data layer. A second tap on anything in
  // this sheet is ignored once one write has gone, so nothing is written twice.
  const hand = (write) => {
    if (handedOver.current) return
    handedOver.current = true
    write()
    close()
  }

  const save = () => {
    if (!toSave) { setTried(true); return } // the sheet says what is wrong and stays open
    hand(() => (isNew ? addMission(toSave) : saveMission(g, toSave)))
  }

  return (
    <Sheet open={isOpen} onClose={onClose} title={isNew ? `New ${N.singular}` : `Edit ${N.singular}`} dirty={formChanged(seedForm, form)}>
      <DraftBack show={restored} onStartOver={() => { setForm(seedForm); setTypedNow({}); setRestored(false) }} />
      {/* First in the sheet, where it is found without looking: marks the
          mission achieved as the app does when the balance covers it, with
          Undo. Like Drop, it ends the sheet: unsaved typing is not written
          and not kept, and a draft kept from an earlier visit is dropped. */}
      {!isNew && canAccomplishMission(g) && (
        <button type="button" onClick={() => hand(() => saveMission(g, missionAccomplishedFields(Date.now())))}
          className="mb-4 w-full rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-base font-bold text-emerald-300 transition active:bg-emerald-500/20">
          {N.Singular} accomplished
        </button>
      )}
      <Field label="What is it">
        <TextInput value={form.description} onChange={(e) => set('description', e.target.value)}
          placeholder="e.g. Family trip abroad" />
        {tried && problems.description && (
          <p role="alert" className="mt-1 text-xs font-bold text-red-400">Give this {N.singular} a name.</p>
        )}
      </Field>

      <Field label="Target amount">
        <AmountEditor value={form.targetAmount} onCommit={(v) => set('targetAmount', v)} onType={typeInto('targetAmount')} />
        {tried && problems.amount === 'blank' && (
          <p role="alert" className="mt-1 text-xs font-bold text-red-400">Enter the amount this {N.singular} needs.</p>
        )}
        {tried && problems.amount === 'zero' && (
          <p role="alert" className="mt-1 text-xs font-bold text-red-400">The amount has to be more than zero.</p>
        )}
      </Field>

      <Field label="Target month">
        <div className="flex gap-2">
          <select value={form.month} onChange={(e) => set('month', Number(e.target.value))}
            className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
            {MONTHS_FULL.map((mo, i) => <option key={mo} value={i + 1}>{mo}</option>)}
          </select>
          <select value={form.year} onChange={(e) => set('year', Number(e.target.value))}
            className="w-28 rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
            {years.map((yy) => <option key={yy} value={yy}>{yy}</option>)}
          </select>
        </div>
        {problems.month === 'past' && (
          <p role="alert" className="mt-2 text-xs font-bold text-red-400">
            That month has already passed. Pick this month or later.
          </p>
        )}
        {inPast && !isNew && (
          <p className="mt-2 text-xs font-bold text-amber-300">
            {g.status !== 'active'
              ? g.status === 'abandoned'
                ? `That month has already passed. Saving the date keeps this ${N.singular} dropped. To bring it back, use the button below: it returns unticked, waiting for a new month.`
                : `That month has already passed, so this ${N.singular} will stay ${g.status === 'achieved' ? 'achieved' : 'lapsed'}. Pick this month or later to put it back in play.`
              : `That month has already passed.`}
          </p>
        )}
      </Field>

      {!isNew && canDropMission(g) && (
        <Btn tone="dark" className="mb-3 w-full"
          onClick={() => hand(() => saveMission(g, missionDropFields(Date.now())))}>
          Drop this {N.singular}
        </Btn>
      )}
      {!isNew && (canRestoreMission(g) || canReopenAchievedMission(g, today)) && (
        <Btn tone="dark" className="mb-3 w-full"
          onClick={() => hand(() => saveMission(g, missionRestoreFields(g, today)))}>
          Put this {N.singular} back in play
        </Btn>
      )}
      {!isNew && g.status !== 'active' && (
        <p className="mb-3 rounded-xl bg-slate-800/60 px-4 py-3 text-xs text-slate-400">
          {g.status === 'achieved'
            ? canReopenAchievedMission(g, today)
              ? 'Achieved — kept as a record of what actually got done. Put it back in play above, or move the date forward to run it again.'
              : 'Achieved — kept as a record of what actually got done. Move the date forward to run it again.'
            : g.status === 'abandoned'
              ? `Dropped. Put it back in play above, or move the target date into the future.`
              : `Move the target date into the future to put this ${N.singular} back in play, or drop it.`}
        </p>
      )}

      <SheetFooter more>
        <div className="flex gap-3">
          <Btn tone="dark" className="flex-1" onClick={close}>Cancel</Btn>
          <Btn className="flex-1" onClick={save}>{isNew ? 'Add' : 'Save'}</Btn>
        </div>
      </SheetFooter>

      {!isNew && (
        <button
          onClick={() => {
            if (!confirmDelete) { setConfirmDelete(true); return }
            hand(() => deleteMission(g))
          }}
          className={`mt-4 w-full py-2 text-sm font-bold ${confirmDelete ? 'rounded-xl bg-red-500/15 text-red-300' : 'text-red-400'}`}>
          {confirmDelete ? `Tap again to delete this ${N.singular}` : `Delete — for mistakes, not for finished ${N.plural}`}
        </button>
      )}
    </Sheet>
  )
}

// ------------------------------------------------------------ assumptions

export function Assumptions({ p, prefs, savePrefs }) {
  const [open, setOpen] = useState(false)
  const [lean, setLean] = useState(storedText(prefs?.minBurnOverride, { signed: true }))
  useEffect(() => { setLean(storedText(prefs?.minBurnOverride, { signed: true })) }, [prefs?.minBurnOverride])

  const b = p.burn
  return (
    <Card className="mt-6 p-4">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between text-left">
        <span className="text-sm font-black uppercase tracking-wide text-slate-300">🔍 Assumptions</span>
        <span className="text-slate-500">{open ? '▾' : '▸'}</span>
      </button>
      {!open ? (
        <p className="mt-1 text-xs text-slate-600">Every input behind these numbers, and where it came from.</p>
      ) : (
        <div className="mt-3 space-y-4 text-xs">
          <section>
            <H>Window</H>
            <dl className="space-y-1">
              <Row k="Basis" v={(BASES.find((x) => x.id === p.basis) || {}).label} />
              <Row k="Months used" v={`${p.window.months.length}`}
                note={p.window.months.length ? `${monthLabel(p.window.months[0])} → ${monthLabel(p.window.months.at(-1))}` : ''} />
              <Row k="Complete months on record" v={`${p.complete}`} />
              <Row k="One-offs in the burn plug" v={p.window.excludeEpisodic ? 'Excluded' : 'Included'} />
            </dl>
          </section>

          <section>
            <H>Everyday spending (the plug)</H>
            <Formula>
              untracked = (income − bills) − (balance at the end − balance at the start) − saved into a new account
              <br />burn = untracked ÷ months
            </Formula>
            {b.ok ? (
              <dl className="mt-2 space-y-1">
                <Row k="Income in window" v={fmt(b.income)} />
                <Row k="Bills in window" v={fmtSigned(b.bills)} />
                {b.cardBills ? (
                  <Row k="Bills on cards, left out" v={fmtSigned(b.cardBills)}
                    note="their card payments are in the bills above" />
                ) : null}
                <Row k="Balance start" v={fmtSigned(b.balanceStart)} note={monthLabel(b.from)} />
                <Row k="Balance end" v={fmtSigned(b.balanceEnd)} note={monthLabel(b.to)} />
                <Row k="Accounts counted" v={`${b.accounts}`}
                  note={b.skippedAccounts.length ? `${b.skippedAccounts.join(', ')} left out` : 'recorded at both ends'} />
                {b.movedToNewAccounts > 0 && (
                  <Row k="Saved into a new account" v={`-${fmt(b.movedToNewAccounts)}`}
                    note="transfers into an account left out above, taken out of the total" />
                )}
                <Row k="Untracked total" v={fmt(b.untracked)}
                  note={`${b.months} months, ${monthLabel(b.from)} → ${monthLabel(b.flowTo)}`} />
                <Row k="= Everyday spending" v={`${fmt(b.value)}/mo`} strong />
                <Row k="One-off income seen" v={fmt(b.episodicIncome)} />
                <Row k="One-off bills seen" v={fmtSigned(b.episodicBills)} />
                {b.estimatedBalances > 0 && (
                  <Row k="Estimated balances used" v={`${b.estimatedBalances}`}
                    note="carried forward, not recorded — the burn figure inherits that guess" />
                )}
              </dl>
            ) : <p className="mt-2 text-slate-500">{b.reason}</p>}
            <p className="mt-2 text-[11px] text-slate-500">
              Computed once across the whole window, never per month and averaged: bills are often
              paid before the cash actually leaves, so single months swing wildly and can even come
              out negative. Card spending is already in the bills as the card payment, so this is
              debit and cash.{b.ok && b.cardBills ? ' Bills you marked as paid with a card are left out of the bills for the same reason.' : ''}
            </p>
            <p className="mt-1 text-[11px] text-slate-600">
              Balances are read as the money stood at the start of each month, so the last month in
              the window is only a balance: its own income and bills have not landed in it yet. The
              total therefore covers the months before it, and the divisor is that many months. If a
              balance is really entered mid-month the figure shifts by up to a month's worth, so
              treat it as approximate.
            </p>
            {b.ok && b.skippedAccounts.length > 0 && (
              <p className="mt-1 text-[11px] text-slate-600">
                Only accounts recorded at <em>both</em> ends of the window count toward the change
                in balance. A newly opened account would otherwise drop its whole balance into the
                sum as if that money had appeared from nowhere. It joins in once it has a full
                window behind it. Transfers you made into a new savings account while it was left
                out are taken out of the total, up to what the account has actually gained, so
                saving into it never shows up as everyday spending.
              </p>
            )}
          </section>

          <section>
            <H>At your leanest</H>
            <p className="mb-2 text-slate-500">
              This is the figure that lets the app call something impossible, so it should rest on
              "you have never lived this lean", not a guess. Change it if you disagree.
            </p>
            <dl className="space-y-1">
              <Row k="Leanest quarter of your 6-month stretches"
                v={p.observedMinBurn.value == null ? '—' : `${fmt(p.observedMinBurn.value)}/mo`}
                note={p.observedMinBurn.n ? `of ${p.observedMinBurn.n} stretches` : p.observedMinBurn.reason} />
              {p.observedMinBurn.adjusted && (
                <p className="text-[11px] text-slate-500">
                  A bill you marked as paid with a card began on it inside these stretches. Each
                  stretch is taken with that bill counted as Recurring bills counts it, so the
                  stretches compare with today's figures.
                </p>
              )}
              {p.observedMinBurn.absoluteMin != null && (
                <Row k="Single leanest stretch" v={`${fmt(p.observedMinBurn.absoluteMin)}/mo`} />
              )}
              <Row k="Your everyday spending now" v={p.burn.ok ? `${fmt(p.burn.value)}/mo` : '—'} />
              <Row k="In use" v={p.rates.lean == null ? '—' : `${fmt(p.rates.lean)}/mo`}
                note={p.rates.leanClamped ? 'clamped to today' : p.minBurnIsOverride ? 'your figure' : 'from history'} strong />
            </dl>
            {p.rates.leanClamped && (
              <p className="mt-2 rounded-lg bg-slate-800/60 px-3 py-2 text-[11px] text-slate-400">
                You are currently spending less than any six-month stretch on record, so today's
                figure is used instead. Without that, "at your leanest" would come out worse than
                where you already are.
              </p>
            )}
            <p className="mt-2 text-[11px] text-slate-600">
              The lower quartile is used rather than the single lowest stretch. One extreme month of
              bill timing can push a six-month window down to a few hundred dollars of groceries,
              fuel and everything else, which isn't frugality — it's an artefact. Taking the leanest
              quarter of stretches keeps the claim honest.
            </p>
            <div className="mt-2 flex items-end gap-2">
              <div className="flex-1">
                <AmountEditor value={lean} onCommit={(v) => setLean(v)} allowNegative />
              </div>
              <Btn tone="dark" className="!py-2.5 text-xs"
                onClick={() => { if (!amountProblem(lean, { allowNegative: true })) savePrefs({ minBurnOverride: parseAmount(String(lean)) ?? null }) }}>
                Use this
              </Btn>
              {p.minBurnIsOverride && (
                <Btn tone="dark" className="!py-2.5 text-xs"
                  onClick={() => { setLean(''); savePrefs({ minBurnOverride: null }) }}>
                  Reset
                </Btn>
              )}
            </div>
          </section>

          <section>
            <H>Set to save</H>
            <dl className="space-y-1">
              {p.committedDetail.rows.map((r) => (
                <Row key={r.name} k={r.name} v={r.value == null ? '—' : fmtSigned(r.value)} note={r.how} />
              ))}
              {!p.committedDetail.rows.length && <p className="text-slate-500">{p.committedDetail.reason}</p>}
            </dl>
          </section>

          <section>
            <H>Every biller feeding the forecast</H>
            <p className="mb-2 text-[11px] text-slate-500">
              Median rather than mean, so one odd month doesn't drag it. Bills that don't arrive
              monthly are spread across the months they cover — a six-month premium counts as a
              sixth of itself each month, biweekly pay as 26 packets a year. A bill with no
              frequency is expected every month, so it counts at its usual amount times the share
              of months it actually showed up in since it began: a $900 premium seen once in a year
              counts $75 a month. Set its frequency, or tick One-off, to say what it really is.
            </p>
            <div className="divide-y divide-slate-800">
              {p.baselines.rows.map((r) => (
                <div key={r.key} className="flex items-baseline gap-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate text-slate-300">
                    {r.name}
                    {r.share < 1 && <span className="ml-1.5 text-[10px] text-slate-600">{r.appeared} of {r.of} mo</span>}
                  </span>
                  {r.type === 'Transfer' ? (
                    <span className="shrink-0 text-[11px] text-slate-600">transfer — not counted either way</span>
                  ) : r.onCard ? (
                    <span className="shrink-0 text-right text-[11px] text-violet-300">
                      <span className="font-mono">{r.value == null ? 'no data' : `${fmt(r.value)}/mo`}</span> · in {r.onCard.name}
                      {r.inBills > 0 && <span className="block text-slate-500">{fmt(r.inBills)}/mo in bills: months before {r.cardSince ? monthLabel({ y: r.cardSince.year, m: r.cardSince.month }) : 'the mark'}</span>}
                    </span>
                  ) : (
                    <span className={`shrink-0 font-mono ${r.value == null ? 'text-slate-600' : r.type === 'Income' ? 'text-emerald-400' : 'text-slate-200'}`}>
                      {r.value == null ? (r.episodic ? 'one-off' : 'no data') : `${fmt(r.value)}/mo`}
                    </span>
                  )}
                  {r.type !== 'Transfer' && r.confidence === 'low' && <Chip tone="amber">thin</Chip>}
                  {r.method === 'override' && r.valueUse !== 'amount' && <Chip tone="green">set</Chip>}
                </div>
              ))}
            </div>
          </section>

          <section>
            <H>Rentals</H>
            <p className="text-[11px] text-slate-500">
              Rent taken as the highest of the last three actually received, scaled by how much of
              the time the unit has been let. Averaging the two together understates both. Neither
              follows the selected basis: the rent comes from all history, so a unit that has been
              empty for the whole basis still has a rent, and occupancy counts every complete month
              from the unit's first record. A month with no record counts as empty, because the
              spreadsheet import left out blank and zero months. Only rent ticked received counts,
              so a rent that was filled in but never arrived reads as an empty month.
            </p>
            <div className="mt-2 divide-y divide-slate-800">
              {p.baselines.rows.filter((r) => r.rental).map((r) => (
                <div key={r.key} className="py-1.5">
                  <div className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate text-slate-300">{r.name}</span>
                    <span className="shrink-0 font-mono text-emerald-400">{r.value == null ? '—' : fmt(r.value)}</span>
                  </div>
                  <div className="text-[11px] text-slate-500">{r.detail || r.reason}</div>
                </div>
              ))}
            </div>
          </section>

          <section>
            <H>Not modelled</H>
            <p className="text-[11px] text-slate-500">
              Interest and investment growth are treated as gravy and left out entirely. Savings is
              one pot with several markers on it, not per-mission envelopes.
            </p>
          </section>
        </div>
      )}
    </Card>
  )
}

// ------------------------------------------------------------------ bits

function H({ children }) {
  return <div className="mb-1.5 text-[10px] font-black uppercase tracking-widest text-slate-500">{children}</div>
}

function Formula({ children }) {
  return (
    <div className="rounded-lg bg-slate-950/60 px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-400">
      {children}
    </div>
  )
}

// Under Recurring bills: the bills paid with a card. Each is left out for the
// share of the window its card's payments held it, and counted here for the
// months before its mark began (lib/projections.js baselines). Nothing when none
// is marked.
function cardBillsNote(rows) {
  const on = rows.filter((r) => r.onCard)
  if (!on.length) return undefined
  const part = on.filter((r) => r.inBills > 0).length
  if (!part) return `${on.length} on cards left out: their card payments count`
  return `${on.length} on cards: left out for the months their card payments hold them, counted here for the months before`
}

export function Row({ k, v, note, strong, below }) {
  // `below` puts the note on its own line under the label, for a row whose figure
  // is too wide to share the line with both (a 360-wide phone broke the label
  // into single letters).
  if (below) {
    return (
      <div>
        <div className="flex items-baseline gap-2">
          <dt className={`min-w-0 flex-1 ${strong ? 'font-bold text-slate-200' : 'text-slate-400'}`}>{k}</dt>
          <dd className={`shrink-0 whitespace-nowrap font-mono ${strong ? 'font-bold text-slate-100' : 'text-slate-300'}`}>{v}</dd>
        </div>
        {note && <dd className="text-[10px] text-slate-600">{note}</dd>}
      </div>
    )
  }
  return (
    // The label and the note may both wrap; only the figure is fixed. A long note
    // (a list of skipped accounts) used to squeeze the label to nothing and push
    // the page sideways.
    <div className="flex items-baseline gap-2">
      <dt className={`min-w-0 flex-1 break-words ${strong ? 'font-bold text-slate-200' : 'text-slate-400'}`}>{k}</dt>
      {note && <dd className="min-w-0 max-w-[55%] break-words text-right text-[10px] text-slate-600">{note}</dd>}
      <dd className={`shrink-0 font-mono ${strong ? 'font-bold text-slate-100' : 'text-slate-300'}`}>{v}</dd>
    </div>
  )
}

function Explain({ title, children, open: initial = false }) {
  const [open, setOpen] = useState(initial)
  return (
    <div className="mt-3 border-t border-slate-800 pt-3">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between text-left">
        <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{title}</span>
        <span className="text-xs text-slate-600">{open ? '▾' : '▸'}</span>
      </button>
      {open && <div className="mt-2 text-xs">{children}</div>}
    </div>
  )
}
