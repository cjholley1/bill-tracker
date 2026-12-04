import { useMemo, useState } from 'react'
import { useData } from '../lib/DataContext'
import { todayParts } from '../lib/dates'
import { fmt, fmtSigned, isNegative } from '../lib/money'
import { forMonth, propertyStats } from '../lib/calc'
import { Card, Chip, Sheet, Field, TextInput, Toggle, Btn } from '../components/ui'
import { propertyChanges } from '../lib/writeGuards'


export function Properties() {
  const { properties, instances } = useData()
  const today = todayParts()
  const [editing, setEditing] = useState(null)

  const enriched = useMemo(() => properties.map((p) => ({
    ...p,
    stats: propertyStats(instances, p.name, today),
    equity: p.estValue != null && p.mortgageBalance != null ? p.estValue - p.mortgageBalance : null,
  })), [properties, instances])

  const rentals = enriched.filter((p) => p.isRental)

  const portfolio = useMemo(() => {
    const cf = rentals.reduce((s, p) => s + p.stats.cashflow, 0)
    const rent = rentals.reduce((s, p) => s + p.stats.income, 0)
    const debt = rentals.reduce((s, p) => s + p.stats.mortgage, 0)
    const equity = enriched.reduce((s, p) => s + (p.equity ?? 0), 0)
    const hasEquity = enriched.some((p) => p.equity != null)
    // rent collected this month, live
    const thisMonth = forMonth(instances, today.y, today.m)
    const received = rentals.filter((p) =>
      thisMonth.some((i) => i.category === p.name && i.type === 'Income' && i.paid && i.amount > 0))
    const missing = rentals.filter((p) => !received.includes(p) &&
      thisMonth.some((i) => i.category === p.name && i.type === 'Income' && i.amount > 0))
    return { cf, rent, debt, equity, hasEquity, received, missing }
  }, [rentals, enriched, instances])

  return (
    <div className="mx-auto max-w-xl px-4 pt-4 pb-nav">
      <h1 className="text-xl font-extrabold text-slate-100">🏘️ Properties</h1>

      <Card className="mt-4 p-4">
        <div className="text-xs font-black uppercase tracking-widest text-slate-500">Portfolio · trailing 12 months</div>
        <div className="mt-2 grid grid-cols-3 text-center">
          <div>
            <div className={`font-mono text-lg font-black ${isNegative(portfolio.cf) ? 'text-red-400' : 'text-emerald-400'}`}>{fmtSigned(portfolio.cf)}</div>
            <div className="text-[10px] font-bold uppercase text-slate-500">Net cash flow</div>
          </div>
          <div>
            <div className="font-mono text-lg font-bold text-emerald-400">{fmt(portfolio.rent / 12)}</div>
            <div className="text-[10px] font-bold uppercase text-slate-500">Rents /mo</div>
          </div>
          <div>
            <div className="font-mono text-lg font-bold text-red-400">{fmt(portfolio.debt / 12)}</div>
            <div className="text-[10px] font-bold uppercase text-slate-500">Debt svc /mo</div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3">
          <Chip tone={portfolio.missing.length ? 'amber' : 'green'}>
            {portfolio.missing.length === 0
              ? `✓ All ${portfolio.received.length} rents in this month`
              : `${portfolio.received.length}/${portfolio.received.length + portfolio.missing.length} rents in`}
          </Chip>
          {portfolio.missing.map((p) => <Chip key={p.name} tone="red">⏳ {p.name}</Chip>)}
          {portfolio.hasEquity && <Chip tone="blue">💎 {fmt(portfolio.equity)} equity</Chip>}
        </div>
      </Card>

      <div className="mt-4 space-y-4">
        {enriched.map((p) => <PropertyCard key={p.id || p.name} p={p} onEdit={() => setEditing(p)} />)}
      </div>

      <PropertySheet p={editing} onClose={() => setEditing(null)} />
    </div>
  )
}

function KPI({ label, value, tone = 'text-slate-100' }) {
  return (
    <div className="rounded-xl bg-slate-800/60 px-3 py-2">
      <div className={`font-mono text-sm font-bold ${tone}`}>{value}</div>
      <div className="text-[9px] font-bold uppercase tracking-wide text-slate-500">{label}</div>
    </div>
  )
}

