import { useEffect, useRef, useState } from 'react'
import { useBackLayer } from './useBackLayer'
import { useKeyboardInset, SUM_ROW_VAR } from '../lib/keyboard'
import { MONTHS_FULL } from '../lib/dates'
import { amountProblem, fmtCents, sumAnswer } from '../lib/money'

export function Card({ children, className = '' }) {
  return <div className={`rounded-2xl bg-slate-900 border border-slate-800 ${className}`}>{children}</div>
}

export function Chip({ tone = 'slate', children, onClick, className = '' }) {
  const tones = {
    red: 'bg-red-500/15 text-red-400', amber: 'bg-amber-400/15 text-amber-300',
    blue: 'bg-sky-400/15 text-sky-300', green: 'bg-emerald-500/15 text-emerald-400',
    slate: 'bg-slate-500/15 text-slate-400',
  }
  return (
    <span onClick={onClick} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${tones[tone]}${className ? ` ${className}` : ''}`}>
      {children}
    </span>
  )
}

// The page behind stays still while any sheet is open. Sheets can stack (a
// bill's sheet over the missed-bills sheet), so they share one count: the page
// scrolls again only when the last open sheet lets go. `style` is the page
// body's style; returns the release, which counts once however often called.
let openSheets = 0
export function holdScroll(style) {
  openSheets++
  style.overflow = 'hidden'
  let held = true
  return () => {
    if (!held) return
    held = false
    if (--openSheets === 0) style.overflow = ''
  }
}

// Bottom sheet used for all editing -- thumb-friendly on a phone.
// A tap on the dimmed area closes it only while nothing has been typed into it
// and the caller reports nothing changed (`dirty`): that tap is how a phone
// keyboard gets dismissed, and it must not throw the form away. Cancel, Save
// and the back gesture still close it.
// It sits above the phone keyboard when the browser lays the keyboard over the
// page (lib/keyboard; 0 when the page shrinks above it instead) and above the
// + − × ÷ row while that shows, so its pinned Save stays in sight; the field in
// use is kept in sight above the pinned row (scroll padding).
export function Sheet({ open, onClose, title, children, dirty = false }) {
  const panel = useRef(null)
  const inset = useKeyboardInset(!!open)
  useEffect(() => {
    const f = document.activeElement
    if (!open || !inset || !panel.current?.contains?.(f)) return
    requestAnimationFrame(() => f.scrollIntoView?.({ block: 'nearest' }))
  }, [open, inset])
  const [typed, setTyped] = useState(false)
  useEffect(() => { if (open) setTyped(false) }, [open])
  // The page behind stays still while this or any other sheet is open (holdScroll).
  useEffect(() => (open ? holdScroll(document.body.style) : undefined), [open])
  // The phone back gesture closes the sheet instead of leaving the app.
  useBackLayer(!!open, onClose)
  // Move focus into the sheet and give it back on close (screen readers, keyboards).
  useEffect(() => {
    if (!open) return
    const prev = document.activeElement
    panel.current?.focus({ preventScroll: true })
    return () => { if (prev && prev.isConnected) prev.focus?.({ preventScroll: true }) }
  }, [open])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/60" onClick={() => { if (!typed && !dirty) onClose?.() }} />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}
        tabIndex={-1} onKeyDown={(e) => e.key === 'Escape' && onClose?.()} onInput={() => setTyped(true)}
        style={{ bottom: `calc(${inset}px + var(${SUM_ROW_VAR}, 0px))`, maxHeight: `calc(88dvh - ${inset}px - var(${SUM_ROW_VAR}, 0px))` }}
        className="animate-sheet absolute bottom-0 left-0 right-0 max-h-[88dvh] scroll-pb-28 outline-none overflow-y-auto rounded-t-3xl bg-slate-900 border-t border-slate-700 p-5 pb-[calc(20px+env(safe-area-inset-bottom))]">
        <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-700" />
        {title && <h2 className="mb-4 text-lg font-bold text-slate-100 [overflow-wrap:anywhere]">{title}</h2>}
        {children}
      </div>
    </div>
  )
}

// A footer kept at the bottom of a Sheet while its contents scroll. The sheet
// pads its bottom by 20px and the phone's safe-area inset (pb-[calc(...)] above);
// the footer sticks that far lower and pads itself by as much, so it reaches the
// sheet's edge and no list row shows beneath its last button. At the end of the
// list it sits where it would anyway, so every row can be scrolled clear of it.
const SHEET_PAD = '(20px + env(safe-area-inset-bottom))'
export const SHEET_FOOTER_STYLE = { bottom: `calc(-1 * ${SHEET_PAD})`, marginBottom: `calc(-1 * ${SHEET_PAD})`, paddingBottom: `calc${SHEET_PAD}` }
// `more`: the sheet goes on below the footer (links, a delete button). It sticks
// the same way, but keeps its own height in the flow so what follows is not
// pulled up under it.
const SHEET_FOOTER_MID_STYLE = { bottom: SHEET_FOOTER_STYLE.bottom, paddingBottom: SHEET_FOOTER_STYLE.paddingBottom }
export function SheetFooter({ children, more = false }) {
  return <div style={more ? SHEET_FOOTER_MID_STYLE : SHEET_FOOTER_STYLE} className="sticky -mx-5 z-10 border-t border-slate-800 bg-slate-900 px-5 pt-3">{children}</div>
}

// A caption over one input. A group of buttons passes as="div": inside a
// <label>, a tap on the caption or help text clicks the first button.
export function Field({ label, children, as: Tag = 'label' }) {
  return (
    <Tag className="block mb-4" {...(Tag === 'label' ? {} : { role: 'group', 'aria-label': label })}>
      <div className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-400">{label}</div>
      {children}
    </Tag>
  )
}

export const inputCls =
  'w-full rounded-xl bg-slate-800 border border-slate-700 px-3.5 py-3 text-slate-100 text-base outline-none focus:border-emerald-500'

export function TextInput(props) {
  return <input {...props} className={`${inputCls} ${props.className || ''}`} />
}

// describedBy: the id of a line that explains the switch, read with it by a screen reader.
export function Toggle({ checked, onChange, label, describedBy }) {
  return (
    <button type="button" role="switch" aria-checked={!!checked} aria-describedby={describedBy} onClick={() => onChange(!checked)} className="flex min-h-11 w-full items-center justify-between py-1">
      <span className="text-slate-200">{label}</span>
      <span className={`relative h-7 w-12 rounded-full transition ${checked ? 'bg-emerald-500' : 'bg-slate-700'}`}>
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-all ${checked ? 'left-6' : 'left-1'}`} />
      </span>
    </button>
  )
}

