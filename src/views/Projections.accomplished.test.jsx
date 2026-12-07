// "Mission accomplished" on a mission's sheet: who gets it, what one tap hands
// to saveMission, that unsaved typing is discarded exactly as Drop discards it, the
// way back for an achieved mission whose month has not passed, and its touch size. Every sentence
// the sheet says about an achieved mission is checked against the buttons it
// then shows. Made-up household; today is 6 December 2026.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { _clearDrafts, _draftKeys } = await import('../lib/drafts.js')
const { AmountEditor } = await import('../components/ui.jsx')
const { DraftBack } = await import('../components/DraftBack.jsx')
const { MissionSheet } = await import('./Projections.jsx')

const TODAY = { y: 2026, m: 12, day: 6 }
const FENCE = { id: 'elm-fence', description: 'Elm Street fence', targetAmount: 3000, targetDate: { year: 2027, month: 3 }, checked: true, status: 'active', resolvedAt: null }
const DONE = 'Mission accomplished'
const BACK = 'Put this mission back in play'

beforeEach(() => {
  _clearDrafts()
  globalThis.document = { body: { style: {} }, activeElement: null }
  ctx.current = { addMission: vi.fn(), saveMission: vi.fn(), deleteMission: vi.fn() }
})
const open = (g) => {
  const onClose = vi.fn()
  const s = mount(MissionSheet, { g, open: false, onClose, today: TODAY })
  const has = (text) => s.all((e) => typeof e.props?.onClick === 'function' && textOf(e).trim() === text).length === 1
  return { s, onClose, has, words: () => textOf(s.tree) }
}

describe('who gets the button', () => {
  it('an active mission, ticked or not, with no status stored, or lapsed', () => {
    for (const g of [FENCE, { ...FENCE, checked: false }, { ...FENCE, status: undefined },
      { ...FENCE, status: 'lapsed', checked: false, targetDate: { year: 2026, month: 10 } }]) {
      expect(open(g).has(DONE)).toBe(true)
    }
  })
  it('not an achieved or a dropped mission, and not a new one', () => {
    expect(open({ ...FENCE, status: 'achieved', checked: false }).has(DONE)).toBe(false)
    expect(open({ ...FENCE, status: 'abandoned', checked: false }).has(DONE)).toBe(false)
    const s = mount(MissionSheet, { g: null, open: true, onClose: vi.fn(), today: TODAY })
    expect(textOf(s.tree)).not.toContain(DONE)
  })
  it('is the first control in the sheet, above the name', () => {
    const { s } = open(FENCE)
    const controls = s.all((e) => typeof e.props?.onClick === 'function' || typeof e.props?.onChange === 'function')
    expect(textOf(controls[0])).toBe(DONE)
  })
})

describe('one tap', () => {
  it('hands saveMission the settlement\'s three fields, closes, and a second tap writes nothing', () => {
    const { s, onClose } = open(FENCE)
    const before = Date.now()
    s.button(DONE).props.onClick()
    expect(ctx.current.saveMission).toHaveBeenCalledTimes(1)
    const [g, fields] = ctx.current.saveMission.mock.calls[0]
    expect(g).toBe(FENCE)
    expect(Object.keys(fields)).toEqual(['checked', 'status', 'resolvedAt'])
    expect(fields).toMatchObject({ checked: false, status: 'achieved' })
    expect(fields.resolvedAt).toBeGreaterThanOrEqual(before)
    expect(fields.resolvedAt).toBeLessThanOrEqual(Date.now())
    expect(onClose).toHaveBeenCalledTimes(1)
    s.button(DONE).props.onClick()
    expect(ctx.current.saveMission).toHaveBeenCalledTimes(1)
  })
  // Drop, like Save and Cancel, ends the sheet's draft: typing not yet saved is
  // neither written nor kept, and a draft kept from an earlier visit is gone.
  const after = (label, earlier) => {
    _clearDrafts()
    ctx.current.saveMission.mockClear()
    const props = { g: FENCE, open: false, onClose: vi.fn(), today: TODAY }
    const s = mount(MissionSheet, props)
    s.find((e) => e.type === AmountEditor).props.onType('3250')
    let shown = null
    if (earlier) {
      s.rerender({ ...props, g: null })                 // left by back: the typing is kept
      s.rerender(props)
      shown = s.find((e) => e.type === DraftBack).props.show
    }
    s.button(label).props.onClick()
    s.rerender({ ...props, g: null })
    return { shown, keys: _draftKeys(), wrote: ctx.current.saveMission.mock.calls.map(([, f]) => Object.keys(f)) }
  }
  it('typing not yet saved is treated as Drop treats it: not written, not kept', () => {
    const drop = after('Drop this mission', false), done = after(DONE, false)
    expect(drop.keys).toEqual([])
    expect(done.keys).toEqual(drop.keys)
    expect(done.wrote).toEqual([['checked', 'status', 'resolvedAt']])
    expect(drop.wrote).toEqual([['status', 'checked', 'resolvedAt']])
  })
  it('a draft kept from an earlier visit goes as it goes with Drop', () => {
    const drop = after('Drop this mission', true), done = after(DONE, true)
    expect(drop.shown).toBe('back')
    expect(done.shown).toBe('back')
    expect(drop.keys).toEqual([])
    expect(done.keys).toEqual(drop.keys)
    expect(done.wrote).toEqual([['checked', 'status', 'resolvedAt']])
  })
})

