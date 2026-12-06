// Test-only: lets a test press a form's own buttons without a browser or a DOM.
//
// In a test file:
//   vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
//   const form = mount(MyForm, props)
//   form.find((e) => e.type === Toggle).props.onChange(false)
//   await form.button('Save').props.onClick()
//
// mount() runs ONE component function under a small hook runtime (useState,
// useEffect, useMemo, useCallback, useRef), runs it again after every state
// change until it settles, and keeps the element tree it last returned. Child
// components are not run: a test reads and calls their props (value, onChange,
// onClick), which are the form's own state and handlers. Outside mount() the
// hooks are React's own, so renderToString in the same file still works.
//
// As in React, an effect's cleanup runs before the effect runs again, and
// unmount() runs every cleanup left. rerender(props) draws again with new props
// (or the same ones, after a context the component reads has changed).
let current = null

export function shimReact(React) {
  const pick = (name) => (...args) => (current ? current[name](...args) : React[name](...args))
  return {
    ...React,
    default: React,
    useState: pick('useState'), useEffect: pick('useEffect'), useMemo: pick('useMemo'),
    useCallback: pick('useCallback'), useRef: pick('useRef'),
  }
}

const changed = (was, now) => !was || !now || was.length !== now.length || was.some((x, j) => !Object.is(x, now[j]))

function flatten(node, out) {
  if (node == null || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const n of node) flatten(n, out); return out }
  if (typeof node !== 'object') return out
  out.push(node)
  return flatten(node.props?.children, out)
}

export const textOf = (node) => (node == null || typeof node === 'boolean' ? ''
  : Array.isArray(node) ? node.map(textOf).join('')
    : typeof node === 'object' ? textOf(node.props?.children) : String(node))

export function mount(Component, initialProps) {
  let props = initialProps
  const slots = []
  let i = 0, effects = [], busy = false, dirty = false, tree = null
  const slot = (init) => { const k = i++; if (!(k in slots)) slots[k] = init(); return slots[k] }
  const hooks = {
    useState(init) {
      const s = slot(() => ({ v: typeof init === 'function' ? init() : init }))
      s.set ??= (v) => {
        const next = typeof v === 'function' ? v(s.v) : v
        if (Object.is(next, s.v)) return
        s.v = next
        dirty = true
        if (!busy) draw()
      }
      return [s.v, s.set]
    },
    useEffect(fn, deps) {
      const s = slot(() => ({ effect: true }))
      if (deps === undefined || changed(s.deps, deps)) {
        s.deps = deps
        effects.push(() => {
          if (typeof s.cleanup === 'function') s.cleanup()
          s.cleanup = fn()
        })
      }
    },
    useMemo(fn, deps) {
      const s = slot(() => ({}))
      if (!('v' in s) || changed(s.deps, deps)) { s.deps = deps; s.v = fn() }
      return s.v
    },
    useCallback: (fn, deps) => hooks.useMemo(() => fn, deps),
    useRef: (v) => slot(() => ({ current: v })),
  }
  function draw() {
    busy = true
    try {
      for (let n = 0; n < 25; n++) {
        dirty = false; i = 0; effects = []
        current = hooks
        try { tree = Component(props) } finally { current = null }
        for (const fn of effects) fn()
        if (!dirty) return
      }
      throw new Error('mount: the component did not settle')
    } finally { busy = false }
  }
  draw()
  const all = (pred) => flatten(tree, []).filter(pred)
  const one = (pred, what) => {
    const found = all(pred)
    if (found.length !== 1) throw new Error(`mount: ${found.length} elements for ${what}`)
    return found[0]
  }
  return {
    get tree() { return tree },
    rerender(next = props) { props = next; draw() },
    unmount() {
      for (const s of slots) if (s?.effect && typeof s.cleanup === 'function') { const c = s.cleanup; s.cleanup = null; c() }
    },
    all,
    find: (pred) => one(pred, 'the predicate'),
    // The innermost element with an onClick whose text is exactly `text`.
    button: (text) => one((e) => typeof e.props?.onClick === 'function' && textOf(e).trim() === text, `button "${text}"`),
  }
}
