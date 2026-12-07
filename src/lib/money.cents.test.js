// A figure typed with more than two places after the point was saved rounded
// to the cent ("4638.005" stored as 4638.01), so what was stored differed from
// what was typed and nothing said so. Every money field now flags it and saves
// nothing until it is fixed. A sum's own answer is still worked out to the cent
// and shown under the field before it is kept. Made-up household.
import { describe, it, expect } from 'vitest'
import { amountProblem, parseAmount } from './money.js'
import { planBalancesSave } from './balances.js'
import { planOneOff } from './oneOff.js'
import { planNewProperty, NEW_PROPERTY_PROBLEM } from './properties.js'
import { planMissionSave } from './writeGuards.js'

describe('more than two places after the point', () => {
  it('is flagged in a plain figure, with a $ or thousands commas', () => {
    for (const t of ['4638.005', '210.255', '$1,234.567', '0.001', '.125']) expect(amountProblem(t)).toBe('cents')
  })
  it('two places, one, none, or a sum (whose operands may have more: money.sumOperands.test.jsx), are not', () => {
    for (const t of ['4638.01', '4638.5', '4638.', '4638', '100/3', '=1200/7', '1,234.56', '=1.005+2']) expect(amountProblem(t)).toBe(null)
    expect(parseAmount('100/3')).toBe(33.33)
  })
  it('an unreadable figure is still unreadable, and a minus is still a minus where a size is asked', () => {
    expect(amountProblem('1.2.345')).toBe('unreadable')
    expect(amountProblem('-4.005')).toBe('cents')
    expect(amountProblem('-4.05')).toBe('negative')
    expect(amountProblem('-4.005', { allowNegative: true })).toBe('cents')
  })
})

describe('nothing is saved from such a figure', () => {
  const cedar = { id: 'cedar_2026-12', templateKey: 'cedar', year: 2026, month: 12, name: 'CEDAR BALANCE', type: 'Balance', amount: 4638, estimated: true }
  it('the balances sheet', () => {
    expect(planBalancesSave([cedar], { [cedar.id]: '4638.005' })).toEqual({ problems: { [cedar.id]: 'cents' }, writes: [] })
  })
  it('the one-off sheet says what is wrong', () => {
    const r = planOneOff({ kind: 'charge', name: 'Furnace filter', amount: '42.505', day: '6', category: 'Bill', paid: true }, { y: 2026, m: 12 })
    expect(r.data).toBe(null)
    expect(r.problems.amount).toBe('Cents go to two places. Check the figure.')
  })
  it('a new property\'s rent', () => {
    const r = planNewProperty({ name: 'Maple Duplex', isRental: true, rent: '1850.005', dueDay: '' }, { properties: [], templates: [], stored: true, today: { y: 2026, m: 12 } })
    expect(r.problems.rent).toBe('cents')
    expect(NEW_PROPERTY_PROBLEM.rent.cents).toBe('Cents go to two places. Check the figure.')
  })
  it('a mission\'s target', () => {
    expect(planMissionSave({ description: 'New roof', targetAmount: '9000.005', year: 2027, month: 6 }, { y: 2026, m: 12 }).problems.amount).toBe('cents')
  })
})
