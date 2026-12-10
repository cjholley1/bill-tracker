// What the owner picked for the Spending Plan, pressed through its own buttons:
// Reset defaults and a delete act at once and offer Undo (inside the sheet for a
// delete), and the figure beside a slider is tapped and typed. Writes are
// counted on savePlan and savePlanUndoable.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
const DEFAULTS = [{ id: 'food', name: 'Food', pct: 40 }, { id: 'fun', name: 'Fun', pct: 20 }]
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current, DEFAULT_ENVELOPES: DEFAULTS }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 4 }) }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { Plan, EnvelopeEditor, PctTap, typedPct } = await import('./Plan.jsx')
const { SheetUndo } = await import('../components/MissedSheet')

beforeEach(() => {
  const store = new Map()
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  globalThis.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }
})
const ENV = [{ id: 'groc', name: 'Groceries', pct: 30 }, { id: 'gas', name: 'Gasoline', pct: 10 }]
const setup = (extra = {}) => {
  const savePlan = vi.fn()
  const savePlanUndoable = vi.fn()
  ctx.current = { templates: [], instances: [], plan: { envelopes: ENV }, savePlan, savePlanUndoable, prefs: {}, contributionKeys: new Set(), ...extra }
  return { savePlan, savePlanUndoable }
}
const editor = (extra = {}) => {
  const savePlan = vi.fn()
  const savePlanUndoable = vi.fn()
  const p = mount(EnvelopeEditor, { open: true, onClose: () => {}, envelopes: ENV, savePlan, savePlanUndoable, ...extra })
  const crosses = () => p.all((e) => e.type === 'button' && textOf(e) === '✕')
  const names = () => p.all((e) => e.props && 'onBlur' in e.props)
  return { p, savePlan, savePlanUndoable, crosses, names }
}

