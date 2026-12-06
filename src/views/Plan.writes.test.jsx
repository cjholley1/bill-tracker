// The Spending Plan writes once per finished change: a slider when it is let go,
// a rename when it is finished. A stored percent above the slider's usual top
// shows as what it is. Writes are counted on savePlan and savePlanUndoable, the
// plan's doors to the database; neither is waited for, and a refusal comes back
// through the onRefused each write hands over.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({
  useData: () => ctx.current,
  DEFAULT_ENVELOPES: [{ id: 'food', name: 'Food', pct: 40 }, { id: 'fun', name: 'Fun', pct: 20 }],
}))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 4 }) }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { Plan, EnvelopeEditor } = await import('./Plan.jsx')

const store = new Map()
const doc = { visibilityState: 'visible', handlers: new Set() }
beforeEach(() => {
  store.clear()
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  doc.visibilityState = 'visible'; doc.handlers.clear()
  globalThis.document = {
    get visibilityState() { return doc.visibilityState },
    addEventListener: (k, h) => { if (k === 'visibilitychange') doc.handlers.add(h) },
    removeEventListener: (k, h) => { if (k === 'visibilitychange') doc.handlers.delete(h) },
  }
})

const ENV = [{ id: 'groc', name: 'Groceries', pct: 30 }, { id: 'gas', name: 'Gasoline', pct: 10 }]
const plan = (envelopes = ENV) => {
  const savePlan = vi.fn(async () => {})
  const savePlanUndoable = vi.fn()
  ctx.current = { templates: [], instances: [], plan: { envelopes }, savePlan, savePlanUndoable, prefs: {}, contributionKeys: new Set() }
  return savePlan
}
const sliders = (p) => p.all((e) => e.type?.name === 'PctSlider')

describe('a slider writes once, when it is let go', () => {
  it('a drag from 30 to 27 and back up to 45 is no write until let go, then one', () => {
    const savePlan = plan()
    const p = mount(Plan)
    for (const v of [29, 28, 27, 30, 35, 40, 45]) sliders(p)[0].props.onDrag(v)
    expect(savePlan).not.toHaveBeenCalled()
    expect(sliders(p)[0].props.value).toBe(45)
    expect(p.all((e) => e.type?.name === 'PctTap')[0].props.value).toBe(45)
    sliders(p)[0].props.onLetGo()
    expect(savePlan).toHaveBeenCalledTimes(1)
    expect(savePlan).toHaveBeenCalledWith({ envelopes: [{ id: 'groc', name: 'Groceries', pct: 45 }, ENV[1]] }, { label: 'Groceries at 45%', onRefused: expect.any(Function) })
    sliders(p)[0].props.onLetGo()                      // a second release event writes nothing more
    expect(savePlan).toHaveBeenCalledTimes(1)
  })
  it('the held figure stays until the stored list says the same', () => {
    plan()
    const p = mount(Plan)
    sliders(p)[1].props.onDrag(12); sliders(p)[1].props.onLetGo()
    p.rerender()
    expect(sliders(p)[1].props.value).toBe(12)            // not yet stored: still 12, not 10
    ctx.current = { ...ctx.current, plan: { envelopes: [ENV[0], { ...ENV[1], pct: 12 }] } }
    p.rerender()
    expect(sliders(p)[1].props.value).toBe(12)
  })
  it('once the stored list says the same, the held figure lets go: a later change from elsewhere shows', () => {
    plan()
    const p = mount(Plan)
    sliders(p)[1].props.onDrag(12); sliders(p)[1].props.onLetGo()
    ctx.current = { ...ctx.current, plan: { envelopes: [ENV[0], { ...ENV[1], pct: 12 }] } }; p.rerender()
    expect(sliders(p)[1].props.value).toBe(12)
    ctx.current = { ...ctx.current, plan: { envelopes: [ENV[0], { ...ENV[1], pct: 25 }] } }; p.rerender()
    expect(sliders(p)[1].props.value).toBe(25)
  })
  it('a fresh copy of the list arriving before the write lands does not jump the slider back', () => {
    plan()
    const p = mount(Plan)
    sliders(p)[1].props.onDrag(12); sliders(p)[1].props.onLetGo()
    ctx.current = { ...ctx.current, plan: { envelopes: ENV.map((e) => ({ ...e })) } }   // same figures, new list
    p.rerender()
    expect(sliders(p)[1].props.value).toBe(12)
  })
  it('let go where it started: no write', () => {
    const savePlan = plan()
    const p = mount(Plan)
    sliders(p)[0].props.onDrag(31); sliders(p)[0].props.onDrag(30); sliders(p)[0].props.onLetGo()
    expect(savePlan).not.toHaveBeenCalled()
    expect(sliders(p)[0].props.value).toBe(30)
  })
  it('leaving the screen with a slider held keeps what it was set to', () => {
    const savePlan = plan()
    const p = mount(Plan)
    sliders(p)[0].props.onDrag(22)
    p.unmount()
    expect(savePlan).toHaveBeenCalledTimes(1)
    expect(savePlan.mock.calls[0][0].envelopes[0].pct).toBe(22)
  })
  it('the phone leaving the app with a slider held keeps what it was set to, once', () => {
    const savePlan = plan()
    const p = mount(Plan)
    sliders(p)[0].props.onDrag(22)
    doc.visibilityState = 'hidden'
    for (const h of [...doc.handlers]) h()
    expect(savePlan).toHaveBeenCalledTimes(1)
    expect(savePlan.mock.calls[0][0].envelopes[0].pct).toBe(22)
    doc.visibilityState = 'visible'
    sliders(p)[0].props.onDrag(25)
    for (const h of [...doc.handlers]) h()                // coming back writes nothing
    expect(savePlan).toHaveBeenCalledTimes(1)
    p.unmount()
    expect(savePlan).toHaveBeenCalledTimes(2)
    expect(doc.handlers.size).toBe(0)
  })
  it('the write is not waited for, and a refused one puts the stored figure back on screen', () => {
    const savePlan = plan()
    savePlan.mockImplementation(() => undefined)
    const p = mount(Plan)
    sliders(p)[0].props.onDrag(50); sliders(p)[0].props.onLetGo()
    expect(sliders(p)[0].props.value).toBe(50)
    savePlan.mock.calls[0][1].onRefused(Object.assign(new Error('no'), { code: 'permission-denied' }))
    expect(sliders(p)[0].props.value).toBe(30)
  })
  it('a refusal of an earlier figure leaves a newer one on screen', () => {
    const savePlan = plan()
    const p = mount(Plan)
    sliders(p)[0].props.onDrag(50); sliders(p)[0].props.onLetGo()
    sliders(p)[0].props.onDrag(55)
    savePlan.mock.calls[0][1].onRefused(new Error('no'))
    expect(sliders(p)[0].props.value).toBe(55)
    sliders(p)[0].props.onLetGo()
    savePlan.mock.calls[0][1].onRefused(new Error('no'))
    expect(sliders(p)[0].props.value).toBe(55)
    savePlan.mock.calls[1][1].onRefused(new Error('no'))
    expect(sliders(p)[0].props.value).toBe(30)
  })
})

