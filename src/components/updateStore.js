// Tiny store for "a newer build is waiting". Kept apart from updater.js so it
// can be imported (and tested) without the service-worker virtual module.
let waiting = false
let apply = null
const listeners = new Set()

export const subscribeUpdate = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
export const updateWaiting = () => waiting
export function markUpdateWaiting(applyFn) {
  waiting = true
  apply = applyFn
  listeners.forEach((fn) => fn())
}
// Activate the waiting build and reload into it; plain reload when none waits.
export function applyUpdate() {
  if (apply) return apply()
  window.location.reload()
}
export function _resetUpdateStore() { waiting = false; apply = null; listeners.clear() }
