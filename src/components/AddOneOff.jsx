import { takeDraft, useKeepDraft } from '../lib/drafts'
import { DraftBack } from '../components/DraftBack'
import { useEffect, useRef, useState } from 'react'
import { useData } from '../lib/DataContext'
import { MONTHS_FULL } from '../lib/dates'
import { CATEGORY_EMOJI } from '../lib/status'
import { oneOffId, oneOffGroups, planOneOff, daysIn } from '../lib/oneOff'
import { Sheet, SheetFooter, Field, Toggle, Btn, inputCls, SumAnswer } from './ui'
import { formChanged } from '../lib/formChanged'

// The Month screen's round + button and its "Add to <month>" sheet: a charge
// or a refund in this month that belongs to no bill (see lib/oneOff.js).
//
// The button sits bottom right, over the amounts rather than the names. It
// steps aside while the list is scrolled down, comes back on the way up or at
// the end of the list (where a spacer keeps the last row clear of it), and
// rises above the Undo bar while that is up.
export function AddOneOff({ y, m, today, isCurrent }) {
  const { addOneOff, undoAction } = useData()
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState(true)
  useEffect(() => {
    let last = window.scrollY
    const onScroll = () => {
      const now = window.scrollY
      const atEnd = now + window.innerHeight >= document.documentElement.scrollHeight - 24
      if (atEnd || now < 40 || now < last - 4) setShown(true)
      else if (now > last + 4) setShown(false)
      last = now
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const lift = undoAction ? 'bottom-[calc(76px+80px+env(safe-area-inset-bottom))]' : 'bottom-[calc(76px+16px+env(safe-area-inset-bottom))]'
  return (
    <>
      <div aria-hidden="true" className="h-20" />
      <button onClick={() => setOpen(true)} aria-label={`Add a one-off to ${MONTHS_FULL[m - 1]}`}
        className={`fixed right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-3xl font-bold text-slate-950 shadow-lg shadow-black/50 transition-all duration-200 active:bg-emerald-400 ${lift} ${
          shown ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-24 opacity-0'}`}>
        +
      </button>
      <OneOffSheet open={open} onClose={() => setOpen(false)} y={y} m={m}
        defaultDay={isCurrent ? String(today.day) : ''} addOneOff={addOneOff} />
    </>
  )
}

// The sheet as approved: Charge or Refund; amount and day; "What was it?";
// the group as a row of chips; "Already paid" (on to start with); Add.
// A refund has no paid switch: it goes in as not received yet, and ticking
// its row when the money arrives is what marks it in.
export function OneOffSheet({ open, onClose, y, m, defaultDay, addOneOff }) {
  const groups = oneOffGroups()
  const fresh = () => ({ kind: 'charge', name: '', amount: '', day: defaultDay, category: groups.includes('Bill') ? 'Bill' : groups[0], paid: true })
  const [form, setForm] = useState(fresh)
  const [seedForm, setSeedForm] = useState(fresh)   // the form as it opened, to tell a change
  const [problems, setProblems] = useState({})
  const [restored, setRestored] = useState(false)
  const draftKey = `oneoff:${y}-${m}`
  // One id per opening, and one submission per opening: a second tap on Add
  // cannot make a second row.
  const id = useRef(null)
  const sent = useRef(false)
  useEffect(() => {
    if (!open) return
    const seeded = fresh()
    const { value: d, stale } = takeDraft(draftKey, null)
    setForm(d ?? seeded)
    setSeedForm(seeded)
    setRestored(d ? 'back' : stale ? 'stale' : false)
    setProblems({})
    id.current = oneOffId(y, m, `${Date.now()}${Math.floor(Math.random() * 1000)}`)
    sent.current = false
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (v) => {
    setForm((f) => ({ ...f, [k]: v }))
    if (problems[k === 'category' ? 'group' : k]) setProblems((p) => ({ ...p, [k === 'category' ? 'group' : k]: undefined }))
  }
  const refund = form.kind === 'refund'
  const dirty = formChanged(seedForm, form)
  const finish = useKeepDraft(draftKey, !!open, form, dirty)
  const close = () => { finish(); onClose() }

  const submit = () => {
    if (sent.current) return
    const plan = planOneOff(form, { y, m })
    if (!plan.data) { setProblems(plan.problems); return }
    sent.current = true
    try {
      addOneOff(id.current, plan.data)   // a refusal by the server is said on screen (lib/offerWrite.js)
    } catch (e) {
      console.error('adding the one-off failed', e)
      sent.current = false
      setProblems({ form: 'It could not be added. Try again.' })
      id.current = oneOffId(y, m, `${Date.now()}${Math.floor(Math.random() * 1000)}`)
      return
    }
    close()
  }

  const Problem = ({ k }) => (problems[k] ? <p role="alert" className="-mt-3 mb-4 text-xs font-bold text-red-400">{problems[k]}</p> : null)
  return (
    <Sheet open={open} onClose={onClose} title={`Add to ${MONTHS_FULL[m - 1]}`} dirty={dirty}>
      <DraftBack show={restored} onStartOver={() => { setForm(seedForm); setRestored(false) }} />
      <div role="radiogroup" aria-label="Charge or refund" className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-slate-800 p-1">
        {[['charge', '− Charge'], ['refund', '+ Refund']].map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={form.kind === k} onClick={() => set('kind')(k)}
            className={`min-h-11 rounded-lg text-sm font-bold ${form.kind === k
              ? (k === 'refund' ? 'bg-emerald-500 text-slate-950' : 'bg-slate-600 text-slate-50') : 'text-slate-400'}`}>
            {label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <Field label={refund ? 'Amount back' : 'Amount'}>
          <input value={form.amount} onChange={(e) => set('amount')(e.target.value)} inputMode="decimal" data-sum="" enterKeyHint="next"
            placeholder="0.00" aria-invalid={problems.amount ? true : undefined}
            className={`${inputCls} text-right font-mono ${problems.amount ? '!border-red-500' : ''}`} />
          <SumAnswer text={form.amount} />
        </Field>
        <Field label="Day">
          <input value={form.day} onChange={(e) => set('day')(e.target.value)} inputMode="numeric" enterKeyHint="next"
            placeholder={`1–${daysIn(y, m)}`} aria-invalid={problems.day ? true : undefined}
            className={`${inputCls} ${problems.day ? '!border-red-500' : ''}`} />
        </Field>
      </div>
      <Problem k="amount" />
      <Problem k="day" />

      <Field label="What was it?">
        <input value={form.name} onChange={(e) => set('name')(e.target.value)} maxLength={80}
          autoCapitalize="sentences" enterKeyHint="done" placeholder={refund ? 'e.g. Returned boots' : 'e.g. Furnace repair'}
          aria-invalid={problems.name ? true : undefined}
          className={`${inputCls} ${problems.name ? '!border-red-500' : ''}`} />
      </Field>
      <Problem k="name" />

      <div className="mb-4">
        <div id="oneoff-group" className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-400">Group</div>
        {/* Each chip is a 44 px tap holding the 36 px chip as it was drawn: the taps
            of one row meet those of the next, and the group reaches 4 px past its
            first and last row. The first row sits where it did; each row after it
            sits 2 px lower than before (44 px apart where they were 42). */}
        <div role="radiogroup" aria-labelledby="oneoff-group" className="-my-1 flex flex-wrap gap-x-1.5 gap-y-0">
          {groups.map((g) => (
            <button key={g} type="button" role="radio" aria-checked={form.category === g} onClick={() => set('category')(g)}
              className="group flex min-h-11 items-center">
              <span className={`flex min-h-9 items-center rounded-full px-2 text-[13px] font-bold ${form.category === g
                ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-300 group-active:bg-slate-700'}`}>
                {CATEGORY_EMOJI[g] ? `${CATEGORY_EMOJI[g]} ` : ''}{g}
              </span>
            </button>
          ))}
        </div>
      </div>
      <Problem k="group" />

      <div className="mb-5 rounded-xl bg-slate-800/60 px-4 py-2">
        <Toggle checked={form.paid} onChange={set('paid')} label={refund ? 'Already received' : 'Already paid'} />
      </div>
      <Problem k="form" />

      <SheetFooter>
        <div className="flex gap-3">
          <Btn tone="dark" className="flex-1" onClick={close}>Cancel</Btn>
          <Btn className="flex-1" onClick={submit}>Add</Btn>
        </div>
      </SheetFooter>
    </Sheet>
  )
}
