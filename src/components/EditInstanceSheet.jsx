import { takeDraft, useKeepDraft } from '../lib/drafts'
import { DraftBack } from '../components/DraftBack'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Sheet, SheetFooter, Field, TextInput, Toggle, Btn, AmountEditor } from './ui'
import { parseAmount, amountProblem, amountText } from '../lib/money'
import { MONTHS_FULL, MONTHS, cmpMonth, todayParts, addMonths } from '../lib/dates'
import { cardHoldsRow } from '../lib/paidWith'
import { useData } from '../lib/DataContext'
import { newAdhocStamp } from '../lib/frequency'
import { signedAsTyped } from '../lib/writeGuards'
import { directionOf, storedTransfer } from '../lib/savings'
import { SavingsDirection } from './SavingsDirection'
import { BillHistory, AmountWarning } from './BillHistory'
import { billHistory, amountWarning } from '../lib/billHistory'
import { offScheduleText, removableOffSchedule, sidesOnPaid, sidesText } from '../lib/offSchedule'

// What the sheet of a row on a card says: that its money is counted in the
// card's payments, never in which month. When the card has no payment to be
// counted in (cardHoldsRow), it says so, rather than claim the money is there.
export function cardRowText(inst, rows, card) {
  const name = inst.onCard.name
  const next = addMonths(inst.year, inst.month, 1)
  if (cardHoldsRow(inst, rows, card)) {
    return `Its money is counted once, in ${name}'s payments, so it is not in this month's Out or Left to pay.`
  }
  return `It is not in this month's Out or Left to pay, because it goes on ${name}. But ${name} has no payment in your bills in ${MONTHS[inst.month - 1]} or ${MONTHS[next.m - 1]}, so neither month's figures count this money.`
}

// What a kept draft of this row was typed over: if any of it has changed since
// (paid elsewhere, the amount edited), the draft is not put back (lib/drafts).
const rowBase = (inst) => [inst.amount ?? null, inst.dueDay ?? null, inst.notes || '', !!inst.paid]

