import { takeDraft, useKeepDraft } from '../lib/drafts'
import { DraftBack } from '../components/DraftBack'
import { PastMonthsSheet } from '../components/PastMonthsSheet'
import { pastMonthsOffer, pastNotOfferedText } from '../lib/pastMonths'
import { useMemo, useState } from 'react'
import { useData } from '../lib/DataContext'
import { ordinalDay, MONTHS, MONTHS_FULL, addMonths } from '../lib/dates'
import { useToday } from '../lib/useToday'
import { fmt, parseAmount, amountProblem, amountText, storedText } from '../lib/money'
import { CATEGORY_ORDER, CATEGORY_EMOJI, newCategory } from '../lib/status'
import { FREQUENCIES, freqLabel, isIntervalFreq, nextDueAfter, toISO, twiceMonthlyProblem } from '../lib/frequency'
import { accountKindOf, currentValueUse, overrideMonthly } from '../lib/projections'
import { signedAsTyped, billKeyOf } from '../lib/writeGuards'
import {
  paidWithOf, paidWithValue, cardChoices, canGoOnCard, isCard, sinceChoices, lapseText, LAPSE_TAG,
  lastCardMonths, dormantText, dormantCardText, marksOf, onCardIn, sinceReadable, cardPaidIn,
} from '../lib/paidWith'
import { Card, Sheet, SheetFooter, Field, TextInput, Toggle, Btn, AmountEditor, inputCls } from '../components/ui'
import { filterWords, billMatches, filterSummary } from '../lib/billFilter'
import { directionOf, storedTransfer, isMarkedContribution } from '../lib/savings'
import { newAccountFields } from '../lib/balances'
import { formChanged } from '../lib/formChanged'
import { SavingsDirection } from '../components/SavingsDirection'
import { canBeDebt, isDebtPayment } from '../lib/debt'

// The Category list's last choice: it asks for a name, and the bill is filed
// under it. Never stored: save() puts the typed name in its place.
const NEW_CATEGORY = '+ New category…'
const CATEGORY_PROBLEM = {
  blank: () => 'Type a name for the new category.',
  balance: () => 'Balance is kept for bank and savings accounts.',
  listed: (c) => `“${c.existing}” is already in the list. Pick it there.`,
}

// The New sheet's Type for a bank or savings account (stored as type Balance).
const ACCOUNT = 'Account'

// What the sheet says under the current value when the forecast does not use it.
const VALUE_UNUSED = {
  oneoff: 'Not used while One-off is on: a one-off is kept out of the forecast.',
  amount: 'Not used: your savings contribution is counted from its usual amount.',
  unmarked: 'Not used: only the transfer marked as your savings contribution counts toward “Set to save” on the Missions tab.',
}
// A marked contribution with no usual amount takes this figure as the contribution
// itself (projections' committedFrom), as a size: it always counts as going in.
const VALUE_AS_CONTRIBUTION = 'With no usual amount, this is used as your savings contribution. It always counts as money going to savings.'
const VALUE_OVERRIDES = 'Overrides what the Missions tab infers from history. Use it when you already know the figure — a unit just re-let, a raise that history hasn\'t caught up with.'

