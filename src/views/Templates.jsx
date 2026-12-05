import { useMemo, useState } from 'react'
import { useData } from '../lib/DataContext'
import { ordinalDay, MONTHS, MONTHS_FULL } from '../lib/dates'
import { useToday } from '../lib/useToday'
import { fmt, parseAmount, amountProblem, amountText } from '../lib/money'
import { CATEGORY_ORDER, CATEGORY_EMOJI } from '../lib/status'
import { FREQUENCIES, freqLabel, isIntervalFreq, nextDueAfter, toISO, twiceMonthlyProblem } from '../lib/frequency'
import { accountKindOf, currentValueUse, overrideMonthly } from '../lib/projections'
import { signedAsTyped } from '../lib/writeGuards'
import { Card, Sheet, Field, TextInput, Toggle, Btn, AmountEditor } from '../components/ui'
import { directionOf, storedTransfer, isMarkedContribution } from '../lib/savings'
import { SavingsDirection } from '../components/SavingsDirection'

// What the sheet says under the current value when the forecast does not use it.
const VALUE_UNUSED = {
  oneoff: 'Not used while One-off is on: a one-off is kept out of the forecast.',
  amount: 'Not used: your savings contribution is counted from its usual amount.',
  unmarked: 'Not used: only the transfer marked as your savings contribution counts toward Committed.',
}
// A marked contribution with no usual amount takes this figure as the contribution
// itself (projections' committedFrom), as a size: it always counts as going in.
const VALUE_AS_CONTRIBUTION = 'With no usual amount, this is used as your savings contribution. It always counts as money going to savings.'
const VALUE_OVERRIDES = 'Overrides what Projections infers from history. Use it when you already know the figure — a unit just re-let, a raise that history hasn\'t caught up with.'

