import { describe, it, expect, beforeEach } from 'vitest'
import { pastAskedOf, pastWroteOf, notePastSave, notePastWrote, _clearPastAsked } from './pastAsked'

const row = (m) => ({ id: `phone_2026-${m}`, data: { templateKey: 'phone', year: 2026, month: +m, amount: -61, paid: true } })

describe('pastAsked: what Past months must account for', () => {
  beforeEach(() => _clearPastAsked())

  it('notes a lost Save\'s rows as asked, and drops them once a Save answers written or left', () => {
    notePastSave('phone', [row('09'), row('10')], { status: 'unsure' })
    expect([...pastAskedOf('phone').keys()]).toEqual(['phone_2026-09', 'phone_2026-10'])
    notePastSave('phone', [row('09'), row('10')], { status: 'saved', written: ['phone_2026-09'], left: ['phone_2026-10'], same: [] })
    expect(pastAskedOf('phone').size).toBe(0)
  })

  it('notes the rows of a Save whose Undo did not go through, per bill, and a later Save that writes one again takes it off', () => {
    notePastWrote('phone', [row('09'), row('10')])
    expect([...pastWroteOf('phone').keys()]).toEqual(['phone_2026-09', 'phone_2026-10'])
    expect(pastWroteOf('rent').size).toBe(0)
    notePastSave('phone', [row('10')], { status: 'saved', written: ['phone_2026-10'], left: [], same: [] })
    expect([...pastWroteOf('phone').keys()]).toEqual(['phone_2026-09'])
    expect(pastWroteOf('phone').get('phone_2026-09')).toEqual(row('09').data)
  })
})