// Manage the recurring bills themselves. Edits propagate to unpaid current and
// future months only; history is never rewritten.
export function Templates({ editKey, onClearEditKey }) {
  const { templates, instances } = useData()
  const today = useToday()
  const [editing, setEditing] = useState(null)
  const [adding, setAdding] = useState(false)
  const [showDormant, setShowDormant] = useState(false)
  // The bill whose Past months sheet is open (by key, so it reads the bill as saved).
  const [pastKey, setPastKey] = useState(null)

  const external = useMemo(
    () => (editKey ? templates.find((t) => t.key === editKey) : null), [editKey, templates])
  // Each mark read as the money reads it (lib/paidWith.js marksOf), so the tag
  // says what this month counts.
  const marks = useMemo(() => marksOf(templates, instances), [templates, instances])
  // The filter box: what is typed stays on this screen only, never stored.
  const [query, setQuery] = useState('')
  const words = filterWords(query)
  const shown = words.length ? templates.filter((t) => billMatches(t, words)) : templates
  const active = shown.filter((t) => t.active)
  const dormant = shown.filter((t) => !t.active)
  const summary = filterSummary(query, shown.length, templates.length)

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
        <Btn onClick={() => setAdding(true)} className="!py-2 min-h-11">+ New</Btn>
      </div>
      <FilterBox query={query} onChange={setQuery} />
      {summary && <p role="status" className="mt-1.5 px-1 text-xs font-bold text-slate-400 [overflow-wrap:anywhere]">{summary}</p>}
      <p className="mt-1 text-sm text-slate-500">
        The recurring list. Change something here and every unpaid future month follows.
      </p>

      {groups.map(([cat, list]) => (
        <div key={cat} className="mt-5">
          <div className="mb-2 px-1 text-sm font-black uppercase tracking-wide text-slate-300 [overflow-wrap:anywhere]">
            {CATEGORY_EMOJI[cat] || '📁'} {cat}
          </div>
          <Card className="divide-y divide-slate-800">
            {list.map((t) => <Row key={t.key} t={t} pw={marks.get(t.key)} today={today} onOpen={setEditing} />)}
          </Card>
        </div>
      ))}

      {dormant.length > 0 && (
        <div className="mt-6">
          {/* While filtering, the dormant bills that match are shown, not folded away. */}
          {words.length ? (
            <div className="px-1 text-xs font-black uppercase tracking-widest text-slate-500">😴 Dormant ({dormant.length})</div>
          ) : (
            <button onClick={() => setShowDormant(!showDormant)}
              className="px-1 text-xs font-black uppercase tracking-widest text-slate-500">
              😴 Dormant ({dormant.length}) {showDormant ? '▾' : '▸'}
            </button>
          )}
          {(showDormant || words.length > 0) && (
            <Card className="mt-2 divide-y divide-slate-800">
              {dormant.map((t) => <Row key={t.key} t={t} pw={marks.get(t.key)} today={today} onOpen={setEditing} />)}
            </Card>
          )}
        </div>
      )}

      <TemplateSheet t={external || editing} onClose={() => { setEditing(null); onClearEditKey?.() }}
        onPastMonths={(t) => { setEditing(null); onClearEditKey?.(); setPastKey(t.key) }} />
      <PastMonthsSheet t={pastKey ? templates.find((t) => t.key === pastKey) || null : null} onClose={() => setPastKey(null)} />
      <TemplateSheet isNew open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}

// The filter box under the title. A plain text field styled like every other
// input (so no second clear mark from the browser, and the same focus ring),
// with the app's own clear button, 44 px square, while anything is typed.
function FilterBox({ query, onChange }) {
  return (
    <div className="relative mt-3">
      <input type="text" inputMode="search" enterKeyHint="search" value={query}
        onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
        placeholder="Filter by name or category" aria-label="Filter bills by name or category"
        autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
        className={`${inputCls} ${query ? 'pr-12' : ''}`} />
      {query && (
        <button type="button" onClick={() => onChange('')} aria-label="Clear the filter"
          className="absolute right-0 top-0 flex h-full min-h-11 w-12 items-center justify-center text-lg text-slate-400 active:text-slate-200">
          ✕
        </button>
      )}
    </div>
  )
}

// The tag a mark puts on the bills list, by what it means this month: on the
// card now; on it from a later month; a dormant card's months are over (bank
// now); or a mark that does not hold.
export function markTag(pw, today) {
  if (!pw || pw.state === 'bank') return null
  if (pw.state === 'lapsed') return { tone: 'amber', text: LAPSE_TAG[pw.why] }
  if (onCardIn(pw, today.y, today.m)) return { tone: 'violet', text: `💳 ${pw.card.name}` }
  if (pw.until) return { tone: 'amber', text: LAPSE_TAG.dormant }
  // The month is kept whole on a narrow phone; the card's name gives way (`name`, `when`).
  const when = `from ${MONTHS[pw.since.month - 1]} ${pw.since.year}`
  return { tone: 'slate', text: `💳 ${pw.card.name} ${when}`, name: `💳 ${pw.card.name}`, when }
}
const TAG_TONE = { violet: 'text-violet-400', amber: 'text-amber-400', slate: 'text-slate-400' }

