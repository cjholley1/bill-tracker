import { useEffect, useRef, useState } from 'react'
import { useBackLayer } from './useBackLayer'
import { MONTHS_FULL } from '../lib/dates'

export function Card({ children, className = '' }) {
  return <div className={`rounded-2xl bg-slate-900 border border-slate-800 ${className}`}>{children}</div>
}

export function Chip({ tone = 'slate', children, onClick }) {
  const tones = {
    red: 'bg-red-500/15 text-red-400', amber: 'bg-amber-400/15 text-amber-300',
    blue: 'bg-sky-400/15 text-sky-300', green: 'bg-emerald-500/15 text-emerald-400',
    slate: 'bg-slate-500/15 text-slate-400',
  }
  return (
    <span onClick={onClick} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${tones[tone]}`}>
      {children}
    </span>
  )
}

// Bottom sheet used for all editing -- thumb-friendly on a phone
export function Sheet({ open, onClose, title, children }) {
  const panel = useRef(null)
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [open])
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
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}
        tabIndex={-1} onKeyDown={(e) => e.key === 'Escape' && onClose?.()}
        className="animate-sheet absolute bottom-0 left-0 right-0 max-h-[88dvh] outline-none overflow-y-auto rounded-t-3xl bg-slate-900 border-t border-slate-700 p-5 pb-[calc(20px+env(safe-area-inset-bottom))]">
        <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-700" />
        {title && <h2 className="mb-4 text-lg font-bold text-slate-100">{title}</h2>}
        {children}
      </div>
    </div>
  )
}

export function Field({ label, children }) {
  return (
    <label className="block mb-4">
      <div className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-400">{label}</div>
      {children}
    </label>
  )
}

export const inputCls =
  'w-full rounded-xl bg-slate-800 border border-slate-700 px-3.5 py-3 text-slate-100 text-base outline-none focus:border-emerald-500'

export function TextInput(props) {
  return <input {...props} className={`${inputCls} ${props.className || ''}`} />
}

export function Toggle({ checked, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={!!checked} onClick={() => onChange(!checked)} className="flex w-full items-center justify-between py-1">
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

// numeric-ish amount input that accepts "=1200/12" math on blur
export function AmountEditor({ value, onCommit, className = '' }) {
  const [raw, setRaw] = useState(String(value ?? ''))
  useEffect(() => setRaw(String(value ?? '')), [value])
  return (
    <input
      value={raw}
      inputMode="decimal"
      onChange={(e) => setRaw(e.target.value)}
      onBlur={() => onCommit(raw)}
      onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
      className={`${inputCls} text-right font-mono ${className}`}
    />
  )
}