export function Btn({ children, tone = 'primary', className = '', ...props }) {
  const tones = {
    primary: 'bg-emerald-500 text-slate-950 font-bold active:bg-emerald-400',
    dark: 'bg-slate-800 text-slate-200 border border-slate-700 active:bg-slate-700',
    danger: 'bg-red-500/15 text-red-400 border border-red-500/30 active:bg-red-500/25',
  }
  return (
    <button {...props} className={`rounded-xl px-4 py-3 text-base transition disabled:opacity-40 ${tones[tone]} ${className}`}>
      {children}
    </button>
  )
}

// ‹ July 2026 › month stepper with a quick "today" reset
export function MonthNav({ y, m, onChange, today }) {
  const isNow = y === today.y && m === today.m
  const step = (d) => {
    const idx = y * 12 + (m - 1) + d
    onChange(Math.floor(idx / 12), (idx % 12) + 1)
  }
  return (
    <div className="flex items-center justify-between">
      <button onClick={() => step(-1)} aria-label="Previous month" className="h-11 w-11 rounded-xl bg-slate-800 text-xl text-slate-300 active:bg-slate-700">‹</button>
      <button onClick={() => !isNow && onChange(today.y, today.m)} className="text-center">
        <div className="text-xl font-extrabold text-slate-100">{MONTHS_FULL[m - 1]} {y}</div>
        {!isNow && <div className="text-xs font-bold text-emerald-400">tap for today</div>}
      </button>
      <button onClick={() => step(1)} aria-label="Next month" className="h-11 w-11 rounded-xl bg-slate-800 text-xl text-slate-300 active:bg-slate-700">›</button>
    </div>
  )
}

const AMOUNT_PROBLEM = {
  unreadable: 'Not understood. Check the figure.',
  cents: 'Cents go to two places. Check the figure.',
  negative: 'Type it without a minus sign.',
}

// Amount input that also takes math ("=1200/12", "100+20"). It hands the text
// to onCommit on blur only when the text was changed, so tapping in and out
// commits nothing. Text it cannot read stays in the field and is flagged; the
// worked-out figure of a sum is shown under it. `onType` hears the text as it
// is typed (a warning shown before saving); nothing is committed by it.
export function AmountEditor({ value, onCommit, onType, className = '', allowNegative = false }) {
  const seed = String(value ?? '')
  const [raw, setRaw] = useState(seed)
  useEffect(() => setRaw(seed), [seed])
  const problem = amountProblem(raw, { allowNegative })
  return (
    <>
      <input
        value={raw}
        inputMode="decimal" data-sum=""
        aria-invalid={problem ? true : undefined}
        onChange={(e) => { setRaw(e.target.value); onType?.(e.target.value) }}
        onBlur={() => { if (raw !== seed) onCommit(raw) }}
        onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
        className={`${inputCls} text-right font-mono ${problem ? '!border-red-500' : ''} ${className}`}
      />
      {problem && <p role="alert" className="mt-1 text-xs font-bold text-red-400">{AMOUNT_PROBLEM[problem]}</p>}
      <SumAnswer text={raw} allowNegative={allowNegative} />
    </>
  )
}

// The line under a money field that takes a sum: what the sum typed comes to, to
// the cent, which is what Save stores (lib/money sumAnswer). Nothing for a plain
// figure or for text with a problem.
export function SumAnswer({ text, allowNegative = false }) {
  const v = sumAnswer(text, { allowNegative })
  if (v == null) return null
  return <p className="mt-1 text-right font-mono text-xs text-slate-400">= {v < 0 ? '-' : ''}{fmtCents(v)}</p>
}