// Edit one month's occurrence of a bill. Amount edits here affect THIS month
// only. A changed amount, day or paid mark is marked as a user override, so a
// later template edit can't wipe it; a note alone is not.
export function EditInstanceSheet({ inst, onClose, onEditTemplate }) {
  const { updateInstance, deleteInstance, addAdhoc, templateFor, instances, offSchedule } = useData()
  const [amount, setAmount] = useState('')
  const [dueDay, setDueDay] = useState('')
  const [notes, setNotes] = useState('')
  const [paid, setPaid] = useState(false)
  const [adding, setAdding] = useState(false)
  // An extra entry was added while this sheet held a change not saved yet: the
  // sheet stays open (closing it would throw that change away) and says so.
  const [added, setAdded] = useState(false)
  const [direction, setDirection] = useState('to')
  // The figure as it opened, and as it is being typed (for the warning, before saving).
  const [opened, setOpened] = useState('')
  const [typing, setTyping] = useState(null)
  // A transfer's figure is a size and a direction said in words (see lib/savings).
  const words = !!inst && inst.type === 'Transfer' && !inst.isCredit

  // Opened on what was typed here last time and not saved, when there is some (lib/drafts).
  const [restored, setRestored] = useState(false)
  const seedRow = (d, stale = false) => {
    setDirection(d ? d.direction : (directionOf(inst.amount) || 'to'))
    const text = words ? amountText(Math.abs(inst.amount ?? 0))
      : amountText(inst.amount ?? 0, { signed: signedAsTyped(inst.type) && !inst.isCredit })
    setAmount(d ? d.amount : text)
    setOpened(text)
    setTyping(null)
    setDueDay(d ? d.dueDay : (inst.dueDay ?? ''))
    setNotes(d ? d.notes : (inst.notes || ''))
    setPaid(d ? d.paid : !!inst.paid)
    setAdding(false)
    setAdded(false)
    setRestored(d ? 'back' : stale ? 'stale' : false)
  }
  useEffect(() => {
    if (!inst) return
    const { value, stale } = takeDraft(`row:${inst.id}`, rowBase(inst))
    seedRow(value, stale)
  }, [inst]) // eslint-disable-line react-hooks/exhaustive-deps
  // Anything changed in the sheet and not saved yet: the figure as typed (before
  // it is left too), the day, the note, the paid mark, a transfer's direction.
  const unsaved = !!inst && ((typing ?? amount) !== opened || String(dueDay) !== String(inst.dueDay ?? '') ||
    notes !== (inst.notes || '') || paid !== !!inst.paid || (words && direction !== (directionOf(inst.amount) || 'to')))
  const finish = useKeepDraft(inst ? `row:${inst.id}` : null, !!inst, { amount: typing ?? amount, dueDay, notes, paid, direction }, unsaved,
    inst ? rowBase(inst) : null)
  const close = () => { finish(); onClose() }

  // The bill's history, drawn from the rows as they read (lib/billHistory).
  const hist = useMemo(() => (inst ? billHistory(inst, instances ?? []) : null), [inst, instances])
  if (!inst) return null
  const template = templateFor(inst.templateKey)
  const warning = amountWarning(inst, hist, typing ?? amount, opened)
  // A leftover row of a dormant bill can be removed by hand, but only this
  // month's or a later one: past months are history and nothing rebuilds them.
  const now = todayParts()
  const removableLeftover = !inst.adhoc && !inst.paid && template && template.active === false &&
    cmpMonth(inst.year, inst.month, now.y, now.m) >= 0
  // So can an unpaid row in a month its bill's schedule does not name, in any
  // month (lib/offSchedule).
  const removableOff = !removableLeftover && removableOffSchedule(inst)
  // Paying a row moves its bill's next due month, and with it which of the
  // bill's other unpaid rows its schedule names. Said before Paid is pressed: on
  // a row off schedule always, on any other row when something would change.
  const sides = !inst.paid && template ? sidesOnPaid(inst, template, [...(instances ?? []), ...(offSchedule ?? [])]) : null
  const sidesLine = sides && (inst.offSchedule || sides.stop.length > 0 || sides.start.length > 0) ? sidesText(sides) : null
  // The form shows a size and the type sets the sign, except for a balance: it
  // can go either way, so the field shows the sign and takes a typed minus. A
  // transfer's way is chosen in words. A credit is stored positive.
  const allowNegative = signedAsTyped(inst.type) && !inst.isCredit && !words

  // The sheet closes as soon as the change is handed over; it does not wait for
  // the server (with no signal that answer can take minutes).
  const save = () => {
    // Text the field could not read (or a minus it would drop) is never saved
    // as some other figure. The field says what is wrong; the sheet stays open.
    if (amountProblem(amount, { allowNegative })) return
    const fields = { notes, paid }
    const parsed = parseAmount(amount)
    if (parsed != null) fields.amount = words ? storedTransfer(direction, parsed) : parsed // DataContext applies the sign
    const d = parseInt(dueDay, 10)
    if (!Number.isNaN(d) && d >= 1 && d <= 31) fields.dueDay = d
    else if (dueDay === '') fields.dueDay = null
    updateInstance(inst, fields)
    close()
  }

  return (
    <Sheet open={!!inst} onClose={onClose} title={inst.name} dirty={unsaved}>
      <DraftBack show={restored} onStartOver={() => seedRow(null)} />
      {/* A category is a name someone typed (a property, a new category): a long
          unbroken one wraps inside the sheet rather than running off its edge. */}
      <div className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500 [overflow-wrap:anywhere]">
        {inst.category} · {MONTHS_FULL[inst.month - 1]} {inst.year} only
        {inst.adhoc && <span className="ml-2 text-slate-400">· one-off</span>}
        {inst.isCredit && <span className="ml-2 text-emerald-400">· credit</span>}
        {inst.onCard && <span className="ml-2 text-violet-300">· 💳 on {inst.onCard.name}</span>}
      </div>
      {inst.offSchedule && template && (
        <p className="-mt-1 mb-3 text-xs text-slate-300">{offScheduleText(inst, template, now)}</p>
      )}
      {inst.onCard && (
        <p className="-mt-1 mb-3 text-xs text-slate-400">
          {cardRowText(inst, instances, templateFor(inst.onCard.key))}
        </p>
      )}

      {words && <SavingsDirection value={direction} onChange={setDirection} />}
      <div className="grid grid-cols-2 gap-3">
        <Field label={inst.isCredit ? 'Credit amount' : inst.type === 'Income' ? 'Amount received' : 'Amount'}>
          <AmountEditor value={amount} onCommit={setAmount} onType={setTyping} allowNegative={allowNegative} />
        </Field>
        <Field label="Day of month">
          <TextInput inputMode="numeric" value={dueDay} onChange={(e) => setDueDay(e.target.value)} placeholder="—" />
        </Field>
      </div>
      {warning && <AmountWarning warning={warning} />}
      {hist && <BillHistory hist={hist} type={inst.type} />}
      <Field label="Notes">
        <TextInput value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="optional" />
      </Field>
      <div className="mb-4 rounded-xl bg-slate-800/60 px-4 py-2">
        <Toggle checked={paid} onChange={setPaid} label={inst.type === 'Income' ? 'Received' : 'Paid'} />
        {sidesLine && <p className="pb-1 text-xs text-slate-300">{sidesLine}</p>}
      </div>

      <SheetFooter more>
        <div className="flex gap-3">
          <Btn tone="dark" className="flex-1" onClick={close}>Cancel</Btn>
          <Btn className="flex-1" onClick={save}>Save</Btn>
        </div>
      </SheetFooter>

      {added && !adding && (
        <p role="status" className="mt-3 rounded-xl bg-slate-800/60 px-4 py-2 text-xs text-slate-300">
          Extra entry added. Your changes above are not saved yet: Save keeps them, Cancel drops them.
        </p>
      )}
      {template && !adding && (
        <button onClick={() => { setAdding(true); setAdded(false) }} className="mt-2 min-h-11 w-full text-center text-sm font-bold text-sky-400">
          {template.type === 'Transfer' ? '+ Add a one-off transfer this month →' : '+ Add an extra charge or credit for this bill →'}
        </button>
      )}
      {adding && template && (
        <AdhocForm
          template={template} y={inst.year} m={inst.month}
          onDone={() => { setAdding(false); if (unsaved) setAdded(true); else close() }}
          onCancel={() => setAdding(false)}
          addAdhoc={addAdhoc}
        />
      )}

      {onEditTemplate && !inst.adhoc && (
        <button onClick={() => onEditTemplate(inst.templateKey)} className="mt-2 min-h-11 w-full text-center text-sm font-bold text-sky-400">
          Edit recurring bill (all future months) →
        </button>
      )}

      {/* Removing a row is a full-size button, last and set apart from the
          links, and it has an Undo (deleteInstance keeps the row for it). */}
      {inst.adhoc && (
        <Btn tone="danger" className="mt-6 w-full text-sm font-bold"
          onClick={() => { deleteInstance(inst); close() }}>
          Delete this one-off entry
        </Btn>
      )}

      {removableLeftover && (
        <Btn tone="danger" className="mt-6 w-full text-sm font-bold"
          onClick={() => { deleteInstance(inst); close() }}>
          This bill is dormant. Remove this month's entry
        </Btn>
      )}
      {removableOff && (
        <Btn tone="danger" className="mt-6 w-full text-sm font-bold"
          onClick={() => { deleteInstance(inst); close() }}>
          Not on this bill's schedule. Remove this entry
        </Btn>
      )}
    </Sheet>
  )
}

