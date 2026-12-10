// A swipe to scroll on the Spending Plan never moves a slider or writes a percent.
// The slider's strip is driven with pointer events as a phone sends them: a finger
// that the page takes over for a scroll gets pointercancel. Writes are counted on
// savePlan, the plan's door to the database. Made-up envelopes only.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({
  useData: () => ctx.current,
  DEFAULT_ENVELOPES: [{ id: 'food', name: 'Food', pct: 40 }, { id: 'fun', name: 'Fun', pct: 20 }],
}))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 4 }) }))

const { mount } = await import('../testing/mountForm.js')
const { Plan, PctSlider, THUMB, GRAB, SLOP, PAD, thumbCentre } = await import('./Plan.jsx')

const doc = { visibilityState: 'visible', handlers: new Set() }
beforeEach(() => {
  doc.visibilityState = 'visible'; doc.handlers.clear()
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  globalThis.document = {
    get visibilityState() { return doc.visibilityState },
    addEventListener: (k, h) => { if (k === 'visibilitychange') doc.handlers.add(h) },
    removeEventListener: (k, h) => { if (k === 'visibilitychange') doc.handlers.delete(h) },
  }
})

// An input 216 px wide from x = 20: the thumb's centre runs from 28 to 228, so 60 steps are 200 px.
// The strip around it reaches PAD px further at each end.
const LEFT = 20, WIDTH = 216
const slider = (value = 30, max = 60) => {
  const onDrag = vi.fn(), onLetGo = vi.fn(), onCancel = vi.fn()
  const p = mount(PctSlider, { value, max, onDrag, onLetGo, onCancel })
  const strip = p.find((e) => e.type === 'div' && typeof e.props.onPointerDown === 'function')
  p.find((e) => e.type === 'input').ref({ addEventListener: () => {}, focus: () => {}, getBoundingClientRect: () => ({ left: LEFT, width: WIDTH, top: 118, height: 8 }) })
  const capture = vi.fn()
  const target = { getBoundingClientRect: () => ({ left: LEFT - PAD, width: WIDTH + 2 * PAD, top: 100, height: 44 }), setPointerCapture: capture }
  const ev = (x, y, more = {}) => ({ pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: x, clientY: y, currentTarget: target, preventDefault: vi.fn(), ...more })
  // a finger: down at (x, y), then each [dx, dy] from there, then lifted ('up') or taken by the page ('cancel')
  const finger = (x, y, path, end = 'up', more = {}) => {
    strip.props.onPointerDown(ev(x, y, more))
    for (const [dx, dy] of path) strip.props.onPointerMove(ev(x + dx, y + dy, more))
    const [dx, dy] = path.at(-1) ?? [0, 0]
    if (end === 'up') strip.props.onPointerUp(ev(x + dx, y + dy, more))
    else strip.props.onPointerCancel(ev(x + dx, y + dy, more))
  }
  return { p, strip, onDrag, onLetGo, onCancel, capture, finger, ev }
}
const THUMB30 = LEFT + THUMB / 2 + 0.5 * (WIDTH - THUMB)   // 128: the thumb's centre at 30 of 60
const swipe = (dy, n, jitter = 0) => Array.from({ length: n }, (_, i) => [jitter * ((i % 2) ? 1 : -1), Math.round((dy * (i + 1)) / n)])

const ENV = [{ id: 'groc', name: 'Groceries', pct: 30 }, { id: 'gas', name: 'Gasoline', pct: 10 }, { id: 'eat', name: 'Eating Out', pct: 10 }]
const plan = (envelopes = ENV) => {
  const savePlan = vi.fn(async () => {})
  ctx.current = { templates: [], instances: [], plan: { envelopes }, savePlan, savePlanUndoable: vi.fn(), prefs: {}, contributionKeys: new Set() }
  return savePlan
}
const sliders = (p) => p.all((e) => e.type?.name === 'PctSlider')