function PropertyCard({ p, onEdit }) {
  const s = p.stats
  // Ratios only mean something for an income property; the family home has no rent to divide by.
  const expRatio = p.isRental && s.income > 0 ? Math.round(((-(s.expense - s.mortgage)) / s.income) * 100) : null
  const capRate = p.isRental && p.estValue > 0 ? ((s.noi / p.estValue) * 100).toFixed(1) : null
  const coc = p.isRental && p.cashInvested > 0 ? ((s.cashflow / p.cashInvested) * 100).toFixed(1) : null
  // Name only what is actually missing: cap rate needs the value, equity needs value and balance.
  const missing = [p.estValue == null && 'est. value', p.mortgageBalance == null && 'mortgage balance'].filter(Boolean)
  const unlocks = p.isRental && p.estValue == null ? 'equity & cap rate' : 'equity'
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-lg font-black text-slate-100">
            {p.name} {p.isRental ? '' : <span className="ml-1 text-xs font-bold text-slate-500">PRIMARY</span>}
          </div>
          <div className="text-xs text-slate-500">
            {[p.mortgageHolder, p.interestRate ? `${p.interestRate}%` : null, p.insuranceCarrier].filter(Boolean).join(' · ')}
          </div>
        </div>
        <button onClick={onEdit} className="rounded-xl bg-slate-800 px-3 py-2 text-xs font-bold text-slate-300 active:bg-slate-700">✏️ Edit</button>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        {p.isRental
          ? <KPI label="Cash flow /mo (T12)" value={fmtSigned(s.cashflow / 12)}
              tone={s.cashflow >= 0 ? 'text-emerald-400' : 'text-red-400'} />
          : <KPI label="Carrying cost /mo (T12)" value={fmt(Math.max(0, -s.expense) / 12)} />}
        {p.isRental && <KPI label="Rent collected" value={`${s.rentMonths}/${s.months} mo`}
          tone={s.rentMonths >= s.months - 1 ? 'text-emerald-400' : 'text-amber-300'} />}
        {expRatio != null && <KPI label="Op expense ratio" value={`${expRatio}%`}
          tone={expRatio <= 50 ? 'text-emerald-400' : 'text-amber-300'} />}
        {p.equity != null && <KPI label="Equity" value={fmt(p.equity)} tone="text-sky-300" />}
        {capRate && <KPI label="Cap rate (NOI)" value={`${capRate}%`} tone="text-sky-300" />}
        {coc && <KPI label="Cash-on-cash" value={`${coc}%`} tone="text-sky-300" />}
      </div>

      {p.isRental && s.unreceivedMonths > 0 && (
        <p className="mt-2 text-[10px] text-amber-300">
          {s.unreceivedMonths} {s.unreceivedMonths === 1 ? 'month has' : 'months have'} rent entered but not ticked received, so
          {s.unreceivedMonths === 1 ? ' it is' : ' they are'} left out of the cash flow above.
        </p>
      )}

      {missing.length > 0 && (
        <p className="mt-2 text-[10px] text-slate-600">
          Add {missing.join(' + ')} to unlock {unlocks}.
        </p>
      )}
      {p.notes && <p className="mt-2 text-xs text-slate-400">📝 {p.notes}</p>}
    </Card>
  )
}

function PropertySheet({ p, onClose }) {
  const { saveProperty } = useData()
  const [form, setForm] = useState(null)
  const [lastId, setLastId] = useState(null)
  const id = p?.id || p?.name
  if (p && id !== lastId) {
    setLastId(id)
    setForm({
      isRental: !!p.isRental, mortgageHolder: p.mortgageHolder || '', interestRate: p.interestRate ?? '',
      insuranceCarrier: p.insuranceCarrier || '', managementFee: p.managementFee ?? '',
      maintenanceReserve: p.maintenanceReserve ?? '', rentAmount: p.rentAmount ?? '',
      purchasePrice: p.purchasePrice ?? '', estValue: p.estValue ?? '', mortgageBalance: p.mortgageBalance ?? '',
      cashInvested: p.cashInvested ?? '', notes: p.notes || '',
    })
  }
  if (!p && lastId) setLastId(null)
  if (!p || !form) return null
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  // Only what differs is written, and a figure the form cannot read is flagged
  // and refused: it is never stored as "not set" or as some other number.
  const { patch, unreadable } = propertyChanges(p, form)
  // plain function (not a component) so inputs keep focus across re-renders
  const numField = (k, label) => (
    <Field label={label}>
      <TextInput inputMode="decimal" value={form[k]} onChange={(e) => set(k, e.target.value)} placeholder="—"
        aria-invalid={unreadable.includes(k) ? true : undefined} />
      {unreadable.includes(k) && (
        <p role="alert" className="mt-1 text-xs font-bold text-red-400">Not understood. Check the figure.</p>
      )}
    </Field>
  )
  const save = async () => {
    if (unreadable.length) return
    // A property with no record of its own yet is created with its name.
    if (Object.keys(patch).length) await saveProperty(id, p.id ? patch : { name: p.name, ...patch })
    onClose()
  }
  return (
    <Sheet open={!!p} onClose={onClose} title={`Edit ${p.name}`}>
      <div className="mb-4 rounded-xl bg-slate-800/60 px-4 py-2">
        <Toggle checked={form.isRental} onChange={(v) => set('isRental', v)} label="Rental property" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Mortgage holder">
          <TextInput value={form.mortgageHolder} onChange={(e) => set('mortgageHolder', e.target.value)} />
        </Field>
        {numField('interestRate', 'Interest rate %')}
        <Field label="Insurance carrier">
          <TextInput value={form.insuranceCarrier} onChange={(e) => set('insuranceCarrier', e.target.value)} />
        </Field>
        {numField('rentAmount', 'Rent /mo')}
        {numField('managementFee', 'Mgmt fee /mo')}
        {numField('maintenanceReserve', 'Maint. reserve /mo')}
      </div>
      <div className="mb-1 mt-2 text-xs font-black uppercase tracking-widest text-sky-400">KPI inputs</div>
      <div className="grid grid-cols-2 gap-3">
        {numField('purchasePrice', 'Purchase price')}
        {numField('estValue', 'Est. current value')}
        {numField('mortgageBalance', 'Mortgage balance')}
        {numField('cashInvested', 'Cash invested')}
      </div>
      <Field label="Notes">
        <TextInput value={form.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
      <div className="flex gap-3">
        <Btn tone="dark" className="flex-1" onClick={onClose}>Cancel</Btn>
        <Btn className="flex-1" onClick={save}>Save</Btn>
      </div>
    </Sheet>
  )
}
