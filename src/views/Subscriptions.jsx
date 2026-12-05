import { useMemo, useState } from 'react'
import { useData } from '../lib/DataContext'
import { useToday } from '../lib/useToday'
import { MONTHS, addMonths, monthKey, cmpMonth, ordinalDay } from '../lib/dates'
import { fmt, fmtCents } from '../lib/money'
import { freqLabel } from '../lib/frequency'
import { marksOf, cardIn } from '../lib/paidWith'
import { Card, Chip, Sheet, Btn } from '../components/ui'

// Anything filed under Subscription, plus the usual streaming suspects that
// tend to get filed as plain bills.
// Service names match at the start of a word, so "YouTubeTV" and "HBOMax" count.
// Everyday words ("max", "prime", "apple") must stand alone, so CarMax does not.
// A name that reads like a card, loan or policy payment is a bill, not a subscription.
const NAME_HINTS = /\b(netflix|hulu|disney|audible|kindle|youtube|spotify|paramount|peacock|hbo|roku|appletv|primevideo)|\b(prime|max|apple)\b/i
const NOT_SUB = /\b(card|visa|mastercard|amex|loan|mortgage|heloc|insurance)\b/i
export const isSubscription = (t) =>
  t.category === 'Subscription' || (NAME_HINTS.test(t.name || '') && !NOT_SUB.test(t.name || ''))

// A cancelled subscription only counts as money saved if it was still billing
// within the last year; one that stopped in 2019 is not this year's saving.
export const SAVED_WINDOW_MONTHS = 12
export const countsAsSaved = (s) => s.monthsSince != null && s.monthsSince <= SAVED_WINDOW_MONTHS

// Charges per year, used to put every frequency on a comparable $/month footing.
const PER_YEAR = { monthly: 12, biweekly: 26, semimonthly: 24, quarterly: 4, semiannual: 2, annual: 1 }

const CREEP_MIN = 0.5 // ignore rounding noise
const yy = (y) => `'${String(y).slice(2)}`
const monthTag = (y, m) => `${MONTHS[m - 1]} ${yy(y)}`
const chargeTag = (r) => (r.dueDay ? `${MONTHS[r.m - 1]} ${r.dueDay} ${yy(r.y)}` : monthTag(r.y, r.m))

// Everything one subscription row needs: 12-month series, current price,
// monthly equivalent, price creep vs a year ago, and when it last actually hit.
function buildSub(t, rows, today) {
  const months = Array.from({ length: 12 }, (_, k) => addMonths(today.y, today.m, k - 11))

  const totals = new Map()
  for (const i of rows) {
    if (cmpMonth(i.year, i.month, today.y, today.m) > 0) continue // future rows are forecasts, not history
    const k = monthKey(i.year, i.month)
    const cur = totals.get(k) || { y: i.year, m: i.month, amount: 0, charges: 0, paid: false, dueDay: null }
    const amt = Math.abs(i.amount || 0)
    // Credits are stored positive (a refund against the bill) -- money back, not
    // more spend, so they come off the month instead of inflating it.
    if (i.isCredit) cur.amount -= amt
    else if (amt > 0) { cur.amount += amt; cur.charges += 1 }
    cur.paid = cur.paid || !!i.paid
    if (i.dueDay != null) cur.dueDay = i.dueDay
    totals.set(k, cur)
  }
  for (const r of totals.values()) if (r.amount < 0) r.amount = 0 // refunded more than it charged

  const charged = [...totals.values()].filter((r) => r.amount > 0)
    .sort((a, b) => (a.y * 12 + a.m) - (b.y * 12 + b.m))
  const latest = charged[charged.length - 1] || null
  const lastPaid = [...charged].reverse().find((r) => r.paid) || null

  // The sticker price is per charge, not per month: a biweekly bill posts two
  // (sometimes three) rows in the same month.
  const unit = (r) => (r && r.charges ? r.amount / r.charges : 0)

  const series = months.map(({ y, m }) => {
    const r = totals.get(monthKey(y, m))
    return { y, m, amount: r ? r.amount : 0, unit: unit(r) }
  })

  const perYear = PER_YEAR[t.frequency || 'monthly'] || null
  const price = latest ? unit(latest) : Math.abs(t.amount || 0)
  const last12 = series.reduce((s, r) => s + r.amount, 0)
  // One-off / manual bills have no cadence to multiply, so use what actually hit.
  const perMonth = perYear ? (price * perYear) / 12 : last12 / 12

  let creep = null
  if (latest) {
    const back = addMonths(latest.y, latest.m, -12)
    const then = totals.get(monthKey(back.y, back.m))
    const delta = unit(latest) - unit(then)
    if (then && then.charges && delta >= CREEP_MIN) {
      creep = { delta, y: back.y, m: back.m }
    }
  }

  // A subscription that quietly stopped billing: nothing confirmed for longer
  // than its own cadence allows.
  const monthsSince = lastPaid ? (today.y * 12 + today.m) - (lastPaid.y * 12 + lastPaid.m) : null
  const gap = perYear ? 12 / perYear : null
  const stale = gap != null && monthsSince != null && monthsSince > gap + 1

  const first = series.find((r) => r.unit > 0)
  return {
    t, key: t.key, series, price, perMonth, perYear, creep, lastPaid, stale, monthsSince,
    baseline: first ? first.unit : 0,
  }
}