describe('1. a swipe to scroll that starts on a slider leaves it exactly as stored', () => {
  it('on the thumb or anywhere on the track, up or down, slow or fast, taken by the page or lifted: no change, no write', () => {
    expect(THUMB30).toBe(128)
    for (const x of [THUMB30, THUMB30 - 15, THUMB30 + 15, LEFT + 10, LEFT + WIDTH - 10]) {
      for (const dy of [-260, 260]) {
        for (const n of [15, 6]) {                       // slow: many small moves; fast: a few long ones
          for (const end of ['cancel', 'up']) {
            const s = slider()
            s.finger(x, 120, swipe(dy, n, 3), end)        // a hand never moves straight: 3 px of sideways wobble
            expect([x, dy, n, end, s.onDrag.mock.calls, s.onLetGo.mock.calls.length, s.onCancel.mock.calls.length]).toEqual([x, dy, n, end, [], 0, 0])
          }
        }
      }
    }
  })
  it('a diagonal swipe on the thumb that goes further up or down than sideways is the page\'s, even past SLOP sideways and lifted', () => {
    for (const path of [[[9, 20], [12, 60], [14, 200]], [[-10, -12], [-20, -90]], [[8, 8], [30, 31]]]) {
      const s = slider()
      s.finger(THUMB30, 120, path)
      expect([path, s.onDrag.mock.calls, s.onLetGo.mock.calls.length]).toEqual([path, [], 0])
    }
  })
  it('the strip leaves up-and-down swipes to the page, and the range input underneath never takes a finger', () => {
    const s = slider()
    expect(s.strip.props.style.touchAction).toBe('pan-y')
    expect(s.p.find((e) => e.type === 'input').props.className).toMatch(/\bpointer-events-none\b/)
  })
  it('on the Plan: three sliders swiped over, page taking each finger, write nothing and show what is stored', () => {
    const savePlan = plan()
    const p = mount(Plan)
    // what a slider hands the Plan when a swipe that began as a drag is taken by the page: its figure back, then cancel
    sliders(p).forEach((sl, i) => { sl.props.onDrag(ENV[i].pct + 9); sl.props.onDrag(ENV[i].pct); sl.props.onCancel() })
    p.rerender()
    expect(sliders(p).map((sl) => sl.props.value)).toEqual([30, 10, 10])
    for (const h of doc.handlers) { doc.visibilityState = 'hidden'; h() }
    p.unmount()
    expect(savePlan).not.toHaveBeenCalled()
  })
})

describe('2. a finger on the track away from the thumb does not move the value', () => {
  it('a tap, a press, or a sideways drag that starts on the track: nothing', () => {
    for (const x of [LEFT + 10, THUMB30 - GRAB - 1, THUMB30 + GRAB + 1, LEFT + WIDTH - 10]) {
      for (const path of [[], [[0, 0]], [[20, 0], [60, 0]], [[-40, 2], [-80, 3]]]) {
        const s = slider()
        s.finger(x, 120, path)
        expect([x, s.onDrag.mock.calls, s.onLetGo.mock.calls.length]).toEqual([x, [], 0])
      }
    }
  })
  it('a tap on the thumb itself, or a wobble shorter than SLOP, is not a change either', () => {
    expect(SLOP).toBe(8)
    for (const path of [[], [[3, 1], [-4, 2], [7, 0]]]) {
      const s = slider()
      s.finger(THUMB30, 120, path)
      expect([s.onDrag.mock.calls, s.onLetGo.mock.calls.length]).toEqual([[], 0])
    }
  })
})

describe('3. a deliberate sideways drag of the thumb works as before', () => {
  it('the value follows the finger from where it was, and lifting it is one let-go', () => {
    const s = slider()
    s.finger(THUMB30, 120, [[4, 0], [10, 1], [30, 2], [60, 3]])
    // 10 px is 3 steps of 60 over 200 px: 33; 30 px is 9 (39); 60 px is 18 (48)
    expect(s.onDrag.mock.calls.map(([v]) => v)).toEqual([33, 39, 48])
    expect(s.onLetGo).toHaveBeenCalledTimes(1)
    expect(s.onCancel).not.toHaveBeenCalled()
    expect(s.capture).toHaveBeenCalledWith(7)              // the strip keeps the finger once it is a drag
  })
  it('a finger that takes the thumb off its centre moves it from where it was, not to under the finger', () => {
    const s = slider()
    s.finger(THUMB30 + 15, 120, [[10, 0], [30, 0]])        // 15 px right of centre: 10 px is 33, 30 px is 39 (not 41 and 44)
    expect(s.onDrag.mock.calls.map(([v]) => v)).toEqual([33, 39])
  })
  it('leftwards, and past either end, it stops at 0 and at the top', () => {
    const left = slider(); left.finger(THUMB30, 120, [[-20, 0], [-150, 0]])
    expect(left.onDrag.mock.calls.map(([v]) => v)).toEqual([24, 0])
    const right = slider(); right.finger(THUMB30, 120, [[150, 0]])
    expect(right.onDrag.mock.calls.map(([v]) => v)).toEqual([60])
  })
  it('on the Plan: one write on let go, the same label and the same refused-write handling as before', () => {
    const savePlan = plan()
    const p = mount(Plan)
    for (const v of [33, 39, 48]) sliders(p)[0].props.onDrag(v)
    expect(savePlan).not.toHaveBeenCalled()
    sliders(p)[0].props.onLetGo()
    expect(savePlan).toHaveBeenCalledTimes(1)
    expect(savePlan).toHaveBeenCalledWith({ envelopes: [{ ...ENV[0], pct: 48 }, ENV[1], ENV[2]] }, { label: 'Groceries at 48%', onRefused: expect.any(Function) })
    savePlan.mock.calls[0][1].onRefused()
    p.rerender()
    expect(sliders(p)[0].props.value).toBe(30)            // refused: the stored figure is back on screen
  })
})

