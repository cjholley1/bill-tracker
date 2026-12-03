// Android back gesture support. The app keeps its screens in React state, so the
// browser history has nothing in it and "back" leaves the app. This keeps one
// history entry per open layer (a sheet, a sub-page, a non-Month tab) so back
// closes the top layer, and only back from the first screen leaves the app.
//
// Entries carry no URL (pushState without a url argument), so the base path
// /bill-tracker/ is never involved and a reload lands on the same address.
// history.state is { bt: <number of layers> }.

let layers = [] // { id, onBack, dead }
let nextId = 1
let flushTimer = null
let wired = false

const depthOf = (state) => (state && typeof state.bt === 'number' ? state.bt : 0)

function onPop(e) {
  const target = depthOf(e.state)
  while (layers.length > target) {
    const top = layers.pop()
    if (top && !top.dead) top.onBack()
  }
  // A live layer was closed by back; dead entries just under it have nothing
  // to show, so step over them in the same gesture.
  scheduleFlush()
}

function wire() {
  if (wired || typeof window === 'undefined') return
  wired = true
  window.addEventListener('popstate', onPop)
  // Screens restore their own scroll position; the browser's restore runs after
  // ours on a back step and would undo it.
  try { window.history.scrollRestoration = 'manual' } catch { /* older browsers */ }
  // After a reload on a deeper entry, React state is back at the first screen
  // but the history still says "deep". Walk back to the first-screen entry so
  // the two agree and back from here leaves the app.
  const d = depthOf(window.history.state)
  if (d > 0) window.history.go(-d)
  else window.history.replaceState({ bt: 0 }, '')
}

function scheduleFlush() {
  if (flushTimer != null) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    let n = 0
    for (let i = layers.length - 1; i >= 0 && layers[i].dead; i--) n++
    if (n > 0) window.history.go(-n)
  }, 0)
}

// Open a layer. onBack runs when the user goes back (gesture or browser back).
// Returns release(): call it when the layer closed some other way.
export function pushLayer(onBack) {
  wire()
  const owner = {}
  const top = layers[layers.length - 1]
  let layer
  if (top && top.dead) {
    // Closed and reopened in the same tick (StrictMode, or a sheet handing over
    // to a page): reuse the entry instead of stacking a second one.
    layer = top
    layer.dead = false
    layer.onBack = onBack
    layer.owner = owner
  } else {
    layer = { id: nextId++, onBack, dead: false, owner }
    layers.push(layer)
    window.history.pushState({ bt: layers.length }, '')
  }
  return () => {
    if (layer.owner !== owner || layer.dead || !layers.includes(layer)) return
    layer.dead = true
    scheduleFlush()
  }
}

// For tests.
export function _resetBackStack() {
  layers = []
  clearTimeout(flushTimer)
  flushTimer = null
}
export function _depth() { return layers.length }

// Run at app start, not on the first layer: after a reload on a deeper entry the
// history has to be put back to the first-screen entry straight away.
wire()
