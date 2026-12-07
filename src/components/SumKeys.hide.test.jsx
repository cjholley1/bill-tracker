// The + − × ÷ row stays a moment after its field is left, so a tap on Save (or a
// tick) that takes the focus lands before the sheet moves. Made-up household.
import { describe, it, expect, vi } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))

describe('the row and a tap that leaves the field', () => {
  it('stays a moment after the field is left, so a tap on Save lands where the finger is; then goes', async () => {
    vi.useFakeTimers()
    const { mount } = await import('../testing/mountForm.js')
    const { SumKeys, HIDE_AFTER_MS } = await import('./SumKeys.jsx')
    const on = {}
    const field = { tagName: 'INPUT', isConnected: true, hasAttribute: (k) => k === 'data-sum', value: '1200' }
    globalThis.window = { innerHeight: 615, visualViewport: undefined, addEventListener() {}, removeEventListener() {} }
    globalThis.document = { activeElement: field, documentElement: { style: { setProperty() {}, removeProperty() {} } },
      addEventListener: (t, f) => { on[t] = f }, removeEventListener() {} }
    const s = mount(SumKeys, {})
    const shown = () => s.all((e) => e.props?.role === 'toolbar').length === 1
    on.focusin({ target: field })
    s.rerender()
    expect(shown()).toBe(true)
    document.activeElement = { tagName: 'BUTTON', hasAttribute: () => false }
    on.focusout({ target: field })
    s.rerender()
    expect(shown()).toBe(true)
    vi.advanceTimersByTime(HIDE_AFTER_MS)
    s.rerender()
    expect(shown()).toBe(false)
    vi.useRealTimers()
  })
})

describe('the row', () => {
  const setup = async ({ vvHeight } = {}) => {
    vi.useRealTimers()
    const { mount, textOf } = await import('../testing/mountForm.js')
    const { SumKeys } = await import('./SumKeys.jsx')
    const on = {}, vvOn = {}, rootStyle = {}
    const field = { tagName: 'INPUT', isConnected: true, hasAttribute: (k) => k === 'data-sum', value: '1200', selectionStart: 4, selectionEnd: 4,
      dispatchEvent: vi.fn(), setSelectionRange: vi.fn(), scrollIntoView: vi.fn() }
    const vv = vvHeight && { height: vvHeight, offsetTop: 0, scale: 1, addEventListener: (t, f) => { vvOn[t] = f }, removeEventListener() {} }
    globalThis.window = { innerHeight: 915, visualViewport: vv || undefined, addEventListener() {}, removeEventListener() {} }
    globalThis.requestAnimationFrame = vi.fn((f) => f())
    globalThis.document = { activeElement: field,
      documentElement: { style: { setProperty: (k, v) => { rootStyle[k] = v }, removeProperty: (k) => { delete rootStyle[k] } } },
      addEventListener: (t, f) => { on[t] = f }, removeEventListener() {} }
    const s = mount(SumKeys, {})
    const row = () => s.all((e) => e.props?.role === 'toolbar')[0]
    return { s, on, field, row, rootStyle, textOf }
  }
  it('shows only for an input marked to read sums', async () => {
    const t = await setup()
    t.on.focusin({ target: { tagName: 'TEXTAREA', hasAttribute: () => true, isConnected: true } }); t.s.rerender()
    expect(t.row()).toBeUndefined()
    t.on.focusin({ target: { tagName: 'INPUT', hasAttribute: () => false, isConnected: true } }); t.s.rerender()
    expect(t.row()).toBeUndefined()
    t.on.focusin({ target: t.field }); t.s.rerender()
    expect(t.row()).toBeDefined()
  })
  it('holds the four keys and nothing else, each showing just its sign', async () => {
    const t = await setup()
    t.on.focusin({ target: t.field }); t.s.rerender()
    const kids = [t.row().props.children].flat(2).filter((k) => k != null && k !== false)
    expect(kids.map((k) => k.type)).toEqual(['button', 'button', 'button', 'button'])
    expect(kids.map((k) => t.textOf(k))).toEqual(['+', '−', '×', '÷'])
  })
  it('says its height while it shows, keeps the field in sight, and clears its height when it goes', async () => {
    const t = await setup()
    t.on.focusin({ target: t.field }); t.s.rerender()
    t.row().ref({ offsetHeight: 57 })
    expect(t.rootStyle['--sum-keys']).toBe('57px')
    expect(t.field.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    t.field.scrollIntoView.mockClear(); requestAnimationFrame.mockClear()
    t.row().ref(null)
    expect(t.rootStyle['--sum-keys']).toBeUndefined()
    expect(requestAnimationFrame).not.toHaveBeenCalled()
    document.activeElement = null
    t.row().ref({ offsetHeight: 57 })
    expect(requestAnimationFrame).not.toHaveBeenCalled()
    t.s.unmount()
    expect(t.rootStyle['--sum-keys']).toBeUndefined()
  })
  it('sits on the keyboard when the keyboard lies over the page', async () => {
    const t = await setup({ vvHeight: 615 })
    t.on.focusin({ target: t.field }); t.s.rerender()
    expect(t.row().props.style).toEqual({ bottom: 300 })
  })
  it('a key puts its sign in the field the way typing does, so the field hears it', async () => {
    const t = await setup()
    let set
    globalThis.HTMLInputElement = class { set value(v) { set = [this, v] } }
    t.on.focusin({ target: t.field }); t.s.rerender()
    const keys = [t.row().props.children].flat(2).filter(Boolean)
    keys[3].props.onClick()
    expect(set).toEqual([t.field, '1200/'])
    const ev = t.field.dispatchEvent.mock.calls[0][0]
    expect([ev.type, ev.bubbles]).toEqual(['input', true])
    expect(t.field.setSelectionRange).toHaveBeenCalledWith(5, 5)
  })
  it('goes 300 ms after its field is left', async () => {
    const t = await setup()
    vi.useFakeTimers()
    t.on.focusin({ target: t.field }); t.s.rerender()
    document.activeElement = null
    t.on.focusout({ target: t.field })
    vi.advanceTimersByTime(299); t.s.rerender()
    expect(t.row()).toBeDefined()
    vi.advanceTimersByTime(1); t.s.rerender()
    expect(t.row()).toBeUndefined()
    vi.useRealTimers()
  })
})