describe('4. a drag the page takes over puts the value back and writes nothing', () => {
  it('a sideways drag on the thumb, then cancelled: its figure goes back to where it started, and onCancel', () => {
    const s = slider()
    s.finger(THUMB30, 120, [[30, 0], [60, 4]], 'cancel')
    expect(s.onDrag.mock.calls.map(([v]) => v)).toEqual([39, 48, 30])
    expect(s.onCancel).toHaveBeenCalledTimes(1)
    expect(s.onLetGo).not.toHaveBeenCalled()
  })
  it('a drag that turns into a scroll (the page then takes the finger): back, no let-go', () => {
    const s = slider()
    s.finger(THUMB30, 120, [[12, 2], [14, 60], [15, 180]], 'cancel')
    expect(s.onDrag.mock.calls.at(-1)).toEqual([30])
    expect([s.onCancel.mock.calls.length, s.onLetGo.mock.calls.length]).toEqual([1, 0])
  })
  it('on the Plan: a cancelled drag writes nothing, now or when the screen or the app goes away', () => {
    const savePlan = plan()
    const p = mount(Plan)
    sliders(p)[1].props.onDrag(25); sliders(p)[1].props.onDrag(10); sliders(p)[1].props.onCancel()
    p.rerender()
    expect(sliders(p)[1].props.value).toBe(10)
    for (const h of doc.handlers) { doc.visibilityState = 'hidden'; h() }
    // nothing of the cancelled drag is kept: a change made elsewhere shows at once
    ctx.current = { ...ctx.current, plan: { envelopes: [ENV[0], { ...ENV[1], pct: 25 }, ENV[2]] } }
    p.rerender()
    expect(sliders(p)[1].props.value).toBe(25)
    p.unmount()
    expect(savePlan).not.toHaveBeenCalled()
  })
  it('on the Plan: cancelled while an earlier write is still on its way, that figure stays and nothing more is written', () => {
    const savePlan = plan()
    const p = mount(Plan)
    sliders(p)[1].props.onDrag(12); sliders(p)[1].props.onLetGo()
    expect(savePlan).toHaveBeenCalledTimes(1)
    p.rerender()                                           // the stored list still says 10
    sliders(p)[1].props.onDrag(20); sliders(p)[1].props.onDrag(12); sliders(p)[1].props.onCancel()
    p.rerender()
    expect(sliders(p)[1].props.value).toBe(12)
    p.unmount()
    expect(savePlan).toHaveBeenCalledTimes(1)
  })
})