describe('a stored percent above 60 shows as what it is', () => {
  it('the slider reaches it, and its figure says it', () => {
    plan([{ id: 'groc', name: 'Groceries', pct: 75 }, { id: 'gas', name: 'Gasoline', pct: 10 }])
    const p = mount(Plan)
    expect(sliders(p).map((s) => [s.props.value, s.props.max])).toEqual([[75, 75], [10, 60]])
    expect(p.all((e) => e.type?.name === 'PctTap').map((t) => t.props.value)).toEqual([75, 10])
  })
})

describe('a rename writes once, when it is finished', () => {
  const editor = () => {
    const savePlan = vi.fn(async () => {})
    const onClose = vi.fn()
    const savePlanUndoable = vi.fn()
    const p = mount(EnvelopeEditor, { open: true, onClose, envelopes: ENV, savePlan, savePlanUndoable })
    const box = (i) => p.all((e) => e.props && 'onBlur' in e.props)[i]
    const typeIn = (i, word) => { for (let k = 1; k <= word.length; k++) box(i).props.onChange({ target: { value: word.slice(0, k) } }) }
    return { p, savePlan, savePlanUndoable, onClose, box, typeIn }
  }
  it('typing is no write; leaving the box is one', () => {
    const { savePlan, box, typeIn } = editor()
    typeIn(0, 'Food shop')
    expect(savePlan).not.toHaveBeenCalled()
    expect(box(0).props.value).toBe('Food shop')
    box(0).props.onBlur()
    expect(savePlan).toHaveBeenCalledTimes(1)
    expect(savePlan).toHaveBeenCalledWith({ envelopes: [{ id: 'groc', name: 'Food shop', pct: 30 }, ENV[1]] }, { label: 'the name "Food shop"', onRefused: expect.any(Function) })
    box(0).props.onBlur()
    expect(savePlan).toHaveBeenCalledTimes(1)
  })
  it('Enter leaves the box', () => {
    const { box } = editor()
    const blur = vi.fn()
    box(0).props.onKeyDown({ key: 'Enter', currentTarget: { blur } })
    box(0).props.onKeyDown({ key: 'a', currentTarget: { blur } })
    expect(blur).toHaveBeenCalledTimes(1)
  })
  it('Done, or closing the sheet any other way, writes what was typed', () => {
    const { p, savePlan, onClose, typeIn } = editor()
    typeIn(1, 'Fuel')
    p.button('Done').props.onClick()
    expect(savePlan).toHaveBeenCalledTimes(1)
    expect(savePlan.mock.calls[0][0].envelopes[1].name).toBe('Fuel')
    expect(onClose).toHaveBeenCalledTimes(1)
    const sheet = p.find((e) => e.props?.title === 'Edit envelopes')
    typeIn(1, 'Fuel up'); sheet.props.onClose()
    expect(savePlan).toHaveBeenCalledTimes(2)
  })
  it('leaving the screen, or the phone leaving the app, keeps what was typed', () => {
    const a = editor()
    a.typeIn(0, 'Shop')
    a.p.unmount()
    expect(a.savePlan).toHaveBeenCalledTimes(1)
    const b = editor()
    b.typeIn(0, 'Market')
    doc.visibilityState = 'hidden'
    for (const h of doc.handlers) h()
    expect(b.savePlan).toHaveBeenCalledTimes(1)
    expect(b.savePlan.mock.calls[0][0].envelopes[0].name).toBe('Market')
  })
  it('deleting another envelope while a name is typed writes both in one write', () => {
    const { p, savePlan, savePlanUndoable, typeIn } = editor()
    typeIn(0, 'Food')
    p.all((e) => e.type === 'button' && textOf(e) === '✕')[1].props.onClick()
    expect(savePlan).not.toHaveBeenCalled()
    expect(savePlanUndoable).toHaveBeenCalledTimes(1)
    expect(savePlanUndoable.mock.calls[0][0]).toEqual({ envelopes: [{ id: 'groc', name: 'Food', pct: 30 }] })
    p.unmount()                                        // the name went with the delete: nothing left to write
    expect(savePlan).not.toHaveBeenCalled()
  })
  it('a refused rename shows the stored name again, unless it was typed again since', () => {
    const { savePlan, box, typeIn } = editor()
    typeIn(0, 'Food'); box(0).props.onBlur()
    typeIn(1, 'Fuel'); box(1).props.onBlur()
    typeIn(1, 'Fuel up')
    savePlan.mock.calls[0][1].onRefused(new Error('no'))
    savePlan.mock.calls[1][1].onRefused(new Error('no'))
    expect(box(0).props.value).toBe('Groceries')
    expect(box(1).props.value).toBe('Fuel up')
  })
  it('a refused rename leaves a name finished in a later write on screen', () => {
    const { savePlan, box, typeIn } = editor()
    typeIn(0, 'Food'); box(0).props.onBlur()
    typeIn(1, 'Fuel'); box(1).props.onBlur()
    savePlan.mock.calls[0][1].onRefused(new Error('no'))
    expect(box(0).props.value).toBe('Groceries')
    expect(box(1).props.value).toBe('Fuel')
  })
  it('two names finished at once are one write, named as names', () => {
    const { p, savePlan, typeIn } = editor()
    typeIn(0, 'Food'); typeIn(1, 'Fuel')
    p.button('Done').props.onClick()
    expect(savePlan).toHaveBeenCalledTimes(1)
    expect(savePlan.mock.calls[0][1].label).toBe('the envelope names')
  })
  it('a name typed back to what is stored writes nothing', () => {
    const { savePlan, box, typeIn } = editor()
    typeIn(0, 'Groceries')
    box(0).props.onBlur()
    expect(savePlan).not.toHaveBeenCalled()
  })
})

