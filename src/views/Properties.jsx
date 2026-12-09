import { takeDraft, useKeepDraft } from '../lib/drafts'
import { DraftBack } from '../components/DraftBack'
import { useMemo, useRef, useState } from 'react'
import { useData } from '../lib/DataContext'
import { todayParts } from '../lib/dates'
import { fmt, fmtSigned, isNegative } from '../lib/money'
import { forMonth, propertyStats } from '../lib/calc'
import { Card, Chip, Sheet, SheetFooter, Field, TextInput, Toggle, Btn, SumAnswer } from '../components/ui'
import { propertyChanges, propertyFigure, PROPERTY_MONEY } from '../lib/writeGuards'
import { formChanged } from '../lib/formChanged'
import {
  plannedLine, cameInLine, sinceBought, sinceBoughtTile, isSold, soldAtOf, monthName, soldStatsFrom,
  liveBillsOf, saleMonths, NEW_PROPERTY_PROBLEM, negativeCosts, earlierFeeLine, billsFiledUnder, hasRentFigure,
} from '../lib/properties'


export function Properties() {
  const { properties, instances, undoAction } = useData()
  const today = todayParts()
  const [editing, setEditing] = useState(null)
  const [adding, setAdding] = useState(false)

  const enriched = useMemo(() => properties.map((p) => ({
    ...p,
    stats: propertyStats(instances, p.name, today),
    equity: p.estValue != null && p.mortgageBalance != null ? p.estValue - p.mortgageBalance : null,
  })), [properties, instances])

  // A property sold by this month sits in the Sold list, out of the list and
  // the portfolio figures. Nothing else reads the sale (lib/properties).
  const owned = enriched.filter((p) => !isSold(p, today))
  const sold = enriched.filter((p) => isSold(p, today))
  const rentals = owned.filter((p) => p.isRental)

  const portfolio = useMemo(() => {
    const cf = rentals.reduce((s, p) => s + p.stats.cashflow, 0)
    const rent = rentals.reduce((s, p) => s + p.stats.income, 0)
    const debt = rentals.reduce((s, p) => s + p.stats.mortgage, 0)
    const equity = owned.reduce((s, p) => s + (p.equity ?? 0), 0)
    const hasEquity = owned.some((p) => p.equity != null)
    // rent collected this month, live
    const thisMonth = forMonth(instances, today.y, today.m)
    const received = rentals.filter((p) =>
      thisMonth.some((i) => i.category === p.name && i.type === 'Income' && i.paid && i.amount > 0))
    const missing = rentals.filter((p) => !received.includes(p) &&
      thisMonth.some((i) => i.category === p.name && i.type === 'Income' && i.amount > 0))
    return { cf, rent, debt, equity, hasEquity, received, missing }
  }, [rentals, owned, instances])

  return (
    <div className="mx-auto max-w-xl px-4 pt-4 pb-nav">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-extrabold text-slate-100">🏘️ Properties</h1>
        <Btn onClick={() => setAdding(true)} className="!py-2 min-h-11">+ Add</Btn>
      </div>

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
          {/* One line however long the name: cut short with an ellipsis, inside the card. */}
          {portfolio.missing.map((p) => <Chip key={p.name} tone="red" className="max-w-full"><span className="min-w-0 truncate">⏳ {p.name}</span></Chip>)}
          {portfolio.hasEquity && <Chip tone="blue">💎 {fmt(portfolio.equity)} equity</Chip>}
        </div>
      </Card>

      <div className="mt-4 space-y-4">
        {owned.map((p) => <PropertyCard key={p.id || p.name} p={p} onEdit={() => setEditing(p)} />)}
      </div>

      {sold.length > 0 && (
        <div className="mt-6">
          <div className="mb-2 px-1 text-sm font-black uppercase tracking-wide text-slate-400">Sold</div>
          <div className="space-y-4">
            {sold.map((p) => <SoldCard key={p.id || p.name} p={p} onEdit={() => setEditing(p)} />)}
          </div>
        </div>
      )}

      {/* While an Undo bar shows, room to scroll the last card's buttons
          (a sold card's Make dormant) clear of it, as AddOneOff lifts above it. */}
      {undoAction && <div data-undo-room aria-hidden="true" className="h-20" />}

      <PropertySheet p={editing} onClose={() => setEditing(null)} />
      <AddPropertySheet open={adding} onClose={() => setAdding(false)} />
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

const EDIT_BTN = 'min-h-11 shrink-0 whitespace-nowrap rounded-xl bg-slate-800 px-3 py-2 text-xs font-bold text-slate-300 active:bg-slate-700'

function PropertyCard({ p, onEdit }) {
  const s = p.stats
  // Ratios only mean something for an income property; the family home has no rent to divide by.
  const expRatio = p.isRental && s.income > 0 ? Math.round(((-(s.expense - s.mortgage)) / s.income) * 100) : null
  const capRate = p.isRental && p.estValue > 0 ? ((s.noi / p.estValue) * 100).toFixed(1) : null
  const coc = p.isRental && p.cashInvested > 0 ? ((s.cashflow / p.cashInvested) * 100).toFixed(1) : null
  // Name only what is actually missing: cap rate needs the value, equity needs value and balance.
  const missing = [p.estValue == null && 'est. value', p.mortgageBalance == null && 'mortgage balance'].filter(Boolean)
  const unlocks = p.isRental && p.estValue == null ? 'equity & cap rate' : 'equity'
  // What the sheet's own figures come to, each only when its figures are there.
  const planned = plannedLine(p)
  const bought = sinceBought(p)
  const boughtTile = bought && sinceBoughtTile(bought)
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-lg font-black text-slate-100 [overflow-wrap:anywhere]">
            {p.name} {p.isRental ? '' : <span className="ml-1 text-xs font-bold text-slate-500">PRIMARY</span>}
          </div>
          <div className="text-xs text-slate-500">
            {[p.mortgageHolder, p.interestRate ? `${p.interestRate}%` : null, p.insuranceCarrier].filter(Boolean).join(' · ')}
          </div>
        </div>
        <button onClick={onEdit} className={EDIT_BTN}>✏️ Edit</button>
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
        {boughtTile && <KPI label={boughtTile.label} value={boughtTile.value}
          tone={bought.gain < 0 ? 'text-red-400' : 'text-sky-300'} />}
      </div>

      {(planned || (p.isRental && hasRentFigure(p))) && (
        <div className="mt-3 space-y-0.5 rounded-xl bg-slate-800/40 px-3 py-2 text-xs text-slate-300">
          {planned && <p>{planned}</p>}
          {p.isRental && <p className="text-slate-400">{cameInLine(s)}</p>}
        </div>
      )}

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

// A sold property: when it was sold, its last twelve months before the sale,
// and the bills still live under its name, each of which can be made dormant
// here (the same change as the LIVE switch in Bills & Income, with its Undo).
function SoldCard({ p, onEdit }) {
  const { instances, templates, setDormant } = useData()
  const at = soldAtOf(p)
  const s = useMemo(() => propertyStats(instances, p.name, soldStatsFrom(at)), [instances, p.name, at.year, at.month]) // eslint-disable-line react-hooks/exhaustive-deps
  const live = liveBillsOf(p, templates)
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-lg font-black text-slate-100">{p.name}</div>
          <div className="text-[11px] font-black uppercase tracking-wide text-amber-300/90">Sold {monthName(at)}</div>
        </div>
        <button onClick={onEdit} className={EDIT_BTN}>✏️ Edit</button>
      </div>
      <div className="mt-3 text-[10px] font-bold uppercase tracking-wide text-slate-500">The 12 months before the sale</div>
      <div className="mt-1 grid grid-cols-3 gap-2">
        <KPI label="Rent in" value={fmt(s.income)} tone="text-emerald-400" />
        <KPI label="Costs" value={fmt(Math.max(0, -s.expense))} tone="text-red-400" />
        <KPI label="Net" value={fmtSigned(s.cashflow)} tone={s.cashflow >= 0 ? 'text-emerald-400' : 'text-red-400'} />
      </div>
      {live.length > 0 ? (
        <div className="mt-3 border-t border-slate-800 pt-2">
          <p className="text-xs text-slate-400">
            {live.length === 1 ? 'One bill is' : `${live.length} bills are`} still live under it, so {live.length === 1 ? 'it keeps' : 'they keep'} coming due:
          </p>
          <ul className="mt-1 divide-y divide-slate-800">
            {live.map((t) => (
              <li key={t.key} className="flex items-center justify-between gap-3 py-1">
                <span className="min-w-0 truncate text-sm text-slate-200">{t.name}</span>
                <button onClick={() => setDormant(t, true)}
                  className="min-h-11 shrink-0 whitespace-nowrap rounded-lg bg-slate-700/50 px-3 text-xs font-black text-slate-300 active:bg-slate-700">
                  Make dormant
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="mt-3 text-xs text-slate-500">No live bills are filed under it.</p>
      )}
    </Card>
  )
}

const saleKey = (s) => `${s.year}-${s.month}`

function PropertySheet({ p, onClose }) {
  const { saveProperty, markPropertySold } = useData()
  const [form, setForm] = useState(null)
  const [seedForm, setSeedForm] = useState(null)   // the form as it opened, to tell a change
  const [lastId, setLastId] = useState(null)
  const [restored, setRestored] = useState(false)
  const done = useRef(false)
  const today = todayParts()
  const id = p?.id || p?.name
  if (p && id !== lastId) {
    setLastId(id)
    done.current = false
    const seeded = {
      isRental: !!p.isRental, mortgageHolder: p.mortgageHolder || '', interestRate: p.interestRate ?? '',
      insuranceCarrier: p.insuranceCarrier || '', managementFeePct: p.managementFeePct ?? '',
      maintenanceReserve: p.maintenanceReserve ?? '', rentAmount: p.rentAmount ?? '',
      purchasePrice: p.purchasePrice ?? '', estValue: p.estValue ?? '', mortgageBalance: p.mortgageBalance ?? '',
      cashInvested: p.cashInvested ?? '', notes: p.notes || '',
    }
    const { value: d, stale } = takeDraft(`prop:${id}`, seeded)
    setForm(d ?? seeded)
    setSeedForm(seeded)
    setRestored(d ? 'back' : stale ? 'stale' : false)
  }
  const finish = useKeepDraft(p ? `prop:${id}` : null, !!p && !!form, form, !!form && formChanged(seedForm, form, ['selling', 'sale']), seedForm)
  const close = () => { finish(); onClose() }
  if (!p && lastId) setLastId(null)
  if (!p || !form) return null
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  // Only what differs is written, and a figure the form cannot read is flagged
  // and refused: it is never stored as "not set" or as some other number.
  const { patch, unreadable, cents, over } = propertyChanges(p, form)
  // The fee and reserve are costs: a minus sign there is refused, like a figure
  // the form cannot read.
  const negative = negativeCosts(form)
  // A dollar fee entered before the percentage stays stored and is said under the
  // field; once a usable percentage is typed or stored, that it is no longer used
  // (a figure above 100 or one it cannot read has no value; a minus is refused).
  const feePctSet = propertyFigure('managementFeePct', form.managementFeePct).value != null
    && !negative.includes('managementFeePct')
  const refused = unreadable.length > 0 || cents.length > 0 || over.length > 0 || negative.length > 0
  // plain function (not a component) so inputs keep focus across re-renders.
  // A money figure takes a sum (the sum keys show for it, its answer to the cent
  // is shown under it); the fee percentage and the rate are plain figures.
  const numField = (k, label, note = null) => {
    const money = PROPERTY_MONEY.includes(k)
    return (
    <Field label={label}>
      <TextInput inputMode="decimal" {...(money ? { 'data-sum': '' } : {})} value={form[k]} onChange={(e) => set(k, e.target.value)} placeholder="—"
        aria-invalid={unreadable.includes(k) || cents.includes(k) || over.includes(k) || negative.includes(k) ? true : undefined} />
      {unreadable.includes(k) && (
        <p role="alert" className="mt-1 text-xs font-bold text-red-400">Not understood. Check the figure.</p>
      )}
      {cents.includes(k) && (
        <p role="alert" className="mt-1 text-xs font-bold text-red-400">Cents go to two places. Check the figure.</p>
      )}
      {over.includes(k) && (
        <p role="alert" className="mt-1 text-xs font-bold text-red-400">A percentage of the rent goes up to 100.</p>
      )}
      {negative.includes(k) && (
        <p role="alert" className="mt-1 text-xs font-bold text-red-400">A cost: type it without a minus sign.</p>
      )}
      {note && <p className="mt-1 text-xs text-slate-400">{note}</p>}
      {money && <SumAnswer text={form[k]} allowNegative={k !== 'maintenanceReserve'} />}
    </Field>
    )
  }
  const save = () => {
    if (refused) return
    // A property with no record of its own yet is created with its name.
    if (Object.keys(patch).length) saveProperty(id, p.id ? patch : { name: p.name, ...patch })
    close()
  }
  // Marking it sold (or not sold) saves the sheet's other changes with it, in
  // one write with one Undo. Once per opening of the sheet.
  const months = saleMonths(today)
  const sold = soldAtOf(p)
  const markSold = (at) => {
    if (refused || done.current) return
    done.current = true
    markPropertySold(p, at, patch)
    close()
  }
  return (
    <Sheet open={!!p} onClose={onClose} title={`Edit ${p.name}`} dirty={formChanged(seedForm, form, ['selling', 'sale'])}>
      <DraftBack show={restored} onStartOver={() => { setForm(seedForm); setRestored(false) }} />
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
        {numField('managementFeePct', 'Mgmt fee %', earlierFeeLine(p.managementFee, feePctSet))}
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
      <SheetFooter more>
        <div className="flex gap-3">
          <Btn tone="dark" className="flex-1" onClick={close}>Cancel</Btn>
          <Btn className="flex-1" onClick={save}>Save</Btn>
        </div>
      </SheetFooter>

      <div className="mt-6 border-t border-slate-800 pt-4">
        {sold ? (
          <>
            <p className="text-sm text-slate-300">Sold {monthName(sold)}. It sits in the Sold list, out of the portfolio figures.</p>
            <Btn tone="dark" className="mt-3 w-full text-sm" onClick={() => markSold(null)}>Not sold after all</Btn>
          </>
        ) : !form.selling ? (
          <button onClick={() => set('selling', true)} className="min-h-11 w-full text-center text-sm font-bold text-sky-400">
            Sold this property?
          </button>
        ) : (
          <div className="rounded-xl border border-slate-700 bg-slate-800/40 p-4">
            <div className="mb-3 text-xs font-black uppercase tracking-widest text-slate-400">Sold this property?</div>
            <Field label="Sold in">
              <select value={form.sale || saleKey(months[0])} onChange={(e) => set('sale', e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
                {months.map((x) => <option key={saleKey(x)} value={saleKey(x)}>{monthName(x)}</option>)}
              </select>
            </Field>
            <p className="text-xs text-slate-300">
              <b>Changes:</b> from that month, {p.name} leaves the property list and the portfolio figures and moves to a Sold list,
              with its last twelve months.
            </p>
            <p className="mt-2 text-xs text-slate-400">
              <b>Stays as it is:</b> its past months, its rent in Trends and on Missions, and its bills. Bills still live under it
              keep coming due until you make them dormant; its Sold card lists them.
            </p>
            <div className="mt-4 flex gap-3">
              <Btn tone="dark" className="flex-1" onClick={() => set('selling', false)}>Not now</Btn>
              <Btn className="flex-1" onClick={() => markSold(months.find((x) => saleKey(x) === (form.sale || saleKey(months[0]))))}>Mark sold</Btn>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  )
}

// "+ Add": a name and the rental toggle, and for a rental an optional rent and
// due day. One write makes the property and, with a rent, its rent bill and this
// month's row (DataContext addProperty); one Undo removes it all.
const BLANK_PROPERTY = { name: '', isRental: true, rent: '', dueDay: '' }
function AddPropertySheet({ open, onClose }) {
  const { addProperty, templates } = useData()
  const [form, setForm] = useState(BLANK_PROPERTY)
  const [problems, setProblems] = useState({})
  const added = useRef(false)
  const [wasOpen, setWasOpen] = useState(false)
  const [restored, setRestored] = useState(false)
  if (open && !wasOpen) {
    setWasOpen(true)
    const { value: d, stale } = takeDraft('prop:new', null)
    setForm(d ?? BLANK_PROPERTY)
    setRestored(d ? 'back' : stale ? 'stale' : false)
    setProblems({})
    added.current = false
  }
  const finish = useKeepDraft('prop:new', !!open, form, formChanged(BLANK_PROPERTY, form))
  const close = () => { finish(); onClose() }
  if (!open && wasOpen) setWasOpen(false)
  if (!open) return null
  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setProblems((p) => ({ ...p, [k]: undefined, connection: undefined })) }
  // Bills already filed under the name typed will count under the property:
  // said before adding (nothing is stored for it).
  const filed = billsFiledUnder(form.name, templates)
  const create = () => {
    if (added.current) return
    const bad = addProperty(form)
    if (bad) { setProblems(bad); return }
    added.current = true
    close()
  }
  const say = (k) => problems[k] && (
    <p role="alert" className="mt-1 text-xs font-bold text-red-400">{NEW_PROPERTY_PROBLEM[k][problems[k]]}</p>
  )
  return (
    <Sheet open={open} onClose={onClose} title="New property" dirty={formChanged(BLANK_PROPERTY, form)}>
      <DraftBack show={restored} onStartOver={() => { setForm(BLANK_PROPERTY); setRestored(false) }} />
      <Field label="Name">
        <TextInput value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Maple Duplex"
          aria-invalid={problems.name ? true : undefined} />
        {say('name')}
        {!problems.name && filed && <p className="mt-1 text-pretty text-xs text-amber-300 [overflow-wrap:anywhere]">{filed}</p>}
      </Field>
      <div className="mb-4 rounded-xl bg-slate-800/60 px-4 py-2">
        <Toggle checked={form.isRental} onChange={(v) => set('isRental', v)} label="Rental property" />
      </div>
      {form.isRental && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Rent /mo (optional)">
              <TextInput inputMode="decimal" data-sum="" value={form.rent} onChange={(e) => set('rent', e.target.value)} placeholder="—"
                aria-invalid={problems.rent ? true : undefined} />
              <SumAnswer text={form.rent} />
              {say('rent')}
            </Field>
            {form.rent.trim() !== '' && (
              <Field label="Due day (1-31)">
                <TextInput inputMode="numeric" value={form.dueDay} onChange={(e) => set('dueDay', e.target.value)} placeholder="—"
                  aria-invalid={problems.dueDay ? true : undefined} />
                {say('dueDay')}
              </Field>
            )}
          </div>
          <p className="-mt-1 mb-4 text-pretty text-xs text-slate-500">
            With a rent, its rent bill is made too, filed under the property, with this month's row.
          </p>
        </>
      )}
      {/* Space under it, as under every field, so it does not sit against the buttons. */}
      {problems.connection && <div className="mb-4">{say('connection')}</div>}
      <SheetFooter>
        <div className="flex gap-3">
          <Btn tone="dark" className="flex-1" onClick={close}>Cancel</Btn>
          <Btn className="flex-1" onClick={create}>Add</Btn>
        </div>
      </SheetFooter>
    </Sheet>
  )
}

export { PropertyCard, SoldCard, PropertySheet, AddPropertySheet }   // for their tests