describe('5. still easy to grab, and the keyboard and a mouse still work', () => {
  it('the strip is 44 px tall, and a finger up to 22 px either side of the thumb\'s centre takes it', () => {
    const s = slider()
    expect(s.strip.props.className).toMatch(/\bh-11\b/)     // 2.75rem: 44 px
    expect(GRAB).toBe(22)
    for (const [off, takes] of [[-22, true], [22, true], [-23, false], [23, false]]) {
      const t = slider()
      t.finger(THUMB30 + off, 120, [[30, 0]])
      expect([off, t.onLetGo.mock.calls.length]).toEqual([off, takes ? 1 : 0])
    }
    expect(thumbCentre(0, 60, LEFT, WIDTH)).toBe(28)
    expect(thumbCentre(60, 60, LEFT, WIDTH)).toBe(228)
  })
  it('the keyboard: each arrow step is the input\'s onChange, then its own change event (the write), as before', () => {
    const s = slider()
    const input = s.p.find((e) => e.type === 'input')
    const heard = {}
    input.ref({ addEventListener: (k, h) => { heard[k] = h } })
    input.props.onChange({ target: { value: '31' } })
    expect(s.onDrag).toHaveBeenCalledWith(31)
    heard.change()
    expect(s.onLetGo).toHaveBeenCalledTimes(1)
    expect([input.props.type, input.props.min, input.props.max, input.props.step, input.props.value]).toEqual(['range', '0', 60, '1', 30])
  })
  it('a mouse: pressed on the thumb it drags from there; pressed on the track it jumps there; letting go is the write', () => {
    const mouse = { pointerType: 'mouse' }
    const thumb = slider()
    thumb.finger(THUMB30, 120, [[30, 0]], 'up', mouse)
    expect([thumb.onDrag.mock.calls.map(([v]) => v), thumb.onLetGo.mock.calls.length]).toEqual([[39], 1])
    const track = slider()
    track.finger(LEFT + THUMB / 2 + 50, 120, [[10, 0]], 'up', mouse)   // 50 px in: 15, then 10 px more: 18
    expect([track.onDrag.mock.calls.map(([v]) => v), track.onLetGo.mock.calls.length]).toEqual([[15, 18], 1])
    const click = slider()
    click.finger(LEFT + THUMB / 2 + 200, 120, [], 'up', mouse)
    expect([click.onDrag.mock.calls.map(([v]) => v), click.onLetGo.mock.calls.length]).toEqual([[60], 1])
    const right = slider()
    right.finger(LEFT + 30, 120, [[40, 0]], 'up', { ...mouse, button: 2 })
    expect([right.onDrag.mock.calls, right.onLetGo.mock.calls.length]).toEqual([[], 0])
  })
  it('a second finger while one is down is ignored', () => {
    const s = slider()
    const second = { pointerId: 8, isPrimary: false }
    s.strip.props.onPointerDown(s.ev(THUMB30, 120))
    s.strip.props.onPointerDown(s.ev(THUMB30, 120, second))
    s.strip.props.onPointerMove(s.ev(THUMB30 + 60, 120, second))
    s.strip.props.onPointerUp(s.ev(THUMB30 + 60, 120, second))
    expect([s.onDrag.mock.calls, s.onLetGo.mock.calls.length]).toEqual([[], 0])
  })
  it('a second finger lifted, or taken by the page, does not end the first finger\'s drag', () => {
    for (const end of ['onPointerUp', 'onPointerCancel']) {
      const s = slider()
      const second = { pointerId: 8, isPrimary: false }
      s.strip.props.onPointerDown(s.ev(THUMB30, 120))
      s.strip.props.onPointerMove(s.ev(THUMB30 + 30, 120))
      s.strip.props.onPointerDown(s.ev(LEFT + 10, 140, second))
      s.strip.props[end](s.ev(LEFT + 10, 140, second))
      expect([end, s.onLetGo.mock.calls.length, s.onCancel.mock.calls.length]).toEqual([end, 0, 0])
      s.strip.props.onPointerMove(s.ev(THUMB30 + 60, 120))
      s.strip.props.onPointerUp(s.ev(THUMB30 + 60, 120))
      expect([end, s.onDrag.mock.calls.map(([v]) => v), s.onLetGo.mock.calls.length, s.onCancel.mock.calls.length]).toEqual([end, [39, 48], 1, 0])
    }
  })
  it('a mouse press takes the pointer at once, so a drag let go away from the slider still ends there', () => {
    const s = slider()
    s.strip.props.onPointerDown(s.ev(THUMB30, 120, { pointerType: 'mouse', pointerId: 1 }))
    expect(s.capture).toHaveBeenCalledWith(1)
  })
})

