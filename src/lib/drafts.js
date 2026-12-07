import { useEffect, useRef } from 'react'

// What was typed into a sheet and not saved, kept aside when the sheet closes
// any way other than Save or Cancel (back, a tap beside it, a link to another
// screen), and given back when the same sheet is opened again. Held in memory
// only: nothing here is stored or written, and a reload or closing the app
// forgets it.
//
// Each draft belongs to one sheet for one thing (a key such as
// "row:<bill and month>" or "bal:<year>-<month>"), and remembers the saved
// figures it was typed over (`base`). If those have changed since (the bill
// was paid elsewhere, its amount edited), the draft is dropped instead of
// being put back over them, and the sheet says so.
const drafts = new Map()

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

// The draft kept under `key`, if the saved figures are still `base`.
// { value, stale }: value is undefined when there is none to give back; stale
// is true when there was one but it was dropped because `base` changed.
export function takeDraft(key, base) {
  const d = key == null ? undefined : drafts.get(key)
  if (!d) return { value: undefined, stale: false }
  if (!same(d.base, base)) { drafts.delete(key); return { value: undefined, stale: true } }
  return { value: d.value, stale: false }
}

// For tests.
export function _clearDrafts() { drafts.clear() }
export function _draftKeys() { return [...drafts.keys()] }

// While the sheet is open, keeps `value` aside under `key` whenever `changed`
// is true, and forgets it when it is not. The first draw after opening is
// skipped: the sheet has not taken its figures (or its draft) yet then.
// Returns finish(): call it on Save or Cancel, where the change is kept or
// thrown away on purpose; nothing is kept aside after it in that opening.
export function useKeepDraft(key, open, value, changed, base = null) {
  const state = useRef({ key: null, armed: false, done: false })
  useEffect(() => {
    const s = state.current
    if (!open || key == null) { s.key = null; s.armed = false; s.done = false; return }
    if (s.key !== key) { s.key = key; s.armed = false; s.done = false }
    if (!s.armed) { s.armed = true; return }
    if (s.done) return
    if (changed) drafts.set(key, { value, base })
    else drafts.delete(key)
  })
  return () => {
    state.current.done = true
    if (key != null) drafts.delete(key)
  }
}
