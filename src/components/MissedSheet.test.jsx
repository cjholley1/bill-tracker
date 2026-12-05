// The missed sheet's own Undo. No DOM in this repo, so the button's handler
// is tested through the function it runs, with DataContext's real retireUndo.
import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { writeSlots } from '../lib/offerWrite'

vi.mock('../lib/DataContext', () => ({ useData: () => ({ instances: [], setPaid: () => {}, undoAction: null, retireUndo: () => {} }) }))
const { undoThenRetire, MissedSheet } = await import('./MissedSheet.jsx')

const screen = () => {
  const s = { undo: null }
  s.slots = writeSlots((v) => { s.undo = typeof v === 'function' ? v(s.undo) : v }, () => {})
  return s
}

describe('the missed sheet\'s Undo', () => {
  it('undoes its change, then retires that change\'s Undo', async () => {
    const s = screen()
    const undo = vi.fn(async () => {})
    const mine = { label: 'Marked paid: Car Loan', undo }
    s.undo = mine
    await undoThenRetire(mine, s.slots.retireUndo)
    expect(undo).toHaveBeenCalledOnce()
    expect(s.undo).toBe(null)
  })
  it('never clears a newer change\'s Undo, even one made while its undo was on its way', async () => {
    const s = screen()
    const newer = { label: 'Marked paid: Lake Cabin Propane', undo: async () => {} }
    const mine = { label: 'Marked paid: Car Loan', undo: async () => { s.undo = newer } }
    s.undo = mine
    await undoThenRetire(mine, s.slots.retireUndo)
    expect(s.undo).toBe(newer)
  })
  it('an undo that fails retires nothing, so it can be tried again', async () => {
    const s = screen()
    const mine = { label: 'Marked paid: Car Loan', undo: async () => { throw new Error('offline') } }
    s.undo = mine
    await expect(undoThenRetire(mine, s.slots.retireUndo)).rejects.toThrow('offline')
    expect(s.undo).toBe(mine)
  })
})

describe("the missed sheet's footer", () => {
  it("reaches the sheet's bottom edge past the safe-area inset, so no row shows under Done", () => {
    const html = renderToString(<MissedSheet ids={[]} today={{ y: 2026, m: 12, day: 4 }} onClose={() => {}} onEdit={() => {}} onOpenMonth={() => {}} />).replace(/<!-- -->/g, '')
    // The same footer as the Matrix sheet: it sticks below the sheet's bottom padding
    // (20px plus the inset) and pads itself by as much.
    expect(html).toMatch(/<div style="bottom:calc\(-1 \* \(20px \+ env\(safe-area-inset-bottom\)\)\);margin-bottom:calc\(-1 \* \(20px \+ env\(safe-area-inset-bottom\)\)\);padding-bottom:calc\(20px \+ env\(safe-area-inset-bottom\)\)" class="sticky -mx-5 [^"]*"><button[^>]*>Done<\/button><\/div>/)
  })
})