export function Subscriptions() {
  const { templates, instances } = useData()
  const today = useToday()
  const [open, setOpen] = useState(null)
  const [showDormant, setShowDormant] = useState(false)

  const byTemplate = useMemo(() => {
    const m = new Map()
    for (const i of instances) {
      if (!m.has(i.templateKey)) m.set(i.templateKey, [])
      m.get(i.templateKey).push(i)
    }
    return m
  }, [instances])

  const { active, dormant } = useMemo(() => {
    // What a subscription costs is shown whatever pays for it. One on a card this
    // month is tagged with the card, and the burden says how much of it is paid
    // inside card payments (lib/paidWith.js): the same test as the month's money,
    // so a mark that starts in a later month tags nothing yet.
    const marks = marksOf(templates, instances)
    const cardOf = (t) => cardIn(marks, t.key, today.y, today.m)
    const subs = templates.filter(isSubscription)
      .map((t) => ({ ...buildSub(t, byTemplate.get(t.key) || [], today), card: cardOf(t) }))
      .sort((a, b) => b.perMonth - a.perMonth)
    return { active: subs.filter((s) => s.t.active), dormant: subs.filter((s) => !s.t.active) }
  }, [templates, instances, byTemplate, today])

  const monthly = active.reduce((s, x) => s + x.perMonth, 0)
  const onCards = active.filter((s) => s.card).reduce((s, x) => s + x.perMonth, 0)
  const saved = dormant.filter(countsAsSaved).reduce((s, x) => s + x.perMonth, 0)
  const creeping = active.filter((s) => s.creep)
  const stalled = active.filter((s) => s.stale)

  return (
    <div className="mx-auto max-w-xl px-4 pt-4 pb-nav">
      <h1 className="text-xl font-extrabold text-slate-100">📺 Subscriptions</h1>
      <p className="mt-1 text-sm text-slate-500">
        What the small stuff actually adds up to — and which ones raised their price on you.
      </p>

      <Card className="mt-4 p-4">
        <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Subscription burden</div>
        <div className="mt-1 flex items-end justify-between gap-3">
          <div>
            <div className="font-mono text-4xl font-black leading-none text-slate-100">{fmt(monthly)}</div>
            <div className="mt-1 text-xs font-bold uppercase tracking-wide text-slate-500">per month</div>
          </div>
          <div className="text-right">
            <div className="font-mono text-2xl font-black leading-none text-red-400">{fmt(monthly * 12)}</div>
            <div className="mt-1 text-xs font-bold uppercase tracking-wide text-slate-500">per year</div>
          </div>
        </div>
        {active.some((s) => s.card) && (
          <p className="mt-2 text-xs text-violet-300">
            💳 {fmt(onCards)}/mo of this goes on cards, so it is paid inside those card payments.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-800 pt-3">
          <Chip tone="slate">📺 {active.length} active</Chip>
          <Chip tone="slate">🪦 {dormant.length} dormant</Chip>
          {creeping.length > 0 && <Chip tone="red">📈 {creeping.length} raised price</Chip>}
          {stalled.length > 0 && <Chip tone="amber">👻 {stalled.length} not billing</Chip>}
        </div>
      </Card>

      {active.length === 0 ? (
        <Card className="mt-4 p-6 text-center">
          <div className="text-3xl">🍿</div>
          <div className="mt-1 font-bold text-slate-300">No active subscriptions</div>
          <p className="mt-1 text-xs text-slate-500">
            Set a bill's category to Subscription and it shows up here.
          </p>
        </Card>
      ) : (
        <Card className="mt-4 divide-y divide-slate-800">
          {active.map((s) => <SubRow key={s.key} s={s} onOpen={setOpen} />)}
        </Card>
      )}

      {dormant.length > 0 && (
        <div className="mt-6">
          <button
            onClick={() => setShowDormant(!showDormant)}
            className="flex w-full items-center justify-between gap-3 px-1 py-3 text-left active:opacity-70"
          >
            <span className="text-xs font-black uppercase tracking-widest text-slate-500">
              🪦 Cancelled ({dormant.length}) {showDormant ? '▾' : '▸'}
            </span>
            <span className="font-mono text-sm font-bold text-emerald-400">
              saving {fmt(saved)}/mo
            </span>
          </button>
          <p className="mb-2 px-1 text-xs text-slate-600">
            That's {fmt(saved * 12)} a year you already clawed back (only ones that billed in the last 12 months).
          </p>
          {showDormant && (
            <Card className="divide-y divide-slate-800 opacity-80">
              {dormant.map((s) => (
                <button
                  key={s.key}
                  onClick={() => setOpen(s)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left active:bg-slate-800/50"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-slate-300">{s.t.name}</div>
                    <div className="text-xs text-slate-500">
                      last charged {s.lastPaid ? chargeTag(s.lastPaid) : 'never'}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-mono text-sm font-bold text-slate-500 line-through">{fmtCents(s.price)}</div>
                    {countsAsSaved(s) && <div className="text-[10px] font-bold uppercase text-emerald-500">saved</div>}
                  </div>
                </button>
              ))}
            </Card>
          )}
        </div>
      )}

      <SubSheet s={open} onClose={() => setOpen(null)} today={today} />
    </div>
  )
}

function SubRow({ s, onOpen }) {
  const { t } = s
  return (
    <button onClick={() => onOpen(s)} className="w-full px-4 py-3 text-left active:bg-slate-800/50">
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0 truncate font-semibold text-slate-100">{t.name}</div>
        <div className="shrink-0 text-right">
          <div className="font-mono font-bold text-slate-100">{fmtCents(s.price)}</div>
          {s.perYear !== 12 && (
            <div className="text-[10px] font-bold text-slate-500">{fmt(s.perMonth)}/mo</div>
          )}
        </div>
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
        <span>{t.dueLabel || (t.dueDay ? ordinalDay(t.dueDay) : '—')}</span>
        {t.autopay && <span className="font-bold text-sky-500">AUTO</span>}
        {s.card && <span className="font-bold text-violet-400">💳 {s.card.name}</span>}
        {s.perYear !== 12 && <span>· {freqLabel(t.frequency || 'monthly')}</span>}
        <span>· last {s.lastPaid ? chargeTag(s.lastPaid) : 'never'}</span>
      </div>
      <div className="mt-2">
        <Spark series={s.series} baseline={s.baseline} />
      </div>
      {(s.creep || s.stale) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {s.creep && (
            <Chip tone="red">📈 +{fmtCents(s.creep.delta)} since {monthTag(s.creep.y, s.creep.m)}</Chip>
          )}
          {s.stale && <Chip tone="amber">👻 no charge in {s.monthsSince} mo</Chip>}
        </div>
      )}
    </button>
  )
}

// 12 months, one cell each. Empty cell = a month it never billed; red = charged
// more than it did at the start of the window. The badge says it in words too.
function Spark({ series, baseline }) {
  const max = Math.max(...series.map((r) => r.amount), 1)
  return (
    <div className="flex h-6 items-stretch gap-[2px]" aria-hidden="true">
      {series.map((r) => {
        const h = r.amount ? Math.max(14, Math.round((r.amount / max) * 100)) : 0
        const up = baseline > 0 && r.unit > baseline + CREEP_MIN
        return (
          <div key={`${r.y}-${r.m}`} className="flex flex-1 items-end rounded-sm bg-slate-800">
            <div
              className={`w-full rounded-sm ${up ? 'bg-red-400/80' : 'bg-slate-500'}`}
              style={{ height: `${h}%` }}
            />
          </div>
        )
      })}
    </div>
  )
}

function SubSheet({ s, onClose, today }) {
  const { setDormant } = useData()
  const [busy, setBusy] = useState(false)
  if (!s) return null

  const rows = [...s.series].reverse().map((r, idx, all) => {
    const prev = all.slice(idx + 1).find((x) => x.amount > 0)
    const delta = r.amount > 0 && prev ? r.amount - prev.amount : 0
    return { ...r, delta: Math.abs(delta) >= CREEP_MIN ? delta : 0 }
  })

  const toggle = async () => {
    setBusy(true)
    try {
      await setDormant(s.t, s.t.active)
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={!!s} onClose={onClose} title={s.t.name}>
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className="font-mono text-3xl font-black leading-none text-slate-100">{fmtCents(s.price)}</div>
          <div className="mt-1 text-xs font-bold uppercase tracking-wide text-slate-500">
            {freqLabel(s.t.frequency || 'monthly')}
          </div>
        </div>
        <div className="text-right">
          <div className="font-mono text-lg font-bold text-red-400">{fmt(s.perMonth * 12)}</div>
          <div className="text-xs font-bold uppercase tracking-wide text-slate-500">per year</div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {s.t.autopay && <Chip tone="blue">🏦 Autopay</Chip>}
        {s.card && <Chip tone="slate">💳 On {s.card.name}</Chip>}
        <Chip tone={s.lastPaid ? 'slate' : 'amber'}>
          🗓️ Last charged {s.lastPaid ? chargeTag(s.lastPaid) : 'never'}
        </Chip>
        {s.creep && <Chip tone="red">📈 +{fmtCents(s.creep.delta)} since {monthTag(s.creep.y, s.creep.m)}</Chip>}
        {s.stale && <Chip tone="amber">👻 Nothing in {s.monthsSince} months</Chip>}
      </div>

      <div className="mt-4 text-[10px] font-black uppercase tracking-widest text-slate-500">
        Last 12 months
      </div>
      <div className="mt-1 divide-y divide-slate-800 rounded-xl bg-slate-800/40 px-3">
        {rows.map((r) => (
          <div key={`${r.y}-${r.m}`} className="flex items-center justify-between gap-3 py-2.5">
            <span className={`text-xs font-bold uppercase tracking-wide ${
              r.y === today.y && r.m === today.m ? 'text-emerald-400' : 'text-slate-400'}`}>
              {monthTag(r.y, r.m)}
            </span>
            <div className="flex items-center gap-3">
              {r.delta !== 0 && (
                <span className={`font-mono text-xs font-bold ${r.delta > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                  {r.delta > 0 ? '+' : '−'}{fmtCents(r.delta)}
                </span>
              )}
              <span className={`w-20 text-right font-mono font-bold ${r.amount ? 'text-slate-100' : 'text-slate-600'}`}>
                {r.amount ? fmtCents(r.amount) : '—'}
              </span>
            </div>
          </div>
        ))}
      </div>

      <p className="mt-3 text-xs text-slate-600">
        {s.t.active
          ? 'Going dormant stops it generating future months. History is kept.'
          : 'Bringing it back starts generating future months again.'}
      </p>
      <div className="mt-3 flex gap-3">
        <Btn tone="dark" className="flex-1" onClick={onClose}>Close</Btn>
        {s.t.active ? (
          <Btn tone="danger" className="flex-1" disabled={busy} onClick={toggle}>
            {busy ? 'Working…' : '🪦 Make dormant'}
          </Btn>
        ) : (
          <Btn className="flex-1" disabled={busy} onClick={toggle}>
            {busy ? 'Working…' : '↩️ Bring it back'}
          </Btn>
        )}
      </div>
    </Sheet>
  )
}