describe('the way back, and what the sheet says about an achieved mission', () => {
  const achieved = (targetDate) => ({ ...FENCE, targetDate, status: 'achieved', checked: false, resolvedAt: 5 })
  it('month not passed (a later month, this month, or none): Put back in play is there, and the sheet says so', () => {
    for (const td of [{ year: 2027, month: 3 }, { year: 2026, month: 12 }, null]) {
      const { s, has, words, onClose } = open(achieved(td))
      expect(has(BACK)).toBe(true)
      expect(has(DONE)).toBe(false)
      expect(words()).toContain('Put it back in play above, or move the date forward to run it again.')
      s.button(BACK).props.onClick()
      expect(ctx.current.saveMission).toHaveBeenLastCalledWith(achieved(td), { status: 'active', checked: true, resolvedAt: null })
      expect(onClose).toHaveBeenCalled()
      ctx.current.saveMission.mockClear()
    }
  })
  it('month passed: no button, and the sheet says only what it does (move the date forward)', () => {
    const { has, words } = open(achieved({ year: 2026, month: 11 }))
    expect(has(BACK)).toBe(false)
    expect(has(DONE)).toBe(false)
    expect(words()).toContain('Move the date forward to run it again.')
    expect(words()).not.toContain('Put it back in play')
  })
})

// The button is a touch target, so it must stay at least 44 px tall (the
// minimum tap size in Apple's guidelines and WCAG 2.5.5). There is no layout
// in these tests, so its height is worked out from its own Tailwind classes at
// the default scale: 4 px a spacing step, the line height of its text size, a
// plain border 1 px a side. A class that changes height but cannot be read
// here fails the test instead of being guessed at.
const TEXT_LINE = { 'text-xs': 16, 'text-sm': 20, 'text-base': 24, 'text-lg': 28, 'text-xl': 28, 'text-2xl': 32 }
const step = (v) => { const m = /^(\d+(?:\.\d+)?)$/.exec(v); if (m) return Number(m[1]) * 4; const px = /^\[(\d+(?:\.\d+)?)px\]$/.exec(v); if (px) return Number(px[1]); return null }
function touchHeight(className) {
  let line = null, leading = null, top = 0, bottom = 0, border = 0, minH = 0, fixed = null
  for (const c of className.split(/\s+/).filter(Boolean)) {
    if (c.includes(':')) continue // a state (active:, hover:) or a breakpoint: not the resting size on a phone
    let m
    const need = (v) => { if (v == null) throw new Error(`cannot read the height class "${c}"`); return v }
    if (c in TEXT_LINE) line = TEXT_LINE[c]
    else if ((m = /^leading-(.+)$/.exec(c))) leading = need(step(m[1]))
    else if ((m = /^p-(.+)$/.exec(c))) top = bottom = need(step(m[1]))
    else if ((m = /^py-(.+)$/.exec(c))) top = bottom = need(step(m[1]))
    else if ((m = /^pt-(.+)$/.exec(c))) top = need(step(m[1]))
    else if ((m = /^pb-(.+)$/.exec(c))) bottom = need(step(m[1]))
    else if (c === 'border' || c === 'border-y') border = 1
    else if ((m = /^border(?:-y)?-(\d+)$/.exec(c))) border = Number(m[1])
    else if ((m = /^min-h-(.+)$/.exec(c))) minH = need(step(m[1]))
    else if ((m = /^h-(.+)$/.exec(c))) fixed = need(step(m[1]))
    else if (/^(max-h-|text-\d)/.test(c)) throw new Error(`cannot read the height class "${c}"`)
  }
  if (fixed != null) return fixed
  if (line == null && leading == null) throw new Error('no text size, so no line height to work from')
  return Math.max(minH, top + (leading ?? line) + bottom + 2 * border)
}

describe('the button is easy to hit', () => {
  it('works heights out as the browser does at the default scale', () => {
    expect(touchHeight('border px-4 py-3 text-base')).toBe(50) // 12 + 24 + 12 + 2: drawn 49 to 50 px in the 412 pictures
    expect(touchHeight('border px-4 py-1 text-base')).toBe(34)
    expect(touchHeight('py-1 text-sm min-h-11')).toBe(44)
    expect(touchHeight('h-8 py-3 text-base')).toBe(32)
    expect(() => touchHeight('py-3 leading-none text-base')).toThrow(/cannot read/)
  })
  it('is at least 44 px tall, a full touch target', () => {
    const { s } = open(FENCE)
    expect(touchHeight(s.button(DONE).props.className)).toBeGreaterThanOrEqual(44)
  })
})