describe('7. the thumb is as easy to grab at the ends of the range', () => {
  it('the strip reaches PAD px past each end of the input, so a finger 22 px either side of the thumb at 0 or at the top lands on it', () => {
    expect(PAD).toBe(GRAB - THUMB / 2)                        // 14
    const { marginInline, paddingInline } = slider().strip.props.style
    expect([marginInline, paddingInline]).toEqual([-PAD, PAD])   // 14 px out at each side, and the input back where it was
    for (const [value, centre] of [[0, LEFT + THUMB / 2], [60, LEFT + WIDTH - THUMB / 2]]) {
      for (const off of [-GRAB, GRAB]) {
        const s = slider(value)
        const x = centre + off
        expect(x).toBeGreaterThanOrEqual(LEFT - PAD); expect(x).toBeLessThanOrEqual(LEFT + WIDTH + PAD)
        s.finger(x, 120, [[off < 0 ? 30 : -30, 0]])
        expect([value, off, s.onLetGo.mock.calls.length, s.onDrag.mock.calls.length > 0]).toEqual([value, off, 1, true])
      }
    }
  })
  it('the strip answers taps itself (an :active style), so Chrome does not hand a finger at its right end to the percent button beside it', () => {
    expect(slider().strip.props.className).toMatch(/(^| )active:cursor-grabbing( |$)/)
  })
  it('the thumb is placed on the input, not on the wider strip', () => {
    const s = slider(0)
    s.finger(LEFT + THUMB / 2 + 23, 120, [[30, 0]])            // 23 px right of the thumb at 0: the track
    expect(s.onDrag).not.toHaveBeenCalled()
  })
  it("on the Plan the space beside each strip holds its reach: the card's 16 px padding on the left, a 16 px gap before the percent", () => {
    plan()
    const p = mount(Plan)
    const rows = p.all((e) => e.type === 'div' && Array.isArray(e.props.children) && e.props.children.some((c) => c?.type === PctSlider))
    expect(rows.map((r) => /(^| )gap-4( |$)/.test(r.props.className))).toEqual([true, true, true])
  })
})

describe('8. a figure the finger has not let go of is never written', () => {
  const hide = () => { doc.visibilityState = 'hidden'; for (const h of [...doc.handlers]) h() }
  it('the app left mid-drag ends the drag as the page taking it does: its figure back, onCancel, and no let-go when the finger or a cancel comes after', () => {
    for (const after of ['onPointerUp', 'onPointerCancel', 'onPointerMove']) {
      doc.visibilityState = 'visible'
      const s = slider()
      s.strip.props.onPointerDown(s.ev(THUMB30, 120))
      s.strip.props.onPointerMove(s.ev(THUMB30 + 60, 120))
      hide()
      expect([after, s.onDrag.mock.calls.map(([v]) => v), s.onCancel.mock.calls.length]).toEqual([after, [48, 30], 1])
      s.strip.props[after](s.ev(THUMB30 + 70, 120))
      expect([after, s.onDrag.mock.calls.length, s.onCancel.mock.calls.length, s.onLetGo.mock.calls.length]).toEqual([after, 2, 1, 0])
    }
  })
  it('the page taking the finger first, then the app left: one cancel, nothing more', () => {
    const s = slider()
    s.finger(THUMB30, 120, [[60, 0]], 'cancel')
    hide()
    expect([s.onDrag.mock.calls.map(([v]) => v), s.onCancel.mock.calls.length, s.onLetGo.mock.calls.length]).toEqual([[48, 30], 1, 0])
  })
  it('the app left with no drag under way, or a finger only resting on the thumb: nothing', () => {
    const idle = slider(); hide()
    const resting = slider(); resting.strip.props.onPointerDown(resting.ev(THUMB30, 120)); hide()
    for (const s of [idle, resting]) expect([s.onDrag.mock.calls.length, s.onCancel.mock.calls.length, s.onLetGo.mock.calls.length]).toEqual([0, 0, 0])
    doc.visibilityState = 'visible'
    resting.strip.props.onPointerMove(resting.ev(THUMB30 + 60, 120))   // that press is over: moving now drags nothing
    expect(resting.onDrag).not.toHaveBeenCalled()
  })
  it('the slider leaving the screen mid-drag: onCancel, no let-go, and it stops listening for the app being left', () => {
    const s = slider()
    s.strip.props.onPointerDown(s.ev(THUMB30, 120))
    s.strip.props.onPointerMove(s.ev(THUMB30 + 60, 120))
    expect(doc.handlers.size).toBe(1)
    s.p.unmount()
    expect([s.onCancel.mock.calls.length, s.onLetGo.mock.calls.length, doc.handlers.size]).toEqual([1, 0, 0])
  })
  it('a drag let go still writes once, and the app left after that writes nothing more', () => {
    const s = slider()
    s.finger(THUMB30, 120, [[60, 0]])
    hide()
    expect([s.onLetGo.mock.calls.length, s.onCancel.mock.calls.length]).toEqual([1, 0])
  })
})

