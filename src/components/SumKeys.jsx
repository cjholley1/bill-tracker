import { useEffect, useState } from 'react'
import { useKeyboardInset, setSumRowHeight } from '../lib/keyboard'

// Android's number keypad, which money fields open, has no + − × ÷, so a sum
// like the old spreadsheet's "1200/12" could not be typed on the phone. While a
// field that reads sums has focus (marked data-sum), this row of four keys sits
// at the bottom of what is visible, which is just above the keyboard (an open
// sheet sits above the row, so its pinned Save is never under it). A key
// puts its sign where the cursor is; pressing it never takes the focus from the
// field, so the keyboard stays up and nothing is saved by it.
export const SUM_KEYS = [['+', '+', 'plus'], ['−', '-', 'minus'], ['×', '*', 'times'], ['÷', '/', 'divided by']]

// The field's text with `ch` put in place of the selection, and where the
// cursor goes after it. The whole of a figure selected is kept and the sign goes
// after it: a tap into a balances field selects its figure, and + then means
// adding to it, not starting over. A part selected is replaced, as typing does.
export function insertAt(text, start, end, ch) {
  const s = Math.max(0, Math.min(start ?? text.length, text.length))
  const e = Math.max(s, Math.min(end ?? s, text.length))
  // (an empty field comes out the same either way: the sign alone)
  if (s === 0 && e === text.length) return { text: text + ch, caret: text.length + ch.length }
  return { text: text.slice(0, s) + ch + text.slice(e), caret: s + ch.length }
}

// How long the row stays after its field is left (see onOut).
export const HIDE_AFTER_MS = 300

const isSumField = (el) => !!el && el.tagName === 'INPUT' && el.hasAttribute('data-sum')

// The row says how tall it is while it shows (lib/keyboard), and the field in
// use is kept in sight above it.
function rowShown(el) {
  setSumRowHeight(el ? el.offsetHeight : 0)
  if (!el) return
  const f = document.activeElement
  if (f && f.hasAttribute?.('data-sum')) requestAnimationFrame(() => f.scrollIntoView?.({ block: 'nearest' }))
}

export function SumKeys() {
  const [field, setField] = useState(null)
  const inset = useKeyboardInset(!!field)
  useEffect(() => {
    const onIn = (e) => { if (isSumField(e.target)) setField(e.target) }
    // The row goes a moment after the field is left, not at once: a tap on Save
    // (or a tick) first takes the focus from the field, and if the row went then,
    // the sheet would drop by its height under the finger before the tap landed.
    const onOut = (e) => {
      if (!isSumField(e.target)) return
      const left = e.target
      setTimeout(() => {
        if (isSumField(document.activeElement)) return
        setField((f) => (f === left ? null : f))
      }, HIDE_AFTER_MS)
    }
    document.addEventListener('focusin', onIn)
    document.addEventListener('focusout', onOut)
    return () => { document.removeEventListener('focusin', onIn); document.removeEventListener('focusout', onOut) }
  }, [])
  useEffect(() => () => setSumRowHeight(0), [])
  if (!field || !field.isConnected) return null

  const press = (ch) => {
    const { text, caret } = insertAt(field.value, field.selectionStart, field.selectionEnd, ch)
    // The field is React's: set its value the way typing does, so its onChange hears it.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, text)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.setSelectionRange?.(caret, caret)
  }
  // Keep the focus (and the keyboard) on the field: a key never becomes the focus.
  const hold = (e) => e.preventDefault()
  return (
    <div ref={rowShown} role="toolbar" aria-label="Sum keys" style={{ bottom: inset }}
      className="fixed inset-x-0 z-[60] flex gap-1.5 border-t border-slate-700 bg-slate-900 px-2 py-1.5">
      {SUM_KEYS.map(([label, ch, name]) => (
        <button key={ch} type="button" tabIndex={-1} aria-label={name}
          onPointerDown={hold} onMouseDown={hold} onClick={() => press(ch)}
          className="h-11 flex-1 rounded-lg bg-slate-700 text-xl font-bold text-slate-100 active:bg-slate-600">
          {label}
        </button>
      ))}
    </div>
  )
}
