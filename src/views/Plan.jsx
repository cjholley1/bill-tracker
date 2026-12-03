import { useEffect, useMemo, useState } from 'react'
import { useData, DEFAULT_ENVELOPES } from '../lib/DataContext'
import { todayParts, trailingMonths, monthKey, MONTHS_FULL } from '../lib/dates'
import { fmt, fmtSigned, isNegative } from '../lib/money'
import { forMonth, monthTotals, byMonth } from '../lib/calc'
import { Card, Btn, Sheet, Field, TextInput } from '../components/ui'

const weekly = (n) => n * 12 / 52

export function Plan() {
  const { instances, plan, savePlan } = useData()
  const today = todayParts()
  // 'typical' | 'month', remembered across tab switches like Projections does
  const [basis, setBasis] = useState(() => {
    const v = localStorage.getItem('bt.planBasis')
    return v === 'month' ? 'month' : 'typical'
  })
  useEffect(() => { localStorage.setItem('bt.planBasis', basis) }, [basis])
  const [editSheet, setEditSheet] = useState(false)

  const envelopes = plan?.envelopes?.length ? plan.envelopes : DEFAULT_ENVELOPES

  const thisMonth = useMemo(() => {
    const t = monthTotals(forMonth(instances, today.y, today.m).filter((i) => i.category !== 'Transfer'))
    return t
  }, [instances])

  const typical = useMemo(() => {
    const months = trailingMonths(12, today)
    const map = byMonth(instances)
    let inc = 0, exp = 0, n = 0
    for (const { y, m } of months) {
      const list = (map.get(monthKey(y, m)) || []).filter((i) => i.category !== 'Transfer')
      if (!list.length) continue
      const t = monthTotals(list)
      inc += t.income; exp += t.expense; n++
    }
    return n ? { income: inc / n, expense: exp / n, net: (inc + exp) / n, n } : { income: 0, expense: 0, net: 0, n: 0 }
  }, [instances])

  const src = basis === 'typical' ? typical : thisMonth
  const remainder = Math.max(0, src.net)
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
          {[['typical', `Typical month (avg of ${typical.n || 0})`], ['month', `${MONTHS_FULL[today.m - 1]} actuals`]].map(([k, label]) => (
            <button key={k} onClick={() => setBasis(k)}
              className={`flex-1 rounded-xl px-2 py-2 text-xs font-bold transition ${
                basis === k ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-400'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-3 text-center">
          <div>
            <div className="font-mono font-bold text-emerald-400">{fmt(src.income)}</div>
            <div className="text-[10px] font-bold uppercase text-slate-500">Income</div>
          </div>
          <div>
            <div className="font-mono font-bold text-red-400">−{fmt(src.expense)}</div>
            <div className="text-[10px] font-bold uppercase text-slate-500">Bills</div>
          </div>
          <div>
            <div className={`font-mono font-black text-lg ${isNegative(src.net) ? 'text-red-400' : 'text-emerald-400'}`}>{fmtSigned(src.net)}</div>
            <div className="text-[10px] font-bold uppercase text-slate-500">Remainder</div>
          </div>
        </div>
        {src.net < 0 && (
          <div className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-xs font-bold text-red-400">
            Bills exceed income on this basis — nothing to allocate.
          </div>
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
            <div className="font-black text-slate-100">💎 To Savings / Goals</div>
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

      <div className="mt-4 flex gap-3">
        <Btn tone="dark" className="flex-1" onClick={() => setEditSheet(true)}>✏️ Edit envelopes</Btn>
        <Btn tone="dark" className="flex-1" onClick={() => savePlan({ envelopes: DEFAULT_ENVELOPES })}>Reset defaults</Btn>
      </div>

      <EnvelopeEditor open={editSheet} onClose={() => setEditSheet(false)} envelopes={envelopes} savePlan={savePlan} />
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