// Manage the recurring bills themselves. Edits propagate to unpaid current and
// future months only; history is never rewritten.
export function Templates({ editKey, onClearEditKey }) {
  const { templates } = useData()
  const [editing, setEditing] = useState(null)
  const [adding, setAdding] = useState(false)
  const [showDormant, setShowDormant] = useState(false)

  const external = useMemo(
    () => (editKey ? templates.find((t) => t.key === editKey) : null), [editKey, templates])
  const active = templates.filter((t) => t.active)
  const dormant = templates.filter((t) => !t.active)

  const groups = useMemo(() => {
    const map = new Map()
    for (const t of active) {
      const c = t.category || 'Bill'
      if (!map.has(c)) map.set(c, [])
      map.get(c).push(t)
    }
    const known = CATEGORY_ORDER.filter((c) => map.has(c))
    const rest = [...map.keys()].filter((c) => !CATEGORY_ORDER.includes(c)).sort()
    return [...known, ...rest].map((c) => [c, map.get(c).sort((a, b) => (a.dueDay ?? 99) - (b.dueDay ?? 99))])
  }, [active])

  return (
    <div className="mx-auto max-w-xl px-4 pt-4 pb-nav">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-extrabold text-slate-100">🧾 Bills & Income</h1>
        <Btn onClick={() => setAdding(true)} className="!py-2">+ New</Btn>
      </div>
      <p className="mt-1 text-sm text-slate-500">
        The recurring list. Change something here and every unpaid future month follows.
      </p>

      {groups.map(([cat, list]) => (
        <div key={cat} className="mt-5">
          <div className="mb-2 px-1 text-sm font-black uppercase tracking-wide text-slate-300">
            {CATEGORY_EMOJI[cat] || '📁'} {cat}
          </div>
          <Card className="divide-y divide-slate-800">
            {list.map((t) => <Row key={t.key} t={t} onOpen={setEditing} />)}
          </Card>
        </div>
      ))}

      {dormant.length > 0 && (
        <div className="mt-6">
          <button onClick={() => setShowDormant(!showDormant)}
            className="px-1 text-xs font-black uppercase tracking-widest text-slate-500">
            😴 Dormant ({dormant.length}) {showDormant ? '▾' : '▸'}
          </button>
          {showDormant && (
            <Card className="mt-2 divide-y divide-slate-800">
              {dormant.map((t) => <Row key={t.key} t={t} onOpen={setEditing} />)}
            </Card>
          )}
        </div>
      )}

      <TemplateSheet t={external || editing} onClose={() => { setEditing(null); onClearEditKey?.() }} />
      <TemplateSheet isNew open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}

function Row({ t, onOpen }) {
  const { setDormant } = useData()
  const freq = t.frequency || 'monthly'
  return (
    <div className={`flex items-center ${t.active ? '' : 'opacity-60'}`}>
      <button onClick={() => onOpen(t)} className="flex min-w-0 flex-1 items-center justify-between gap-2 px-4 py-3 text-left active:bg-slate-800/50">
        <div className="min-w-0">
          <div className="truncate font-semibold text-slate-100">{t.name}</div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            {t.dueLabel && <span>{t.dueLabel}</span>}
            {freq !== 'monthly' && <span className="font-bold text-sky-500">{freqLabel(freq).toUpperCase()}</span>}
            {t.autopay && <span className="font-bold text-sky-500">AUTO</span>}
            {t.episodic && <span className="font-bold text-amber-500">ONE-OFF</span>}
            {isMarkedContribution(t) && <span className="font-bold text-emerald-500">SAVINGS</span>}
            {t.currentOverride != null && !VALUE_UNUSED[currentValueUse(t)] && <span className="font-bold text-emerald-500">SET</span>}
          </div>
        </div>
        <div className={`shrink-0 font-mono font-bold ${t.type === 'Income' ? 'text-emerald-400' : 'text-slate-200'}`}>
          {t.amount ? fmt(t.amount) : '—'}
        </div>
      </button>
      {/* dormant/live toggle right on the row, as requested */}
      <button
        onClick={() => setDormant(t, t.active)}
        title={t.active ? 'Make dormant' : 'Make live'}
        className={`mr-3 min-h-11 shrink-0 rounded-lg px-2.5 py-2 text-[10px] font-black ${
          t.active ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-700/50 text-slate-400'}`}
      >
        {t.active ? 'LIVE' : 'DORMANT'}
      </button>
    </div>
  )
}

export function TemplateSheet({ t, isNew = false, open, onClose }) {
  const { saveTemplate, addTemplate, templates } = useData()
  const today = useToday()
  const isOpen = isNew ? open : !!t
  const [form, setForm] = useState(null)
  const [lastKey, setLastKey] = useState(null)

  const isBalance = t?.type === 'Balance'

  const categories = useMemo(() => {
    const set = new Set([...CATEGORY_ORDER, ...templates.map((x) => x.category)])
    // Only hide Balance from things that aren't one -- opening an account row
    // used to show a blank category because its own value wasn't in the list.
    if (!isBalance) set.delete('Balance')
    return [...set].filter(Boolean)
  }, [templates, isBalance])

  // Must be computed before the early return below -- a hook that only runs when
  // the sheet is open changes the hook count between renders, and React aborts
  // the whole tree the moment a bill is tapped.
  const preview = useMemo(() => {
    if (isNew || !t || !form) return null
    const probe = { ...t, ...form, dueDay: parseInt(form.dueDay, 10) || null }
    const out = []
    let cur = { year: today.y, month: today.m }
    for (let k = 0; k < 4; k++) {
      const n = nextDueAfter(probe, cur.year, cur.month)
      if (!n) break
      out.push(n)
      const idx = n.year * 12 + n.month // step past it
      cur = { year: Math.floor(idx / 12), month: (idx % 12) + 1 }
    }
    return out
  }, [form, t, isNew, today])

  const key = isNew ? 'new' : t?.key
  if (isOpen && key !== lastKey) {
    setLastKey(key)
    setForm(isNew
      ? { name: '', category: 'Bill', type: 'Expense', dueDay: '', dueDay2: '', amount: '',
          autopay: false, active: true, frequency: 'monthly', anchorDate: '', nextDue: null,
          episodic: false, currentOverride: '', accountKind: 'checking', direction: 'to', savingsContribution: false }
      : { name: t.name, category: t.category, type: t.type, dueDay: t.dueDay ?? '', dueDay2: t.dueDay2 ?? '',
          // A transfer shows its size and its direction in words (see lib/savings).
          amount: !t.amount ? '' : t.type === 'Transfer' ? amountText(Math.abs(t.amount))
            : amountText(t.amount, { signed: signedAsTyped(t.type) }),
          direction: directionOf(t.amount) || 'to', autopay: !!t.autopay, active: !!t.active,
          frequency: t.frequency || 'monthly', anchorDate: t.anchorDate || '', nextDue: t.nextDue || null,
          episodic: !!t.episodic, currentOverride: t.currentOverride ?? '',
          accountKind: accountKindOf(t), savingsContribution: t.savingsContribution === true })
  }
  if (!isOpen && lastKey) setLastKey(null)
  if (!isOpen || !form) return null

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  const freq = form.frequency
  const needsAnchor = freq === 'biweekly'
  const needsNextDue = isIntervalFreq(freq) || freq === 'manual'
  const needsTwoDays = freq === 'semimonthly'
  const hidesDueDay = freq === 'oneoff'
  // A twice-a-month bill needs two different days; saving it any other way used
  // to put two rows on one date.
  const twoDayProblem = needsTwoDays ? twiceMonthlyProblem(parseInt(form.dueDay, 10), parseInt(form.dueDay2, 10)) : null

  // The form shows a size. A balance can go either way and takes a minus; a
  // transfer's way is chosen in words instead.
  const isTransfer = form.type === 'Transfer'
  const allowNegative = signedAsTyped(form.type) && !isTransfer

  const save = async () => {
    if (twoDayProblem) return
    // Text an amount field could not read is never saved as 0 or as a shorter
    // number. The field says what is wrong; the sheet stays open.
    if (amountProblem(form.amount, { allowNegative }) || amountProblem(form.currentOverride, { allowNegative: true })) return
    const typedAmt = parseAmount(String(form.amount))
    // An emptied field on a bill that has a usual amount is far more often a
    // slip than a decision, and it would reach every month that follows the
    // bill. It is not saved as 0; a real 0 is typed.
    if (typedAmt == null && !isNew && t.amount) { set('blankAmount', true); return }
    const amt = isTransfer ? storedTransfer(form.direction, typedAmt ?? 0) : typedAmt ?? 0
    const d = parseInt(form.dueDay, 10)
    const d2 = parseInt(form.dueDay2, 10)
    const valid = (x) => !Number.isNaN(x) && x >= 1 && x <= 31
    const fields = {
      name: form.name.trim() || (t?.name ?? 'Unnamed'),
      category: form.category,
      type: form.type,
      amount: amt,
      dueDay: valid(d) ? d : null,
      dueLabel: valid(d) ? ordinalDay(d) : '',
      dueDay2: needsTwoDays && valid(d2) ? d2 : null,
      autopay: form.autopay,
      active: form.active,
      frequency: freq,
      anchorDate: needsAnchor ? (form.anchorDate || null) : null,
      nextDue: needsNextDue ? (form.nextDue || { year: today.y, month: today.m }) : null,
      // Projections inputs. currentOverride is the amount of one payment (so a
      // monthly figure only on a monthly bill) and is stored as null when blank
      // so "not set" and "set to zero" stay different things.
      episodic: !!form.episodic,
      currentOverride: parseAmount(String(form.currentOverride)) ?? null,
    }
    if (isBalance) fields.accountKind = form.accountKind
    // The mark is written only when it changes, so a save that leaves it alone
    // writes nothing new; a bill that stops being a transfer loses it.
    const mark = isTransfer && !!form.savingsContribution
    if (mark !== (t?.savingsContribution === true)) fields.savingsContribution = mark
    if (isNew) await addTemplate(fields)
    else await saveTemplate(t, fields)
    onClose()
  }

  // Judged on the sheet as it stands now, so the wording follows a change of
  // schedule, type, usual amount or the One-off toggle before saving.
  const valueUse = currentValueUse({ ...form, amount: parseAmount(String(form.amount)) })

  return (
    <Sheet open={isOpen} onClose={onClose} title={isNew ? 'New recurring item' : `Edit: ${t.name}`}>
      {!isNew && (
        <div className="mb-4 flex gap-1 rounded-xl bg-slate-800 p-1">
          {[[true, '✅ Live'], [false, '😴 Dormant']].map(([v, label]) => (
            <button key={String(v)} onClick={() => set('active', v)}
              className={`flex-1 rounded-lg py-2.5 text-sm font-bold transition ${
                form.active === v ? (v ? 'bg-emerald-500 text-slate-950' : 'bg-slate-600 text-slate-100') : 'text-slate-400'}`}>
              {label}
            </button>
          ))}
        </div>
      )}

      <Field label="Name">
        <TextInput value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. CAR INSURANCE" />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Type">
          <select value={form.type} onChange={(e) => set('type', e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
            {/* An account row stays an account row -- converting one into a bill
                would orphan every balance ever recorded against it. */}
            {(isBalance ? ['Balance'] : ['Expense', 'Income', 'Transfer']).map((x) => <option key={x}>{x}</option>)}
          </select>
        </Field>
        <Field label="Category">
          <select value={form.category} onChange={(e) => set('category', e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
            {categories.map((c) => <option key={c}>{c}</option>)}
          </select>
        </Field>
      </div>

      <Field label="How often">
        <select value={freq} onChange={(e) => set('frequency', e.target.value)}
          className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
          {FREQUENCIES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
        <p className="mt-1 text-xs text-slate-500">{(FREQUENCIES.find((f) => f.id === freq) || {}).hint}</p>
      </Field>

      {needsAnchor && (
        <Field label="A recent pay/charge date">
          <TextInput type="date" value={form.anchorDate}
            onChange={(e) => set('anchorDate', e.target.value)} />
          <p className="mt-1 text-xs text-slate-500">
            Every 14 days from this date. Months with a third one are handled automatically.
          </p>
        </Field>
      )}

      {needsNextDue && (
        <Field label="Next one due">
          <div className="flex gap-2">
            <select
              value={(form.nextDue?.month) || today.m}
              onChange={(e) => set('nextDue', { year: form.nextDue?.year || today.y, month: Number(e.target.value) })}
              className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
              {MONTHS_FULL.map((mo, i) => <option key={mo} value={i + 1}>{mo}</option>)}
            </select>
            <select
              value={(form.nextDue?.year) || today.y}
              onChange={(e) => set('nextDue', { year: Number(e.target.value), month: form.nextDue?.month || today.m })}
              className="w-28 rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
              {[today.y, today.y + 1, today.y + 2].map((yy) => <option key={yy} value={yy}>{yy}</option>)}
            </select>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {freq === 'manual'
              ? 'Shows only in this month. Point it at the next one after you pay.'
              : 'Moves forward on its own each time you mark it paid.'}
          </p>
        </Field>
      )}

      {isTransfer && <SavingsDirection value={form.direction} onChange={(v) => set('direction', v)} />}
      <div className="grid grid-cols-2 gap-3">
        <Field label={form.type === 'Income' ? 'Usual amount' : 'Usual amount'}>
          <AmountEditor value={form.amount} allowNegative={allowNegative}
            onCommit={(v) => setForm((f) => ({ ...f, amount: v, blankAmount: false }))} />
          {form.blankAmount && (
            <p role="alert" className="mt-1 text-xs font-bold text-red-400">
              Blank would clear the usual amount. Type 0 if it has none.
            </p>
          )}
        </Field>
        {!hidesDueDay && (
          <Field label={needsTwoDays ? 'First day' : 'Due day (1-31)'}>
            <TextInput inputMode="numeric" value={form.dueDay} onChange={(e) => set('dueDay', e.target.value)} placeholder="—" />
          </Field>
        )}
      </div>
      {needsTwoDays && (
        <Field label="Second day (1-31)">
          <TextInput inputMode="numeric" value={form.dueDay2} onChange={(e) => set('dueDay2', e.target.value)} placeholder="e.g. 15" />
          {twoDayProblem && <p role="alert" className="mt-1 text-xs font-bold text-amber-300">{twoDayProblem}</p>}
        </Field>
      )}

      <div className="mb-4 rounded-xl bg-slate-800/60 px-4 py-2">
        <Toggle checked={form.autopay} onChange={(v) => set('autopay', v)} label="Autopay" />
      </div>

      {isTransfer && (
        <>
          <div className="mb-4 rounded-xl bg-slate-800/60 px-4 py-2">
            <Toggle checked={!!form.savingsContribution} onChange={(v) => set('savingsContribution', v)}
              label="My savings contribution" />
          </div>
          <p className="-mt-2 mb-4 text-pretty text-xs text-slate-500">
            Turn this on for the transfer that is your regular saving. It is then due and ticked off
            like a bill, and its usual amount is what Projections counts as committed.
          </p>
        </>
      )}

      {isBalance && (
        <Field label="Account kind" as="div">
          <div className="flex gap-1 rounded-xl bg-slate-800 p-1">
            {[['checking', '💳 Checking'], ['savings', '🏦 Savings']].map(([v, label]) => (
              <button key={v} type="button" onClick={() => set('accountKind', v)}
                className={`flex-1 rounded-lg py-2.5 text-sm font-bold transition ${
                  form.accountKind === v ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'}`}>
                {label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Projections tracks missions against the savings accounts only.
          </p>
        </Field>
      )}

      {!isBalance && (
        <>
          <Field label={valueUse === 'payment' ? 'Current amount per payment (optional)' : 'Current monthly value (optional)'}>
            {/* Read as a size (projections takes Math.abs), so a stored minus is let be. */}
            <AmountEditor value={form.currentOverride} onCommit={(v) => set('currentOverride', v)} allowNegative />
            <p className="mt-1 text-pretty text-xs text-slate-500">
              {VALUE_UNUSED[valueUse] || (isTransfer && form.savingsContribution ? VALUE_AS_CONTRIBUTION : VALUE_OVERRIDES)}
            </p>
            {valueUse === 'payment' && (
              <p className="mt-1 text-xs text-slate-500">
                Enter one payment, not a monthly figure. Projections works out the monthly figure from the schedule
                {parseAmount(String(form.currentOverride))
                  ? `: ${fmt(overrideMonthly({ ...form, currentOverride: parseAmount(String(form.currentOverride)) }))} a month.`
                  : '.'}
              </p>
            )}
          </Field>

          <div className="mb-4 rounded-xl bg-slate-800/60 px-4 py-2">
            <Toggle checked={form.episodic} onChange={(v) => set('episodic', v)}
              label="One-off — keep out of forecasts" />
          </div>
          <p className="-mt-2 mb-4 text-xs text-slate-500">
            For tax returns, bonuses and large purchases. Still counted in your actual history and
            in the spending plug; just never treated as a monthly figure.
          </p>
        </>
      )}

      {preview && preview.length > 0 && freq !== 'monthly' && (
        <div className="mb-4 rounded-xl bg-slate-800/40 px-4 py-3">
          <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Next occurrences</div>
          <div className="mt-1 text-sm font-bold text-sky-300">
            {preview.map((p) => `${MONTHS[p.month - 1]} ${String(p.year).slice(2)}`).join(' · ')}
          </div>
        </div>
      )}

      {!form.active && !isNew && (
        <p className="mb-4 text-xs text-amber-300">
          Dormant removes it from future months. All history is kept and one tap brings it back.
        </p>
      )}

      <div className="flex gap-3">
        <Btn tone="dark" className="flex-1" onClick={onClose}>Cancel</Btn>
        <Btn className="flex-1" disabled={!!twoDayProblem} onClick={save}>{isNew ? 'Create' : 'Save'}</Btn>
      </div>
    </Sheet>
  )
}