function Row({ t, pw, today, onOpen }) {
  const tag = markTag(pw, today)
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
            {isDebtPayment(t) && <span className="font-bold text-orange-400">DEBT</span>}
            {t.episodic && <span className="font-bold text-amber-500">ONE-OFF</span>}
            {isMarkedContribution(t) && <span className="font-bold text-emerald-500">SAVINGS</span>}
            {t.currentOverride != null && !VALUE_UNUSED[currentValueUse(t)] && <span className="font-bold text-emerald-500">SET</span>}
            {tag && !tag.when && <span className={`min-w-0 truncate font-bold ${TAG_TONE[tag.tone]}`}>{tag.text}</span>}
            {tag?.when && (
              <span title={tag.text} className={`flex min-w-0 font-bold ${TAG_TONE[tag.tone]}`}>
                <span className="min-w-0 truncate">{tag.name}</span>
                <span className="shrink-0 whitespace-nowrap">&nbsp;{tag.when}</span>
              </span>
            )}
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

export function TemplateSheet({ t, isNew = false, open, onClose, onPastMonths }) {
  const { saveTemplate, addTemplate, templates, instances } = useData()
  const today = useToday()
  const isOpen = isNew ? open : !!t
  const [form, setForm] = useState(null)
  const [seedForm, setSeedForm] = useState(null)   // the form as it opened, to tell a change
  const [lastKey, setLastKey] = useState(null)
  const [restored, setRestored] = useState(false)
  // A figure being typed and not yet left: kept aside with the rest (lib/drafts).
  const [typedNow, setTypedNow] = useState({})
  const typeInto = (k) => (v) => setTypedNow((cur) => ({ ...cur, [k]: v }))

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
    const seeded = isNew
      ? { name: '', category: 'Bill', type: 'Expense', dueDay: '', dueDay2: '', amount: '',
          autopay: false, active: true, frequency: 'monthly', anchorDate: '', nextDue: null,
          episodic: false, currentOverride: '', accountKind: 'checking', direction: 'to', savingsContribution: false, paidWithCard: '', paidWithSince: null, debtPayment: false }
      : { name: t.name, category: t.category, type: t.type, dueDay: t.dueDay ?? '', dueDay2: t.dueDay2 ?? '',
          // A transfer shows its size and its direction in words (see lib/savings).
          amount: !t.amount ? '' : t.type === 'Transfer' ? amountText(Math.abs(t.amount))
            : amountText(t.amount, { signed: signedAsTyped(t.type) }),
          direction: directionOf(t.amount) || 'to', autopay: !!t.autopay, active: !!t.active,
          frequency: t.frequency || 'monthly', anchorDate: t.anchorDate || '', nextDue: t.nextDue || null,
          episodic: !!t.episodic, currentOverride: storedText(t.currentOverride, { signed: true }),
          accountKind: accountKindOf(t), savingsContribution: t.savingsContribution === true,
          paidWithCard: t.paidWith?.card || '', paidWithSince: t.paidWith?.since || null, debtPayment: t.debtPayment === true }
    const { value: d, stale } = takeDraft(`tpl:${key}`, isNew ? null : seeded)
    setForm(d ?? seeded)
    setSeedForm(seeded)
    setTypedNow({})
    setRestored(d ? 'back' : stale ? 'stale' : false)
  }
  const draft = form && { ...form, ...typedNow }
  const finish = useKeepDraft(isOpen ? `tpl:${key}` : null, isOpen && !!form, draft,
    !!form && formChanged(seedForm, draft, ['blankName', 'keylessName', 'categoryProblem', 'blankAmount']), isNew ? null : seedForm)
  const close = () => { finish(); onClose() }
  const startOver = () => { setForm(seedForm); setTypedNow({}); setRestored(false) }
  if (!isOpen && lastKey) setLastKey(null)
  if (!isOpen || !form) return null

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  // A switch or a choice button changed is a change the sheet cannot see by
  // itself; a problem said on screen is not one.
  const changed = formChanged(seedForm, form, ['blankName', 'keylessName', 'categoryProblem', 'blankAmount'])
  const freq = form.frequency
  // Why Past months is not offered for this kind of bill (a new one: as the form reads).
  const pastNot = isNew ? pastNotOfferedText({ type: form.type, frequency: freq })
    : onPastMonths && pastMonthsOffer(t) === 'no' ? pastNotOfferedText(t) : null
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

  // A new bank or savings account: only a name and its kind are asked, and it
  // is written in the one shape every account is made in (newAccountFields).
  const isAccount = isNew && form.type === ACCOUNT

  // Hands the change over and closes; the server's answer is not waited for.
  const save = () => {
    if (isAccount) {
      const name = form.name.trim()
      if (!name) { set('blankName', true); return }
      if (!billKeyOf(name)) { set('keylessName', true); return }
      addTemplate(newAccountFields(name, form.accountKind))
      close()
      return
    }
    if (twoDayProblem) return
    // A new bill's key is made from its name (a blank one is "Unnamed").
    if (isNew && form.name.trim() && !billKeyOf(form.name)) { set('keylessName', true); return }
    const cat = form.category === NEW_CATEGORY ? newCategory(form.newCategory, categories) : { name: form.category }
    if (cat.problem) { set('categoryProblem', cat); return }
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
      category: cat.name,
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
    // The debt mark (lib/debt.js) likewise: written only when it changes, so a new bill left
    // off and a save that leaves it alone write nothing; off removes it (saveTemplate), and a
    // bill that stops being one money goes out on loses it.
    const debt = canBeDebt(form) && !!form.debtPayment
    if (debt !== (t?.debtPayment === true)) fields.debtPayment = debt
    // Which card it goes on (lib/paidWith.js). A new bill paid from the bank is
    // written exactly as before, with no field; an edit always sends it, and a
    // mark that says the same as the stored one is no change.
    const paidWith = paidWithValue(form.paidWithCard, form.paidWithSince)
    if (!isNew || paidWith) fields.paidWith = paidWith
    if (isNew) addTemplate(fields)
    else saveTemplate(t, fields)
    close()
  }

  // Judged on the sheet as it stands now, so the wording follows a change of
  // schedule, type, usual amount or the One-off toggle before saving.
  const valueUse = currentValueUse({ ...form, amount: parseAmount(String(form.amount)) })

  const nameField = (
    <Field label="Name">
      <TextInput value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value, blankName: false, keylessName: false }))}
        placeholder={isAccount ? 'e.g. SECOND CHECKING' : 'e.g. CAR INSURANCE'}
        aria-invalid={form.blankName || form.keylessName ? true : undefined} />
      {form.blankName && <p role="alert" className="mt-1 text-xs font-bold text-red-400">Give the account a name.</p>}
      {form.keylessName && <p role="alert" className="mt-1 text-xs font-bold text-red-400">Use at least one letter (A to Z) or digit in the name.</p>}
    </Field>
  )
  const typeSelect = (
    <select value={form.type} onChange={(e) => set('type', e.target.value)}
      className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
      {/* An account row stays an account row -- converting one into a bill
          would orphan every balance ever recorded against it. A new item may
          be an account, which is asked for apart (isAccount). */}
      {(isBalance ? ['Balance'] : isNew ? ['Expense', 'Income', 'Transfer', ACCOUNT] : ['Expense', 'Income', 'Transfer'])
        .map((x) => <option key={x}>{x}</option>)}
    </select>
  )
  const kindField = (
    <Field label="Account kind" as="div">
      <div className="flex gap-1 rounded-xl bg-slate-800 p-1">
        {[['checking', '💳 Checking'], ['savings', '🏦 Savings']].map(([v, label]) => (
          <button key={v} type="button" onClick={() => set('accountKind', v)}
            className={`min-h-11 flex-1 rounded-lg py-2.5 text-sm font-bold transition ${
              form.accountKind === v ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'}`}>
            {label}
          </button>
        ))}
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Missions are tracked against the savings accounts only.
      </p>
    </Field>
  )

  if (isAccount) {
    return (
      <Sheet open={isOpen} onClose={onClose} title="New account" dirty={changed}>
        <DraftBack show={restored} onStartOver={startOver} />
        {nameField}
        <Field label="Type">{typeSelect}</Field>
        {kindField}
        <p className="mb-4 text-pretty text-xs text-slate-500">
          Filed under Balance. Type what it holds each month in Balances on the 1st, on the Month tab;
          until you do, its first month reads as not recorded.
        </p>
        <SheetFooter>
          <div className="flex gap-3">
            <Btn tone="dark" className="flex-1" onClick={close}>Cancel</Btn>
            <Btn className="flex-1" onClick={save}>Create</Btn>
          </div>
        </SheetFooter>
      </Sheet>
    )
  }

  return (
    <Sheet open={isOpen} onClose={onClose} title={isNew ? 'New recurring item' : `Edit: ${t.name}`} dirty={changed}>
      <DraftBack show={restored} onStartOver={startOver} />
      {!isNew && (
        <div className="mb-4 flex gap-1 rounded-xl bg-slate-800 p-1">
          {[[true, '✅ Live'], [false, '😴 Dormant']].map(([v, label]) => (
            <button key={String(v)} onClick={() => set('active', v)}
              className={`min-h-11 flex-1 rounded-lg py-2.5 text-sm font-bold transition ${
                form.active === v ? (v ? 'bg-emerald-500 text-slate-950' : 'bg-slate-600 text-slate-100') : 'text-slate-400'}`}>
              {label}
            </button>
          ))}
        </div>
      )}

      {nameField}

      <div className="grid grid-cols-2 gap-3">
        <Field label="Type">{typeSelect}</Field>
        <Field label="Category">
          <select value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value, categoryProblem: null }))}
            className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
            {categories.map((c) => <option key={c}>{c}</option>)}
            {/* Once chosen it reads "+ New…": the half-width field cannot show the
                whole label at 360 px, and the name field below says the rest. */}
            {!isBalance && <option value={NEW_CATEGORY}>{form.category === NEW_CATEGORY ? '+ New…' : NEW_CATEGORY}</option>}
          </select>
        </Field>
      </div>
      {form.category === NEW_CATEGORY && (
        <Field label="New category name">
          <TextInput value={form.newCategory || ''} autoFocus placeholder="e.g. Kids"
            onChange={(e) => setForm((f) => ({ ...f, newCategory: e.target.value, categoryProblem: null }))}
            aria-invalid={form.categoryProblem ? true : undefined} />
          {form.categoryProblem
            ? <p role="alert" className="mt-1 text-xs font-bold text-red-400 [overflow-wrap:anywhere]">{CATEGORY_PROBLEM[form.categoryProblem.problem](form.categoryProblem)}</p>
            : <p className="mt-1 text-xs text-slate-500">The bill is filed under it. It joins the list once saved.</p>}
        </Field>
      )}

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
          <AmountEditor value={form.amount} allowNegative={allowNegative} onType={typeInto('amount')}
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

      {canBeDebt(form) && (
        <>
          <div className="mb-4 rounded-xl bg-slate-800/60 px-4 py-2">
            <Toggle checked={!!form.debtPayment} onChange={(v) => set('debtPayment', v)} label="This is a debt payment" describedBy="debt-payment-note" />
          </div>
          <p id="debt-payment-note" className="-mt-2 mb-4 text-pretty text-xs text-slate-500">
            For a loan, a mortgage, a car payment or a card you are paying down: Trends shows the share
            of income these take. A card paid in full each month is not debt.
          </p>
        </>
      )}

      {isTransfer && (
        <>
          <div className="mb-4 rounded-xl bg-slate-800/60 px-4 py-2">
            <Toggle checked={!!form.savingsContribution} onChange={(v) => set('savingsContribution', v)}
              label="My savings contribution" />
          </div>
          <p className="-mt-2 mb-4 text-pretty text-xs text-slate-500">
            Turn this on for the transfer that is your regular saving. It is then due and ticked off
            like a bill, and its usual amount is what the Missions tab shows as “Set to save”.
          </p>
        </>
      )}

      {isBalance && kindField}

      {!isBalance && (
        <>
          <Field label={valueUse === 'payment' ? 'Current amount per payment (optional)' : 'Current monthly value (optional)'}>
            {/* Read as a size (projections takes Math.abs), so a stored minus is let be. */}
            <AmountEditor value={form.currentOverride} onCommit={(v) => set('currentOverride', v)} onType={typeInto('currentOverride')} allowNegative />
            <p className="mt-1 text-pretty text-xs text-slate-500">
              {VALUE_UNUSED[valueUse] || (isTransfer && form.savingsContribution ? VALUE_AS_CONTRIBUTION : VALUE_OVERRIDES)}
            </p>
            {valueUse === 'payment' && (
              <p className="mt-1 text-xs text-slate-500">
                Enter one payment, not a monthly figure. The Missions tab works out the monthly figure from the schedule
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

      {!isBalance && <PaidWith t={t} form={form} set={set} templates={templates} instances={instances} today={today} />}

      {preview && preview.length > 0 && freq !== 'monthly' && (
        <div className="mb-4 rounded-xl bg-slate-800/40 px-4 py-3">
          <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Next occurrences</div>
          <div className="mt-1 text-sm font-bold text-sky-300">
            {preview.map((p) => `${MONTHS[p.month - 1]} ${String(p.year).slice(2)}`).join(' · ')}
          </div>
        </div>
      )}

      {/* Past months (lib/pastMonths) fills rows from the bill as saved, so it
          waits while this sheet holds a change. A new bill gets it once created.
          A kind it is not offered for says so, and why. */}
      {pastNot && <p className="mb-4 text-pretty text-xs text-slate-400">{pastNot}</p>}
      {!isBalance && (isNew ? !pastNot && (
        <p className="mb-4 text-pretty text-xs text-slate-500">
          Past months: once it is created, open it again to fill in the months before today.
        </p>
      ) : onPastMonths && pastMonthsOffer(t) !== 'no' && (
        <div className="mb-4">
          <Btn tone="dark" className="flex w-full min-h-11 items-center justify-between" disabled={changed}
            onClick={() => { finish(); onPastMonths(t) }}>
            <span>Past months</span><span aria-hidden="true">›</span>
          </Btn>
          <p className="mt-1 text-pretty text-xs text-slate-500">
            {changed ? 'Save or cancel your changes first: past months are filled in from the bill as saved.'
              : `Fill in the months before the app had it, as ${t.type === 'Income' ? 'received' : 'paid'}.`}
          </p>
        </div>
      ))}

      {!form.active && !isNew && (
        <p className="mb-4 text-xs text-amber-300">
          Dormant removes it from future months. All history is kept and one tap brings it back.
        </p>
      )}

      <SheetFooter>
        <div className="flex gap-3">
          <Btn tone="dark" className="flex-1" onClick={close}>Cancel</Btn>
          <Btn className="flex-1" disabled={!!twoDayProblem} onClick={save}>{isNew ? 'Create' : 'Save'}</Btn>
        </div>
      </SheetFooter>
    </Sheet>
  )
}

// What the sheet says under a live card, by the same test as the money
// (onCardIn): a mark that has begun is out of Left to pay and Out; one that
// starts in a later month is not yet.
export function liveCardText(live, today) {
  const name = live.card.name
  const mon = (s) => `${MONTHS[s.month - 1]} ${s.year}`
  if (!onCardIn(live, today.y, today.m)) {
    return `It still comes due and can be ticked. From ${mon(live.since)}, its money is counted once, in ${name}'s payment, and left out of Left to pay and Out; until then it counts as paid from the bank.`
  }
  return `It still comes due and can be ticked. Its money is counted once, in ${name}'s payment, so it is left out of Left to pay and Out, and the forecasts count it once${live.since ? `; months before ${mon(live.since)} still count as paid from the bank.` : '.'}`
}

// A live card with no payment in the recent months the bill has been on it
// (this month and the two before, from the mark's month if later): the bill is
// out of Left to pay and Out, and in no card payment either, so the sheet says
// so rather than claim the card holds it. `ok` when the card has a payment
// there, or the mark has not begun.
export function unpaidCardText(live, rows, today) {
  if (live.state !== 'card' || live.until || !onCardIn(live, today.y, today.m)) return { ok: true }
  const months = []
  for (let k = 0; k < 3; k++) {
    const { y, m } = addMonths(today.y, today.m, -k)
    if (!onCardIn(live, y, m)) break
    months.push({ y, m })
  }
  if (cardPaidIn(rows, live.card.key, months)) return { ok: true }
  const from = months.at(-1)
  return { ok: false, text: `${live.card.name} has no payment in your bills ${months.length === 1 ? 'this month' : `from ${MONTHS[from.m - 1]} ${from.y} to now`}, so this bill's money is in no card payment there and not in Left to pay or Out either. Enter the card's payment, or put the bill back on the bank.` }
}

// "Paid with": the bank, or one of the household's cards (lib/paidWith.js). A
// bill on a card still comes due and can be ticked; its money is counted once,
// in the card's payment. Shown for a bill that can go on a card, for a card (the
// bills on it), and for any bill that carries a mark, so a mark that no longer
// holds always says why.
function PaidWith({ t, form, set, templates, instances, today }) {
  const byKey = new Map(templates.map((x) => [x.key, x]))
  const self = { ...(t || {}), ...form, key: t?.key, active: form.active }
  const value = paidWithValue(form.paidWithCard, form.paidWithSince)
  // A dormant card is read against its rows: the months it was still paid stay on it.
  const pickedCard = byKey.get(form.paidWithCard)
  const lastMonths = lastCardMonths(instances, [pickedCard?.active === false ? pickedCard.key : null,
    t && isCard(self) ? t.key : null].filter(Boolean))
  const live = paidWithOf({ ...self, paidWith: value }, byKey, lastMonths)
  const choices = cardChoices(templates, self)
  const stored = form.paidWithCard && !choices.some((c) => c.key === form.paidWithCard) ? form.paidWithCard : null
  const since = sinceChoices(today)
  const sinceKey = (v) => (v ? (sinceReadable(v) ? `${v.year}-${v.month}` : 'unreadable') : '')
  if (form.paidWithSince && !since.some((x) => sinceKey(x) === sinceKey(form.paidWithSince))) {
    const s = form.paidWithSince
    since.push(sinceReadable(s) ? { ...s, label: `${MONTHS[s.month - 1]} ${s.year}` } : { raw: s, label: 'a month that could not be read' })
  }
  const unpaid = unpaidCardText(live, instances, today)
  const onThisCard = t && isCard(self)
    ? templates.filter((x) => x.key !== t.key && x.paidWith?.card === t.key && canGoOnCard(x)) : []

  if (isCard(self) && !form.paidWithCard) {
    if (!onThisCard.length) return null
    return (
      <p className="mb-4 rounded-xl bg-violet-400/10 px-4 py-2 text-xs text-violet-200">
        💳 On this card: {onThisCard.map((x) => x.name).join(', ')}.{' '}
        {form.active
          ? 'Their money is counted once, in this card\'s payment.'
          : t.active === false
            ? dormantCardText(lastMonths.get(t.key))
            : 'Once this card is dormant, they count on it through the month before its last payment in your bills, and as paid from the bank from that payment\'s month on.'}
      </p>
    )
  }
  if (!canGoOnCard(self) && !form.paidWithCard) return null

  return (
    <Field label="Paid with">
      <select value={form.paidWithCard} onChange={(e) => set('paidWithCard', e.target.value)}
        className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
        <option value="">🏦 The bank (default)</option>
        {choices.map((c) => <option key={c.key} value={c.key}>💳 {c.name}</option>)}
        {stored && <option value={stored}>💳 {byKey.get(stored)?.name || 'A card no longer in your bills'} ({isCard(byKey.get(stored)) && byKey.get(stored).active === false ? 'dormant' : 'not usable'})</option>}
      </select>
      {form.paidWithCard && (
        <select aria-label="On the card since" value={sinceKey(form.paidWithSince)}
          onChange={(e) => { const x = since.find((c) => (c.raw ? 'unreadable' : sinceKey(c)) === e.target.value); set('paidWithSince', x ? (x.raw || x) : null) }}
          className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-slate-100">
          <option value="">Since always</option>
          {since.map((x) => { const k = x.raw ? 'unreadable' : sinceKey(x); return <option key={k} value={k}>Since {x.label}</option> })}
        </select>
      )}
      {live.state === 'card' && !live.until && <p className="mt-1 text-xs text-slate-500">{liveCardText(live, today)}</p>}
      {live.state === 'card' && !live.until && !unpaid.ok && (
        <p role="alert" className="mt-1 text-xs font-bold text-amber-300">{unpaid.text}</p>
      )}
      {live.state === 'card' && live.until && (
        <p role="alert" className="mt-1 text-xs font-bold text-amber-300">{dormantText(live)}</p>
      )}
      {live.state === 'lapsed' && (
        <p role="alert" className="mt-1 text-xs font-bold text-amber-300">{lapseText(live)}</p>
      )}
    </Field>
  )
}
