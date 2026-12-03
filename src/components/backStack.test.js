import { describe, it, expect, beforeEach, vi } from 'vitest'

// A small stand-in for window.history: entries, an index, and popstate on go().
function fakeWindow() {
  const entries = [{ state: null }]
  let idx = 0
  const listeners = []
  const history = {
    get state() { return entries[idx].state },
    pushState(state) { entries.splice(idx + 1); entries.push({ state }); idx++ },
    replaceState(state) { entries[idx] = { state } },
    go(n) {
      idx = Math.max(0, Math.min(entries.length - 1, idx + n))
      listeners.forEach((fn) => fn({ state: entries[idx].state }))
    },
  }
  return {
    history,
    addEventListener: (t, fn) => { if (t === 'popstate') listeners.push(fn) },
    pos: () => idx,
  }
}

let win, mod
beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  win = fakeWindow()
  globalThis.window = win
  mod = await import('./backStack.js')
})

const flush = () => vi.runAllTimers()

describe('backStack', () => {
  it('back closes the top layer first, then the one under it', () => {
    const closed = []
    mod.pushLayer(() => closed.push('page'))
    mod.pushLayer(() => closed.push('sheet'))
    expect(mod._depth()).toBe(2)
    expect(win.history.state).toEqual({ bt: 2 })
    win.history.go(-1)
    expect(closed).toEqual(['sheet'])
    win.history.go(-1)
    expect(closed).toEqual(['sheet', 'page'])
    expect(win.history.state).toEqual({ bt: 0 })
  })

  it('closing a layer by other means steps the history back without calling onBack', () => {
    const onBack = vi.fn()
    const release = mod.pushLayer(onBack)
    release()
    flush()
    expect(onBack).not.toHaveBeenCalled()
    expect(win.pos()).toBe(0)
    expect(mod._depth()).toBe(0)
  })

  it('close and reopen in the same tick reuses the entry', () => {
    const first = mod.pushLayer(() => {})
    first()
    const onBack = vi.fn()
    mod.pushLayer(onBack)
    flush()
    expect(mod._depth()).toBe(1)
    expect(win.pos()).toBe(1)
    win.history.go(-1)
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('a stale release from the closed layer does not close the reopened one', () => {
    const first = mod.pushLayer(() => {})
    first()
    const onBack = vi.fn()
    mod.pushLayer(onBack)
    first() // late duplicate release
    flush()
    expect(mod._depth()).toBe(1)
  })

  it('a layer closed under a live one is skipped when back reaches it', () => {
    const closed = []
    const releaseLow = mod.pushLayer(() => closed.push('low'))
    mod.pushLayer(() => closed.push('high'))
    releaseLow() // closed out of order
    flush()
    expect(mod._depth()).toBe(2)
    win.history.go(-1) // back closes the live one
    flush()              // and the dead one beneath it is stepped over
    expect(closed).toEqual(['high'])
    expect(win.pos()).toBe(0)
    expect(mod._depth()).toBe(0)
  })
})

describe('start-up', () => {
  it('after a reload on a deep entry, history returns to the first-screen entry', async () => {
    vi.resetModules()
    const w = fakeWindow()
    w.history.pushState({ bt: 1 })
    w.history.pushState({ bt: 2 })
    globalThis.window = w
    await import('./backStack.js')
    expect(w.pos()).toBe(0)
    expect(w.history.state).toBeNull()
  })

  it('on a fresh load the first entry is marked as depth 0', async () => {
    expect(win.history.state).toEqual({ bt: 0 })
  })
})
