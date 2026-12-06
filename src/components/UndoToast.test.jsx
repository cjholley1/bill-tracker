// The Undo bar after Undo is tapped: "✓ Undone" only when nothing has said
// otherwise. A blocked Undo (an added property changed since) and an Undo whose
// write is refused or fails put up a red notice; the bar then goes, so the two
// never say opposite things together. Made-up household.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { UndoToast } = await import('./UndoToast.jsx')

beforeAll(() => {
  vi.useFakeTimers()
  globalThis.requestAnimationFrame = (f) => setTimeout(f, 16)
  globalThis.cancelAnimationFrame = (t) => clearTimeout(t)
})
afterAll(() => vi.useRealTimers())

// The data context's Undo slot and notice, as DataContext keeps them.
const bar = (undo, notice = null) => {
  const action = { label: 'Added Pinecrest', at: Date.now(), undo }
  ctx.current = { undoAction: action, notice, clearUndo: vi.fn(() => { ctx.current = { ...ctx.current, undoAction: null } }) }
  return mount(UndoToast, {})
}
const notify = (text) => { ctx.current = { ...ctx.current, notice: { text, at: Date.now() } } }
const NOT_UNDONE = 'Not undone: Added Pinecrest. Its rent for this month was ticked or changed since. Nothing was removed.'

describe('the Undo bar once Undo is tapped', () => {
  it('an Undo that went: "✓ Undone"', async () => {
    const s = bar(() => {})
    expect(textOf(s.tree)).toContain('Added Pinecrest')
    await s.button('Undo').props.onClick()
    expect(textOf(s.tree)).toContain('✓ Undone')
  })
  it('S-B: a blocked Undo says only its notice; the bar shows no "✓ Undone", not even for a moment', async () => {
    const s = bar(() => { notify(NOT_UNDONE) })
    await s.button('Undo').props.onClick()
    expect(s.tree).toBeNull()
    vi.advanceTimersByTime(300)
    s.rerender()
    expect(s.tree).toBeNull()
    expect(ctx.current.clearUndo).toHaveBeenCalled()
  })
  it('an Undo whose write is refused while "✓ Undone" is up: the bar goes as the notice comes', async () => {
    const s = bar(() => {})
    await s.button('Undo').props.onClick()
    expect(textOf(s.tree)).toContain('✓ Undone')
    vi.advanceTimersByTime(80)
    notify('Not saved: Undo of "Added Pinecrest". The server refused it, so it is back as it was.')
    s.rerender()
    expect(s.tree).toBeNull()
  })
  it('a notice from before Undo was tapped does not take the confirmation away', async () => {
    const s = bar(() => {}, { text: 'Not saved: something earlier.', at: Date.now() - 5000 })
    await s.button('Undo').props.onClick()
    expect(textOf(s.tree)).toContain('✓ Undone')
  })
  it('a notice before Undo is tapped leaves the bar and its Undo as they are', () => {
    const s = bar(() => {})
    notify('Not saved: something else.')
    s.rerender()
    expect(textOf(s.tree)).toContain('Added Pinecrest')
    expect(textOf(s.tree)).toContain('Undo')
  })
})
