// Where the phone keyboard is, and what a sheet does about it, when the phone
// does not do what the page asks. The page asks to shrink above the keyboard;
// each case below is one way a browser might answer. Made-up household.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
vi.mock('../components/backStack', () => ({ pushLayer: () => () => {} }))
const { mount } = await import('../testing/mountForm.js')
const keyboardModule = await import('./keyboard.js')
const { keyboardInset, setSumRowHeight, SUM_ROW_VAR } = keyboardModule
const { Sheet } = await import('../components/ui.jsx')

const win = (innerHeight, vv) => ({ innerHeight, visualViewport: vv, addEventListener() {}, removeEventListener() {} })
const vv = (height, more = {}) => ({ height, offsetTop: 0, scale: 1, addEventListener() {}, removeEventListener() {}, ...more })

describe('keyboardInset', () => {
  it('the page shrank above the keyboard (the setting honoured): nothing to lift', () => {
    expect(keyboardInset(win(615, vv(615)))).toBe(0)
  })
  it('the setting ignored: the keyboard lies over the page, by its height whatever that is', () => {
    expect(keyboardInset(win(915, vv(615)))).toBe(300)
    expect(keyboardInset(win(915, vv(715)))).toBe(200)
    expect(keyboardInset(win(915, vv(415)))).toBe(500)
    expect(keyboardInset(win(800, vv(450)))).toBe(350)
  })
  it('the visible part panned down to the field: the cover is what is below it', () => {
    expect(keyboardInset(win(915, vv(615, { offsetTop: 100 })))).toBe(200)
  })
  it('no visible-area measure, or one that says nothing: 0, the page as before', () => {
    expect(keyboardInset(win(915, undefined))).toBe(0)
    expect(keyboardInset(win(915, vv(0)))).toBe(0)
    expect(keyboardInset(win(915, vv(NaN)))).toBe(0)
    expect(keyboardInset(win(915, vv(undefined)))).toBe(0)
    expect(keyboardInset(win(0, vv(615)))).toBe(0)
    expect(keyboardInset(undefined)).toBe(0)
  })
  it('a browser bar coming and going, or a two-finger zoom, is not a keyboard', () => {
    expect(keyboardInset(win(915, vv(860)))).toBe(0)
    expect(keyboardInset(win(915, vv(400, { scale: 2 })))).toBe(0)
  })
})

describe('the sum-key row says how tall it is', () => {
  it('sets the height while it shows and clears it after', () => {
    const style = { props: {}, setProperty(k, v) { this.props[k] = v }, removeProperty(k) { delete this.props[k] } }
    globalThis.document = { documentElement: { style } }
    setSumRowHeight(57.4)
    expect(style.props[SUM_ROW_VAR]).toBe('57px')
    setSumRowHeight(0)
    expect(style.props[SUM_ROW_VAR]).toBeUndefined()
  })
})

describe('a sheet', () => {
  const was = globalThis.window
  beforeEach(() => {
    globalThis.document = { body: { style: {} }, activeElement: null, documentElement: { style: {} } }
    globalThis.requestAnimationFrame = (f) => f()
  })
  afterEach(() => { globalThis.window = was })
  const panel = (w) => {
    globalThis.window = w
    const s = mount(Sheet, { open: true, onClose: vi.fn(), title: 'Harbor Flat HOA', children: 'fields' })
    return s.find((e) => e.props?.role === 'dialog').props.style
  }
  it('with the page shrunk above the keyboard, sits at the bottom, above the sum-key row when it shows', () => {
    expect(panel(win(615, vv(615)))).toEqual({ bottom: 'calc(0px + var(--sum-keys, 0px))', maxHeight: 'calc(88dvh - 0px - var(--sum-keys, 0px))' })
  })
  it('with the keyboard laid over the page, lifts itself by the keyboard\'s height', () => {
    expect(panel(win(915, vv(615))).bottom).toBe('calc(300px + var(--sum-keys, 0px))')
    expect(panel(win(800, vv(350))).bottom).toBe('calc(450px + var(--sum-keys, 0px))')
  })
  it('with no visible-area measure, sits where it always did', () => {
    expect(panel(win(915, undefined)).bottom).toBe('calc(0px + var(--sum-keys, 0px))')
  })
})

describe('installed app and browser tab', () => {
  it('nothing in the app reads how it was opened, so both get the same keyboard handling', async () => {
    const { readFileSync, readdirSync, statSync } = await import('node:fs')
    const { join } = await import('node:path')
    const files = []
    const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(jsx?|css)$/.test(f) && !/\.test\./.test(f)) files.push(p) } }
    walk(join(__dirname, '..'))
    files.push(join(__dirname, '..', '..', 'index.html'))
    const reads = files.filter((f) => /display-mode|navigator\.standalone|matchMedia\(/.test(readFileSync(f, 'utf8')))
    expect(reads).toEqual([])
  })
})

describe('keyboardInset at its edges', () => {
  it('100 px is a keyboard; 99 px is a browser bar', () => {
    expect(keyboardInset(win(915, vv(815)))).toBe(100)
    expect(keyboardInset(win(915, vv(816)))).toBe(0)
  })
  it('a fractional reading is rounded to the nearest pixel', () => {
    expect(keyboardInset(win(915, vv(614.4)))).toBe(301)
    expect(keyboardInset(win(915, vv(614.6)))).toBe(300)
  })
})

