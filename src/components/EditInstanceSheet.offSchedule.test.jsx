// The row sheet of a row off its bill's schedule (lib/offSchedule): what it says,
// and the remove button, offered only for an unpaid one in this month or later.
// Made-up household.
import { describe, it, expect, vi } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
vi.mock('../lib/dates', async (orig) => ({ ...(await orig()), todayParts: () => ({ y: 2026, m: 12, day: 4 }) }))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { EditInstanceSheet } = await import('./EditInstanceSheet.jsx')
const { withSchedule } = await import('../lib/offSchedule.js')

const ins = { key: 'ins', name: 'Meadow Home Insurance', category: 'Bill', type: 'Expense', active: true, amount: -624,
  frequency: 'semiannual', nextDue: { year: 2027, month: 4 }, dueDay: 5 }
const row = (y, m, extra = {}) => ({ id: `ins_${y}-${String(m).padStart(2, '0')}`, templateKey: 'ins', year: y, month: m, seq: 1,
  name: ins.name, category: 'Bill', type: 'Expense', amount: -624, paid: false, userOverride: false, dueDay: 5, notes: '', ...extra })
const read = (r) => { const { rows, aside } = withSchedule([r], [ins]); return aside[0] ?? rows[0] }
const open = (inst, t = ins, { instances = [], offSchedule = [] } = {}) => {
  const onClose = vi.fn()
  ctx.current = { instances, offSchedule, templateFor: () => t, updateInstance: vi.fn(), deleteInstance: vi.fn(), addAdhoc: vi.fn() }
  return { s: mount(EditInstanceSheet, { inst, onClose }), onClose }
}
const REMOVE = 'Not on this bill\'s schedule. Remove this entry'
const removeBtn = (s) => s.all((e) => e.props?.children === REMOVE)[0]