describe('the slider listens for the release itself', () => {
  it('its own change event (fired once when let go) is the write; onChange during the drag is not', async () => {
    const { PctSlider } = await import('./Plan.jsx')
    const onDrag = vi.fn(), onLetGo = vi.fn()
    const p = mount(PctSlider, { value: 30, max: 60, onDrag, onLetGo })
    const input = p.find((e) => e.type === 'input')
    const heard = {}
    input.ref({ addEventListener: (k, h) => { heard[k] = h } })
    expect(Object.keys(heard)).toEqual(['change'])
    input.props.onChange({ target: { value: '31' } })
    expect(onDrag).toHaveBeenCalledWith(31)
    expect(onLetGo).not.toHaveBeenCalled()
    heard.change()
    expect(onLetGo).toHaveBeenCalledTimes(1)
    input.ref(null)                                    // taken off screen: nothing to do
  })
})

describe('an add carries a typed name', () => {
  it('a name typed, then Add: one write with both', () => {
    const savePlan = vi.fn(async () => {})
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const p = mount(EnvelopeEditor, { open: true, onClose: () => {}, envelopes: ENV, savePlan, savePlanUndoable: vi.fn() })
    p.all((e) => e.props && 'onBlur' in e.props)[0].props.onChange({ target: { value: 'Food' } })
    p.find((e) => e.props?.placeholder === 'e.g. Kids activities').props.onChange({ target: { value: 'Pets' } })
    p.button('Add').props.onClick()
    expect(savePlan).toHaveBeenCalledTimes(1)
    expect(savePlan).toHaveBeenCalledWith({ envelopes: [{ id: 'groc', name: 'Food', pct: 30 }, ENV[1], { id: 'pets-500', name: 'Pets', pct: 5 }] }, { label: 'the new envelope "Pets"', onRefused: expect.any(Function) })
    savePlan.mock.calls[0][1].onRefused(new Error('no'))
    expect(p.all((e) => e.props && 'onBlur' in e.props)[0].props.value).toBe('Groceries')
    Math.random.mockRestore()
  })
})
