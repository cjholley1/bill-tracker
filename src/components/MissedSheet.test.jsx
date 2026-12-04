// The missed sheet's own Undo. No DOM in this repo, so the button's handler
// is tested through the function it runs, with DataContext's real retireUndo.
import { describe, it, expect, vi } from 'vitest'
import { writeSlots } from '../lib/offerWrite'

vi.mock('../lib/DataContext', () => ({ useData: () => ({}) }))
const { undoThenRetire } = await import('./MissedSheet.jsx')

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