describe('a row off schedule, opened', () => {
  it('this month, untouched: says it is not counted and what Paid does, and offers Remove', () => {
    const r = read(row(2026, 12))
    const { s, onClose } = open(r)
    const text = textOf(s.tree)
    expect(text).toContain('Meadow Home Insurance is due every 6 months, next in April 2027. December 2026 is not on its schedule.')
    expect(text).toContain('it is not counted: not due, late or missed, and not in Out or Left to pay.')
    expect(text).toContain('the next due month moves to June 2027.')
    const b = removeBtn(s)
    expect(b).toBeTruthy()
    expect(ctx.current.deleteInstance).not.toHaveBeenCalled()
    b.props.onClick()
    expect(ctx.current.deleteInstance).toHaveBeenCalledWith(r)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('a later month: Remove is offered', () => {
    expect(removeBtn(open(read(row(2027, 1))).s)).toBeTruthy()
  })
  it('a past month: it says the same, and offers Remove too, so a row left there always has a way out', () => {
    const r = read(row(2026, 11))
    const { s, onClose } = open(r)
    expect(textOf(s.tree)).toContain('November 2026 is not on its schedule.')
    removeBtn(s).props.onClick()
    expect(ctx.current.deleteInstance).toHaveBeenCalledWith(r)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('a past row un-paid by hand (counted, and on the missed list) can be removed', () => {
    expect(removeBtn(open(read(row(2026, 9, { userOverride: true }))).s)).toBeTruthy()
  })
  it('a typed row off schedule: says it is counted, and may be removed', () => {
    const r = read(row(2026, 12, { amount: -50, userOverride: true }))
    const { s } = open(r)
    expect(textOf(s.tree)).toContain('This entry holds a figure, mark or note you entered, so it is counted like any other entry.')
    expect(removeBtn(s)).toBeTruthy()
  })
  it('a paid row, and a row on schedule: no words, no Remove (as before)', () => {
    for (const r of [read(row(2026, 12, { paid: true, userOverride: true })), read(row(2026, 10)), read(row(2027, 4))]) {
      const { s } = open(r)
      expect(textOf(s.tree)).not.toContain('not on its schedule')
      expect(removeBtn(s)).toBeUndefined()
    }
  })
  it('a dormant bill keeps its own button, and only that one', () => {
    const asleep = { ...ins, active: false }
    const { s } = open(row(2026, 12), asleep)
    expect(textOf(s.tree)).toContain("This bill is dormant. Remove this month's entry")
    expect(removeBtn(s)).toBeUndefined()
  })
})

describe('before Paid is pressed, the sheet says which other entries change sides', () => {
  const water = { key: 'water', name: 'Brookside Water', category: 'Bill', type: 'Expense', active: true, amount: -92,
    frequency: 'quarterly', nextDue: { year: 2027, month: 2 }, dueDay: 2 }
  const wrow = (y, m, extra = {}) => ({ ...row(y, m, extra), id: `water_${y}-${String(m).padStart(2, '0')}`, templateKey: 'water', name: water.name, amount: -92 })
  const household = (stored, t) => withSchedule(stored, [t])
  const sheetFor = (id, stored, t) => {
    const { rows, aside } = household(stored, t)
    const inst = [...rows, ...aside].find((r) => r.id === id)
    return open(inst, t, { instances: rows, offSchedule: aside }).s
  }
  it('names the months that would stop and start being counted, by month', () => {
    const s = sheetFor('water_2026-12', [wrow(2026, 12), wrow(2026, 11), wrow(2026, 9)], water)
    expect(textOf(s.tree)).toContain("Turning on Paid also changes which of this bill's other entries count: November 2026 would stop being counted; September 2026 would start being counted.")
  })
  it('says when none would', () => {
    const s = sheetFor('water_2026-12', [wrow(2026, 12), wrow(2026, 11, { paid: true })], water)
    expect(textOf(s.tree)).toContain('Turning on Paid changes no other entry of this bill: each stays counted or not, as now.')
  })
  it('the stale annual bill: names the owed November as passed, and that paying December stops counting it', () => {
    const stale = { ...ins, key: 'stale', name: 'Harbor Storage', frequency: 'annual', nextDue: { year: 2026, month: 11 } }
    const srow = (y, m, extra = {}) => ({ ...row(y, m, extra), id: `stale_${y}-${String(m).padStart(2, '0')}`, templateKey: 'stale', name: stale.name })
    const text = textOf(sheetFor('stale_2026-12', [srow(2026, 12), srow(2026, 11)], stale).tree)
    expect(text).toContain('Its next due month on record, November 2026, has passed with nothing marked paid.')
    expect(text).toContain("Turning on Paid also changes which of this bill's other entries count: November 2026 would stop being counted.")
    expect(text).not.toMatch(/Nothing is owed|next in November 2027/)
  })
  it('a row on schedule, where nothing would change, says nothing new (as before)', () => {
    const s = sheetFor('water_2026-11', [wrow(2026, 11), wrow(2026, 8)], water)
    expect(textOf(s.tree)).not.toContain('Turning on Paid')
  })
  it('a paid row says nothing about it', () => {
    const s = sheetFor('water_2026-12', [wrow(2026, 12, { paid: true, userOverride: true }), wrow(2026, 11)], water)
    expect(textOf(s.tree)).not.toContain('Turning on Paid')
  })
})

describe('round 2: a row that is not off schedule itself but whose Paid flips others', () => {
  it('an extra charge in December (not marked off schedule) still says what Paid changes', () => {
    const water = { key: 'water', name: 'Brookside Water', category: 'Bill', type: 'Expense', active: true, amount: -92,
      frequency: 'quarterly', nextDue: { year: 2027, month: 2 }, dueDay: 2 }
    const w = (y, m, extra = {}) => ({ ...row(y, m, extra), id: `water_${y}-${String(m).padStart(2, '0')}`, templateKey: 'water', name: water.name, amount: -92 })
    const extra = { ...w(2026, 12), id: 'water_2026-12_x2026121', adhoc: true }
    const { rows, aside } = withSchedule([extra, w(2026, 11), w(2026, 9)], [water])
    const inst = rows.find((r) => r.id === extra.id)
    expect(inst.offSchedule).toBeUndefined()
    const { s } = open(inst, water, { instances: rows, offSchedule: aside })
    expect(textOf(s.tree)).toContain("Turning on Paid also changes which of this bill's other entries count: November 2026 would stop being counted; September 2026 would start being counted.")
  })
})