describe('useKeyboardInset', () => {
  const { useKeyboardInset } = keyboardModule
  const Probe = ({ active }) => ({ type: 'probe', props: { inset: useKeyboardInset(active) } })
  const live = (h) => {
    const on = {}
    const v = { height: h, offsetTop: 0, scale: 1, addEventListener: (t, f) => { on[t] = f }, removeEventListener: (t) => { delete on[t] } }
    globalThis.window = { innerHeight: 915, visualViewport: v, addEventListener() {}, removeEventListener() {} }
    return { v, on }
  }
  const was = globalThis.window
  afterEach(() => { globalThis.window = was })
  it('while active, follows the visible area as the keyboard comes and goes', () => {
    const { v, on } = live(915)
    const s = mount(Probe, { active: true })
    expect(s.find((e) => e.type === 'probe').props.inset).toBe(0)
    v.height = 615; on.resize()
    expect(s.find((e) => e.type === 'probe').props.inset).toBe(300)
    v.height = 915; on.resize()
    expect(s.find((e) => e.type === 'probe').props.inset).toBe(0)
  })
  it('while not active, is 0 whatever the keyboard does, and stops listening', () => {
    const { on } = live(615)
    const s = mount(Probe, { active: true })
    expect(s.find((e) => e.type === 'probe').props.inset).toBe(300)
    s.rerender({ active: false })
    expect(s.find((e) => e.type === 'probe').props.inset).toBe(0)
    expect(on.resize).toBeUndefined()
    const t = mount(Probe, { active: false })
    expect(t.find((e) => e.type === 'probe').props.inset).toBe(0)
  })
})

describe('the sum-key row height, at its edges', () => {
  it('is rounded, and with no page at all nothing is done', () => {
    const style = { props: {}, setProperty(k, v) { this.props[k] = v }, removeProperty(k) { delete this.props[k] } }
    globalThis.document = { documentElement: { style } }
    setSumRowHeight(57.6)
    expect(style.props[SUM_ROW_VAR]).toBe('58px')
    setSumRowHeight(1)
    expect(style.props[SUM_ROW_VAR]).toBe('1px')
    const had = globalThis.document
    delete globalThis.document
    expect(() => setSumRowHeight(57)).not.toThrow()
    globalThis.document = had
  })
})

describe("a sheet's pinned row", () => {
  it('sticks without taking room when nothing follows it; keeps its room when more follows; holds only what it is given', async () => {
    const { SheetFooter, SHEET_FOOTER_STYLE } = await import('../components/ui.jsx')
    const { renderToString } = await import('react-dom/server')
    expect(SheetFooter({ children: 'x' }).props.style).toBe(SHEET_FOOTER_STYLE)
    expect(SheetFooter({ children: 'x', more: true }).props.style).not.toHaveProperty('marginBottom')
    expect(SheetFooter({ children: 'x', more: true }).props.style.bottom).toBe(SHEET_FOOTER_STYLE.bottom)
    expect(renderToString(SheetFooter({ children: 'CancelSave' }))).not.toContain('>=')
    expect(renderToString(<Sheet open onClose={() => {}} title="Harbor Flat HOA">fields</Sheet>)).not.toContain('>=')
  })
})

describe('a sheet keeps the field in use in sight when the keyboard lifts it', () => {
  const was = globalThis.window
  afterEach(() => { globalThis.window = was })
  it('scrolls the field in the sheet into view once lifted, and not a field outside it, nor when nothing is lifted', () => {
    const on = {}
    const v = { height: 915, offsetTop: 0, scale: 1, addEventListener: (t, f) => { on[t] = f }, removeEventListener() {} }
    globalThis.window = { innerHeight: 915, visualViewport: v, addEventListener() {}, removeEventListener() {} }
    globalThis.requestAnimationFrame = (f) => f()
    const field = { scrollIntoView: vi.fn() }, outside = { scrollIntoView: vi.fn() }
    globalThis.document = { body: { style: {} }, activeElement: field, documentElement: { style: {} } }
    const s = mount(Sheet, { open: true, onClose: vi.fn(), title: 'Harbor Flat HOA', children: 'fields' })
    s.find((e) => e.props?.role === 'dialog').ref.current = { contains: (x) => x === field, focus() {} }
    expect(field.scrollIntoView).not.toHaveBeenCalled()
    v.height = 615; on.resize()
    expect(field.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    document.activeElement = outside
    v.height = 515; on.resize()
    expect(outside.scrollIntoView).not.toHaveBeenCalled()
    field.scrollIntoView.mockClear(); document.activeElement = field; v.height = 915; on.resize()
    s.rerender({ open: false, onClose: vi.fn(), title: 'Harbor Flat HOA', children: 'fields' })
    s.rerender({ open: true, onClose: vi.fn(), title: 'Harbor Flat HOA', children: 'fields' })
    expect(field.scrollIntoView).not.toHaveBeenCalled()
  })
})
