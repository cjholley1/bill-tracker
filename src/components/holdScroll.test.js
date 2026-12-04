import { describe, it, expect } from 'vitest'
import { holdScroll } from './ui'

// The scroll lock shared by stacked sheets: the missed-bills sheet with a
// bill's sheet opened over it.
describe('the page stays still while any sheet is open', () => {
  it('closing the top sheet keeps the page still while the one under it is open', () => {
    const body = { overflow: '' }
    const missed = holdScroll(body)
    const bill = holdScroll(body)
    expect(body.overflow).toBe('hidden')
    bill()
    expect(body.overflow).toBe('hidden')
    missed()
    expect(body.overflow).toBe('')
  })
  it('closing them in the other order works the same', () => {
    const body = { overflow: '' }
    const missed = holdScroll(body)
    const bill = holdScroll(body)
    missed()
    expect(body.overflow).toBe('hidden')
    bill()
    expect(body.overflow).toBe('')
  })
  it('a release that runs twice counts once, so it cannot free the page under another sheet', () => {
    const body = { overflow: '' }
    const missed = holdScroll(body)
    const bill = holdScroll(body)
    bill()
    bill()
    expect(body.overflow).toBe('hidden')
    missed()
    expect(body.overflow).toBe('')
  })
})