// An extra charge or a credit against a bill in one month -- e.g. a seasonal
// insurance adjustment, or a refund. On a transfer, an extra move of money to or
// back from savings: added after the money has moved, so it is recorded as done
// ("Already paid", on to start with, as on the Month + sheet) unless the owner
// says it is still to do.
export function AdhocForm({ template, y, m, onDone, onCancel, addAdhoc }) {
  const [amount, setAmount] = useState('')
  const [day, setDay] = useState('')
  const [notes, setNotes] = useState('')
  const [isCredit, setIsCredit] = useState(false)
  const [direction, setDirection] = useState('to')
  const [paid, setPaid] = useState(true)
  // An extra transfer is money to or back from savings, never a charge or a credit.
  const words = template.type === 'Transfer'
  // One form, one entry: its id is fixed when the form opens, and a tap after
  // the first is ignored, so a quick second tap can never add a second one.
  const [stamp] = useState(() => newAdhocStamp(y, m))
  const added = useRef(false)

  const submit = () => {
    if (added.current) return
    if (amountProblem(amount)) return // the field says what is wrong
    const amt = parseAmount(amount)
    if (amt == null || !amt) return
    const d = parseInt(day, 10)
    added.current = true
    addAdhoc(template, y, m, {
      amount: words ? storedTransfer(direction, amt) : Math.abs(amt),
      dueDay: !Number.isNaN(d) && d >= 1 && d <= 31 ? d : null,
      notes, isCredit: words ? false : isCredit, paid: words && paid,
    }, stamp)
    onDone()
  }

  return (
    <div className="mt-4 rounded-xl border border-slate-700 bg-slate-800/40 p-4">
      <div className="mb-3 text-xs font-black uppercase tracking-widest text-slate-400">
        Extra entry · {MONTHS_FULL[m - 1]} {y}
      </div>
      {words ? <SavingsDirection value={direction} onChange={setDirection} /> : (
        <div className="mb-3 flex gap-1 rounded-xl bg-slate-800 p-1">
          {[[false, 'Extra charge'], [true, 'Credit / refund']].map(([v, label]) => (
            <button key={String(v)} onClick={() => setIsCredit(v)}
              className={`flex-1 rounded-lg py-2 text-xs font-bold ${
                isCredit === v ? (v ? 'bg-emerald-500 text-slate-950' : 'bg-slate-600 text-slate-100') : 'text-slate-400'}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount">
          <AmountEditor value={amount} onCommit={setAmount} />
        </Field>
        <Field label="Day">
          <TextInput inputMode="numeric" value={day} onChange={(e) => setDay(e.target.value)} placeholder="—" />
        </Field>
      </div>
      <Field label="Note (what was it?)">
        <TextInput value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. bikes back to full coverage" />
      </Field>
      {words && (
        <div className="mb-5 rounded-xl bg-slate-800/60 px-4 py-2">
          <Toggle checked={paid} onChange={setPaid} label="Already paid" />
        </div>
      )}
      <div className="flex gap-3">
        <Btn tone="dark" className="flex-1" onClick={onCancel}>Cancel</Btn>
        <Btn className="flex-1" onClick={submit}>Add</Btn>
      </div>
    </div>
  )
}
