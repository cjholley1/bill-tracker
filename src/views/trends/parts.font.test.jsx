// textWidth in a browser: it measures with a canvas, at the size it is asked for, in the page's own
// font. Here the canvas is a stand-in whose measure depends on the font last set on it, so a width
// measured at the wrong size (or at whatever size was set before) reads wrong. Made-up text only.
import { describe, it, expect, vi, afterEach } from 'vitest'

const saved = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle }
afterEach(() => {
  globalThis.document = saved.document
  globalThis.getComputedStyle = saved.getComputedStyle
  vi.resetModules()
})

// half an em per character, at the size in the font last set ("10px Testface" measures at 10)
function standInPage() {
  const ctx2d = {
    font: '',
    measureText(s) {
      const m = /^(\d+)px Testface$/.exec(this.font)
      if (!m) throw new Error(`measured in font "${this.font}"`)
      return { width: s.length * Number(m[1]) * 0.5 }
    },
  }
  globalThis.document = { createElement: (tag) => ({ getContext: (kind) => (tag === 'canvas' && kind === '2d' ? ctx2d : null) }), body: {} }
  globalThis.getComputedStyle = () => ({ fontFamily: 'Testface' })
  return ctx2d
}

describe('textWidth, where a canvas can measure', () => {
  // (a fresh copy of parts.jsx is loaded for the stand-in canvas: most of this test's time, and some
  // seconds when the machine is busy, so it gets the same 60 s as the property tests)
  it('measures each text at the size asked for, in the page\'s font, whatever size was measured before', { timeout: 60_000 }, async () => {
    const ctx2d = standInPage()
    vi.resetModules()
    const { textWidth } = await import('./parts.jsx')
    expect(textWidth('-$2.15k', 10)).toBe(35)
    expect(ctx2d.font).toBe('10px Testface')
    expect(textWidth('-$2.15k')).toBe(38.5) // 11 px when no size is given
    expect(textWidth('-$2.15k', 10)).toBe(35)
    expect(textWidth('12 months', 22)).toBe(99)
    expect(ctx2d.font).toBe('22px Testface')
  })
})