describe('Reset defaults and a delete act at once and offer Undo', () => {
  it('Reset defaults is one write that offers Undo, and asks nothing first', () => {
    const { savePlan, savePlanUndoable } = setup()
    const p = mount(Plan)
    p.button('Reset defaults').props.onClick()
    expect(savePlan).not.toHaveBeenCalled()
    expect(savePlanUndoable).toHaveBeenCalledTimes(1)
    expect(savePlanUndoable).toHaveBeenCalledWith({ envelopes: DEFAULTS }, 'Envelopes reset to the defaults')
    expect(p.all((e) => e.props?.open === true)).toHaveLength(0)
  })
  it('a cross deletes at once and offers Undo, named; Undo puts the plan back as stored', () => {
    const { savePlan, savePlanUndoable, crosses } = editor()
    crosses()[1].props.onClick()
    expect(savePlan).not.toHaveBeenCalled()
    expect(savePlanUndoable).toHaveBeenCalledWith({ envelopes: [ENV[0]] }, 'Deleted: Gasoline', undefined, expect.any(Function))
  })
  it('a name typed before the delete survives an Undo, and a refused delete shows the stored name again', () => {
    const { savePlanUndoable, crosses, names } = editor()
    names()[0].props.onChange({ target: { value: 'Food' } })
    crosses()[1].props.onClick()
    const renamed = { id: 'groc', name: 'Food', pct: 30 }
    expect(savePlanUndoable).toHaveBeenCalledWith({ envelopes: [renamed] }, 'Deleted: Gasoline', { envelopes: [renamed, ENV[1]] }, expect.any(Function))
    expect(names()[0].props.value).toBe('Food')
    savePlanUndoable.mock.calls[0][3](new Error('no'))
    expect(names()[0].props.value).toBe('Groceries')
  })
  it('the Undo shows inside the sheet, only for a change made since it opened', () => {
    // The sheet notes when it opened from the clock; the clock stands still here, so the opening
    // time is known exactly however slowly the machine runs.
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.UTC(2026, 11, 4, 15, 0, 0))
      const opened = Date.now()
      const retireUndo = () => {}
      const undoAt = (at) => editor({ undoAction: { label: 'Deleted: Gasoline', at, undo: () => {} }, retireUndo }).p.all((e) => e.type === SheetUndo)
      const shown = undoAt(opened + 5)
      expect(shown).toHaveLength(1)
      expect(shown[0].props.retireUndo).toBe(retireUndo)
      // a change in the same millisecond the sheet opened counts as made since; one a moment before does not
      expect(undoAt(opened)).toHaveLength(1)
      expect(undoAt(opened - 1)).toHaveLength(0)
      expect(undoAt(opened - 60000)).toHaveLength(0)
      expect(editor({ undoAction: null, retireUndo }).p.all((e) => e.type === SheetUndo)).toHaveLength(0)
      // open, then a change made a second later, then the sheet drawn again a second after that, and
      // again: its Undo shows each time, because the sheet keeps the time it opened, not the time of
      // its latest draw or of the latest change
      const later = editor({ undoAction: null, retireUndo })
      vi.setSystemTime(opened + 1000)
      const change = { label: 'Deleted: Gasoline', at: Date.now(), undo: () => {} }
      vi.setSystemTime(opened + 2000)
      const props = { open: true, onClose: () => {}, envelopes: ENV, savePlan: later.savePlan, savePlanUndoable: later.savePlanUndoable, undoAction: change, retireUndo }
      later.p.rerender(props)
      expect(later.p.all((e) => e.type === SheetUndo)).toHaveLength(1)
      vi.setSystemTime(opened + 3000)
      later.p.rerender({ ...props })
      expect(later.p.all((e) => e.type === SheetUndo)).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
  it('the sheet has no confirm row and no percent box', () => {
    const { p, crosses } = editor()
    crosses()[1].props.onClick()
    expect(textOf(p.tree)).not.toContain('Delete Gasoline?')
    expect(p.all((e) => e.props?.inputMode === 'decimal')).toHaveLength(0)
  })
})

describe('the whole percent a person would read from what was typed', () => {
  it.each([['27', 27], ['0', 0], ['100', 100], [' 8 ', 8], ['007', 7], ['27%', 27], ['27 %', 27],
    ['12.5', 13], ['12.4', 12], ['2.5', 3], ['0.4', 0], ['.5', 1], ['12.', 12], ['99.5', 100], ['100.0', 100],
    ['101', null], ['100.4', null], ['1234', null], ['', null], ['-5', null], ['-0', null], ['+5', null], ['abc', null], ['abc42', null],
    ['42abc', null], ['12,5', null], ['1e2', null], ['1.2.3', null], ['.', null], ['%', null], ['5%%', null], [null, null]])('%j -> %j', (v, n) => {
    expect(typedPct(v)).toBe(n)
  })
})

describe('tap the figure and type it', () => {
  const tap = (value = 30) => {
    const onSave = vi.fn()
    const p = mount(PctTap, { value, name: 'Groceries', onSave })
    const box = () => p.find((e) => e.type === 'input')
    return { p, onSave, box }
  }
  it('the figure is an outlined button that says what a tap does', () => {
    const { p } = tap()
    const b = p.button('30%')
    expect(b.props['aria-label']).toBe('Groceries: 30%. Tap to type a figure')
    expect(b.props.className).toContain('border-dashed')
  })
  it('a tap opens a number box; 27 and Enter is one write', () => {
    const { p, onSave, box } = tap()
    p.button('30%').props.onClick()
    expect(box().props).toMatchObject({ inputMode: 'decimal', enterKeyHint: 'done', autoFocus: true, value: '30', 'aria-label': 'Groceries, percent' })
    box().props.onChange({ target: { value: '27%' } })
    expect(box().props.value).toBe('27%')
    box().props.onChange({ target: { value: '1234' } })
    expect(box().props.value).toBe('1234')              // shown as typed: nothing cut, and outlined red
    expect(box().props.className).toContain('border-red-500')
    box().props.onChange({ target: { value: '27' } })
    box().props.onKeyDown({ key: 'Enter' })
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith(27)
    expect(p.all((e) => e.type === 'input')).toHaveLength(0)
  })
  it('what is typed or pasted stays in the box as it is, and a decimal writes its nearest whole percent', () => {
    for (const [typed, saved] of [['12.5', 13], ['-5', null], ['abc42', null], ['007', 7], ['12.5%', 13], ['1,5', null], ['5-', null]]) {
      const { p, onSave, box } = tap()
      p.button('30%').props.onClick()
      box().props.onChange({ target: { value: typed } })       // a paste arrives the same way
      expect(box().props.value).toBe(typed)
      expect(box().props.className).toContain(saved == null ? 'border-red-500' : 'border-emerald-500')
      box().props.onKeyDown({ key: 'Enter' })
      if (saved == null) expect(onSave, typed).not.toHaveBeenCalled()
      else expect(onSave, typed).toHaveBeenCalledWith(saved)
    }
  })
  it('a decimal that rounds to the stored figure writes nothing', () => {
    const { p, onSave, box } = tap()
    p.button('30%').props.onClick()
    box().props.onChange({ target: { value: '29.6' } })
    box().props.onKeyDown({ key: 'Enter' })
    expect(onSave).not.toHaveBeenCalled()
  })
  it('the figure and the box are 44 px tall, with the extra kept out of the row', () => {
    const { p, box } = tap()
    expect(p.button('30%').props.className).toMatch(/(^| )-my-0\.5 .*min-h-11/)
    p.button('30%').props.onClick()
    expect(box().props.className).toMatch(/(^| )-my-0\.5 .*min-h-11/)
  })
  it('a figure out of range is outlined red, a good one green', () => {
    const { p, box } = tap()
    p.button('30%').props.onClick()
    expect(box().props.className).toContain('border-emerald-500')
    box().props.onChange({ target: { value: '150' } })
    expect(box().props.className).toContain('border-red-500')
  })
  it('focus selects what is in the box', () => {
    const { p, box } = tap()
    p.button('30%').props.onClick()
    const select = vi.fn()
    box().props.onFocus({ currentTarget: { select } })
    expect(select).toHaveBeenCalledOnce()
  })
  it('leaving the box writes; Escape, the same figure, an empty box or 150 do not', () => {
    const a = tap(); a.p.button('30%').props.onClick(); a.box().props.onChange({ target: { value: '45' } }); a.box().props.onBlur()
    expect(a.onSave).toHaveBeenCalledWith(45)
    for (const [v, end] of [['45', 'Escape'], ['30', 'Enter'], ['', 'Enter'], ['150', 'Enter']]) {
      const b = tap(); b.p.button('30%').props.onClick(); b.box().props.onChange({ target: { value: v } })
      b.box().props.onKeyDown({ key: end })
      expect(b.onSave).not.toHaveBeenCalled()
      expect(b.p.all((e) => e.type === 'input')).toHaveLength(0)
    }
    const c = tap(); c.p.button('30%').props.onClick(); c.box().props.onKeyDown({ key: 'a' })
    expect(c.p.all((e) => e.type === 'input')).toHaveLength(1)
  })
  it('Enter then the blur that follows is still one write', () => {
    const { p, onSave, box } = tap()
    p.button('30%').props.onClick()
    box().props.onChange({ target: { value: '12' } })
    const blur = box().props.onBlur
    box().props.onKeyDown({ key: 'Enter' })
    blur()
    expect(onSave).toHaveBeenCalledTimes(1)
  })
  it('leaving the screen with the box open keeps a good figure, and only once', () => {
    const { p, onSave, box } = tap()
    p.button('30%').props.onClick()
    box().props.onChange({ target: { value: '33' } })
    p.unmount()
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith(33)
    const d = tap()
    d.p.button('30%').props.onClick(); d.box().props.onChange({ target: { value: '33' } }); d.box().props.onKeyDown({ key: 'Enter' })
    d.p.unmount()
    expect(d.onSave).toHaveBeenCalledTimes(1)
  })
  it('the phone leaving the app with the box open keeps a good figure, once', () => {
    const handlers = new Set()
    let state = 'visible'
    globalThis.document = { get visibilityState() { return state }, addEventListener: (k, h) => handlers.add(h), removeEventListener: (k, h) => handlers.delete(h) }
    const { p, onSave, box } = tap()
    p.button('30%').props.onClick()
    box().props.onChange({ target: { value: '33' } })
    for (const h of [...handlers]) h()                     // still visible: nothing
    expect(onSave).not.toHaveBeenCalled()
    state = 'hidden'
    for (const h of [...handlers]) h()
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith(33)
    expect(p.all((e) => e.type === 'input')).toHaveLength(0)
    for (const h of [...handlers]) h()
    p.unmount()
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(handlers.size).toBe(0)
  })
  it('a figure typed for an envelope gone meanwhile writes nothing', () => {
    const { savePlan } = setup()
    const p = mount(Plan)
    const onSave = p.all((e) => e.type === PctTap)[1].props.onSave
    ctx.current = { ...ctx.current, plan: { envelopes: [ENV[0]] } }
    p.rerender()
    onSave(27)
    expect(savePlan).not.toHaveBeenCalled()
  })
  it('on the Plan, a typed figure is one write of that envelope, named', () => {
    const { savePlan } = setup()
    const p = mount(Plan)
    const taps = p.all((e) => e.type === PctTap)
    expect(taps.map((t) => [t.props.value, t.props.name])).toEqual([[30, 'Groceries'], [10, 'Gasoline']])
    taps[1].props.onSave(27)
    expect(savePlan).toHaveBeenCalledTimes(1)
    expect(savePlan).toHaveBeenCalledWith({ envelopes: [ENV[0], { ...ENV[1], pct: 27 }] }, { label: 'Gasoline at 27%' })
  })
})

// Item 2: the savings row's title and its figure keep a gap; the title wraps
// first (on a 360 px phone with a savings contribution marked they touched).
describe('the To Savings / Goals row', () => {
  it('title and figure sit apart: a gap between, the title may wrap, the figure keeps its width', () => {
    setup()
    const p = mount(Plan)
    const title = p.find((e) => e.type === 'div' && textOf(e).startsWith('💎 ') && textOf(e).endsWith('Savings / Goals'))
    const row = p.find((e) => e.type === 'div' && Array.isArray(e.props.children) && e.props.children.includes(title))
    expect(row.props.className.split(' ')).toContain('gap-3')
    expect(title.props.className.split(' ')).toContain('min-w-0')
    const figure = row.props.children.find((c) => c && c !== title && c.type === 'div')
    expect(figure.props.className.split(' ')).toContain('shrink-0')
  })
})

// Item 4: an envelope's name left blank is never written; the stored name comes
// back in its box with a line saying it was kept.
describe('an envelope renamed to nothing', () => {
  const KEPT = 'An envelope needs a name, so “Groceries” was kept. To drop it, tap ✕.'
  it('blank or spaces, on leaving the box: nothing is written, the stored name is back, and it says so', () => {
    for (const blank of ['', '   ']) {
      const { p, savePlan, names } = editor()
      names()[0].props.onChange({ target: { value: blank } })
      names()[0].props.onBlur()
      expect(savePlan).not.toHaveBeenCalled()
      expect(names()[0].props.value).toBe('Groceries')
      expect(textOf(p.tree)).toContain(KEPT)
      // typing in the box again takes the line away; a real name is written as before
      names()[0].props.onChange({ target: { value: 'Food' } })
      expect(textOf(p.tree)).not.toContain('needs a name')
      names()[0].props.onBlur()
      expect(savePlan).toHaveBeenCalledWith({ envelopes: [{ id: 'groc', name: 'Food', pct: 30 }, ENV[1]] }, expect.objectContaining({ label: 'the name "Food"' }))
    }
  })
  it('with another box renamed: only that name is written', () => {
    const { savePlan, names } = editor()
    names()[0].props.onChange({ target: { value: '' } })
    names()[1].props.onChange({ target: { value: 'Fuel' } })
    names()[1].props.onBlur()
    expect(savePlan).toHaveBeenCalledTimes(1)
    expect(savePlan.mock.calls[0][0]).toEqual({ envelopes: [ENV[0], { id: 'gas', name: 'Fuel', pct: 10 }] })
    expect(savePlan.mock.calls[0][1].label).toBe('the name "Fuel"')
  })
  it('a delete made while a box is blank keeps the stored name in what it writes', () => {
    const { savePlanUndoable, names, crosses } = editor()
    names()[0].props.onChange({ target: { value: ' ' } })
    crosses()[1].props.onClick()
    expect(savePlanUndoable.mock.calls[0][0]).toEqual({ envelopes: [ENV[0]] })
  })
  it('Done with a box blank writes nothing and closes', () => {
    const onClose = vi.fn()
    const { p, savePlan, names } = editor({ onClose })
    names()[0].props.onChange({ target: { value: '' } })
    p.button('Done').props.onClick()
    expect(savePlan).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })
})

// Item 5: the envelope sheet's ✕ is a 44 px tap.
describe('the ✕ beside each envelope', () => {
  it('is 44 x 44 and keeps its width beside the name', () => {
    const { crosses } = editor()
    for (const x of crosses()) expect(x.props.className.split(' ')).toEqual(expect.arrayContaining(['h-11', 'w-11', 'shrink-0']))
  })
})

// The "was kept" line belongs to the sheet as it is open now, under the box it
// is about: it does not outlive the sheet, come back with an Undo, or stay
// after a refused write.
describe('the line about a name kept', () => {
  const NOTE = 'An envelope needs a name, so'
  const sheet = () => {
    const savePlan = vi.fn()
    const savePlanUndoable = vi.fn()
    let props = { open: true, onClose: () => {}, envelopes: ENV, savePlan, savePlanUndoable }
    const p = mount(EnvelopeEditor, props)
    const set = (over) => { props = { ...props, ...over }; p.rerender(props) }
    const names = () => p.all((e) => e.props && 'onBlur' in e.props)
    const crosses = () => p.all((e) => e.type === 'button' && textOf(e) === '✕')
    const blank = (i) => { names()[i].props.onChange({ target: { value: '' } }); names()[i].props.onBlur() }
    const note = () => (textOf(p.tree).match(/An envelope needs a name, so “([^”]*)” was kept/) || [])[1] ?? null
    return { p, set, names, crosses, blank, note, savePlan, savePlanUndoable }
  }
  it('is gone after the sheet is closed with Done and opened again', () => {
    const s = sheet()
    s.blank(0)
    expect(s.note()).toBe('Groceries')
    s.p.button('Done').props.onClick()
    s.set({ open: false })
    s.set({ open: true })
    expect(textOf(s.p.tree)).not.toContain(NOTE)
    expect(s.names()[0].props.value).toBe('Groceries')
  })
  it('is gone after any close, Done or not (for a box further down too)', () => {
    const s = sheet()
    s.blank(1)
    expect(s.note()).toBe('Gasoline')
    s.set({ open: false })
    s.set({ open: true })
    expect(textOf(s.p.tree)).not.toContain(NOTE)
  })
  it('goes with its envelope when that envelope is deleted, and Undo does not bring it back', () => {
    const s = sheet()
    s.blank(0)
    s.crosses()[0].props.onClick()
    expect(s.savePlanUndoable.mock.calls[0][0]).toEqual({ envelopes: [ENV[1]] })
    s.set({ envelopes: [ENV[1]] })                    // the delete as stored
    expect(textOf(s.p.tree)).not.toContain(NOTE)
    s.set({ envelopes: ENV })                         // Undo puts it back
    expect(s.names()[0].props.value).toBe('Groceries')
    expect(textOf(s.p.tree)).not.toContain(NOTE)
  })
  it('a delete of another envelope leaves it under its own box', () => {
    const s = sheet()
    s.blank(0)
    s.crosses()[1].props.onClick()
    s.set({ envelopes: [ENV[0]] })
    expect(s.note()).toBe('Groceries')
  })
  it('is not left behind by a refused write of another box', () => {
    const s = sheet()
    s.blank(0)
    s.names()[1].props.onChange({ target: { value: 'Fuel' } })
    s.names()[1].props.onBlur()
    expect(s.savePlan).toHaveBeenCalledTimes(1)
    expect(s.note()).toBe('Groceries')                // still true while the write is out
    s.savePlan.mock.calls[0][1].onRefused()
    expect(textOf(s.p.tree)).not.toContain(NOTE)
    expect(s.names()[1].props.value).toBe('Gasoline')
  })
  it('names what the box shows: the stored name as it is now', () => {
    const s = sheet()
    s.blank(0)
    s.set({ envelopes: [{ ...ENV[0], name: 'Food' }, ENV[1]] })   // renamed from elsewhere
    expect(s.note()).toBe('Food')
    expect(s.names()[0].props.value).toBe('Food')
  })
  it('no blank name is written by any of these routes', () => {
    const s = sheet()
    s.blank(0)
    s.p.button('Done').props.onClick()
    s.set({ open: false }); s.set({ open: true })
    s.blank(0)
    s.crosses()[1].props.onClick()
    for (const [plan] of [...s.savePlan.mock.calls, ...s.savePlanUndoable.mock.calls]) {
      for (const e of plan.envelopes) expect(e.name.trim()).not.toBe('')
    }
  })
})