describe('9. every press ends, so the slider always takes the next one', () => {
  it('lifting ends the press: moves, a lift or a cancel with that pointer afterwards do nothing, and the next drag works', () => {
    for (const more of [{}, { pointerType: 'mouse' }]) {
      const s = slider()
      s.finger(THUMB30, 120, [[30, 0]], 'up', more)
      s.strip.props.onPointerMove(s.ev(THUMB30 + 90, 120, more))       // a mouse hovering on after release
      s.strip.props.onPointerCancel(s.ev(THUMB30 + 90, 120, more))
      s.strip.props.onPointerUp(s.ev(THUMB30 + 90, 120, more))
      expect([more, s.onDrag.mock.calls.map(([v]) => v), s.onLetGo.mock.calls.length, s.onCancel.mock.calls.length]).toEqual([more, [39], 1, 0])
      s.finger(THUMB30, 120, [[-30, 0]], 'up', { ...more, pointerId: 9 })
      expect([more, s.onDrag.mock.calls.map(([v]) => v), s.onLetGo.mock.calls.length]).toEqual([more, [39, 21], 2])
    }
  })
  it('a press whose finger never came up does not hold the slider: the next finger on the thumb ends it as a cancel and drags', () => {
    const s = slider()
    s.strip.props.onPointerDown(s.ev(THUMB30, 120))
    s.strip.props.onPointerMove(s.ev(THUMB30 + 30, 120))        // no up, no cancel ever comes
    s.p.rerender({ value: 39, max: 60, onDrag: s.onDrag, onLetGo: s.onLetGo, onCancel: s.onCancel })                    // 39 on screen
    const THUMB39 = thumbCentre(39, 60, LEFT, WIDTH)
    s.finger(THUMB39, 120, [[-60, 0]], 'up', { pointerId: 9 })   // a new touch on the thumb where it is shown
    // the old press put back (30) and cancelled; the new drag from 39, 60 px left: 21; lifted: one let-go
    expect([s.onDrag.mock.calls.map(([v]) => v), s.onCancel.mock.calls.length, s.onLetGo.mock.calls.length]).toEqual([[39, 30, 21], 1, 1])
    // the same, but the new drag is taken by the page: the figure goes back to 30, where the stuck press began, not 39
    const c = slider()
    c.strip.props.onPointerDown(c.ev(THUMB30, 120))
    c.strip.props.onPointerMove(c.ev(THUMB30 + 30, 120))
    c.p.rerender({ value: 39, max: 60, onDrag: c.onDrag, onLetGo: c.onLetGo, onCancel: c.onCancel })
    c.finger(THUMB39, 120, [[-60, 0]], 'cancel', { pointerId: 9 })
    expect([c.onDrag.mock.calls.map(([v]) => v), c.onCancel.mock.calls.length, c.onLetGo.mock.calls.length]).toEqual([[39, 30, 21, 30], 2, 0])
    const tap = slider()
    tap.strip.props.onPointerDown(tap.ev(THUMB30, 120))          // only resting, and never lifted
    tap.finger(THUMB30, 120, [[30, 0]], 'up', { pointerId: 9 })
    expect([tap.onDrag.mock.calls.map(([v]) => v), tap.onCancel.mock.calls.length, tap.onLetGo.mock.calls.length]).toEqual([[39], 0, 1])
  })
})

describe('6. nothing stored changes shape', () => {
  it('a deliberate change writes the same list, field and label as before; the Plan hands every slider onCancel', () => {
    const savePlan = plan()
    const p = mount(Plan)
    expect(sliders(p).map((sl) => typeof sl.props.onCancel)).toEqual(['function', 'function', 'function'])
    sliders(p)[2].props.onDrag(14); sliders(p)[2].props.onLetGo()
    expect(savePlan.mock.calls).toEqual([[{ envelopes: [ENV[0], ENV[1], { id: 'eat', name: 'Eating Out', pct: 14 }] }, { label: 'Eating Out at 14%', onRefused: expect.any(Function) }]])
    expect(Object.keys(savePlan.mock.calls[0][0])).toEqual(['envelopes'])
  })
})
