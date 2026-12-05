import { useEffect, useMemo, useState } from 'react'
import { useData, DEFAULT_ENVELOPES } from '../lib/DataContext'
import { useToday } from '../lib/useToday'
import { trailingMonths, monthKey, MONTHS_FULL, MONTHS } from '../lib/dates'
import { BASIS_KEY, buildHistory, planFigures } from '../lib/projections'
import { fmt, fmtSigned, isNegative } from '../lib/money'
import { forMonth, monthTotals, byMonth } from '../lib/calc'
import { Card, Btn, Sheet, Field, TextInput } from '../components/ui'
import { hasContribution, toSavingsIn } from '../lib/savings'

const weekly = (n) => n * 12 / 52

export function Plan() {
  const { templates, instances, plan, savePlan, prefs, contributionKeys } = useData()
  const today = useToday()
  // 'typical' | 'month', remembered across tab switches like Projections does
  const [basis, setBasis] = useState(() => {
    const v = localStorage.getItem('bt.planBasis')
    return v === 'month' ? 'month' : 'typical'
  })
  useEffect(() => { localStorage.setItem('bt.planBasis', basis) }, [basis])
  const [editSheet, setEditSheet] = useState(false)

  const envelopes = plan?.envelopes?.length ? plan.envelopes : DEFAULT_ENVELOPES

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

  const setPct = (id, pct) => {
    savePlan({ envelopes: envelopes.map((e) => (e.id === id ? { ...e, pct } : e)) })
  }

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
              ? `The same recurring figures Projections starts from (${MONTHS[figures.from.m - 1]} ${figures.from.y} to ${MONTHS[figures.to.m - 1]} ${figures.to.y}): one-offs are left out, and rent counts by how much of the time the unit is let.`
              : `Not enough history for Projections' figures yet, so this is a plain average of the last ${typical.n} months. It counts one-offs, and any card payments, in full.${typical.cards ? ' Bills you marked as paid with a card are left out for the months they were on it: the card payments hold them.' : ''}`}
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
              <div className="mt-2 flex items-center gap-3">
                <input
                  type="range" min="0" max="60" step="1" value={e.pct || 0}
                  onChange={(ev) => setPct(e.id, Number(ev.target.value))}
                  className="h-2 flex-1"
                />
                <div className="w-12 text-right font-mono text-sm font-bold text-emerald-400">{e.pct || 0}%</div>
              </div>
            </Card>
          )
        })}

        <Card className={`p-4 ${over ? 'border-red-500/50' : 'border-emerald-500/40'}`}>
          <div className="flex items-baseline justify-between">
            <div className="font-black text-slate-100">💎 {toSavings == null ? 'To Savings / Goals' : 'Extra to Savings / Goals'}</div>
            <div className="text-right">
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
        <Btn tone="dark" className="flex-1" onClick={() => savePlan({ envelopes: DEFAULT_ENVELOPES })}>Reset defaults</Btn>
      </div>

      <EnvelopeEditor open={editSheet} onClose={() => setEditSheet(false)} envelopes={envelopes} savePlan={savePlan} />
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
      <div className="text-xs font-black uppercase tracking-widest text-slate-500">Versus Projections</div>
      <p className="mt-2 text-xs text-slate-400">
        Both tabs start from {fmtSigned(f.remainder)} left after bills. Projections works out what you can save
        by taking off what you really spent on everyday things, measured from your balances. This tab
        takes off what the envelopes say you will spend. The two agree when the envelopes add up to what
        you really spend.
      </p>
      <dl className="mt-3 space-y-1 text-xs">
        <Line k={`Envelopes (${allocated}% of the remainder)`} v={fmt(planned)} />
        <Line k="What you really spend (Projections)" v={f.everyday == null ? '—' : fmt(f.everyday)} />
        <Line k="Left to save, by this plan" v={over ? 'OVER' : fmt(toSave)} strong />
        <Line k="Capacity, by Projections" v={f.capacity == null ? '—' : fmtSigned(f.capacity)} strong />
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

function EnvelopeEditor({ open, onClose, envelopes, savePlan }) {
  const [name, setName] = useState('')
  const rename = (id, newName) =>
    savePlan({ envelopes: envelopes.map((e) => (e.id === id ? { ...e, name: newName } : e)) })
  const remove = (id) => savePlan({ envelopes: envelopes.filter((e) => e.id !== id) })
  const add = () => {
    const n = name.trim()
    if (!n) return
    const id = n.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Math.floor(Math.random() * 1e3)
    savePlan({ envelopes: [...envelopes, { id, name: n, pct: 5 }] })
    setName('')
  }
  return (
    <Sheet open={open} onClose={onClose} title="Edit envelopes">
      <div className="space-y-2">
        {envelopes.map((e) => (
          <div key={e.id} className="flex items-center gap-2">
            <TextInput value={e.name} onChange={(ev) => rename(e.id, ev.target.value)} className="flex-1 !py-2" />
            <button onClick={() => remove(e.id)} className="h-10 w-10 rounded-xl bg-red-500/15 text-red-400">✕</button>
          </div>
        ))}
      </div>
      <Field label="Add envelope">
        <div className="mt-1 flex gap-2">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Kids activities" className="flex-1" />
          <Btn onClick={add}>Add</Btn>
        </div>
      </Field>
      <Btn tone="dark" className="w-full" onClick={onClose}>Done</Btn>
    </Sheet>
  )
}
