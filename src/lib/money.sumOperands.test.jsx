// The more-than-two-places flag is for a plain figure: one typed that way would be
// stored different from what was typed. In a sum an operand may carry any number of
// places (a price times a tax rate, a share, a rate as a divisor); the answer is
// worked out to the cent, shown under the field, and that is what Save stores.
// Made-up household and figures.
import { describe, it, expect, vi } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const { mount, textOf } = await import('../testing/mountForm.js')
const { amountProblem, parseAmount } = await import('./money.js')
const { AmountEditor, SumAnswer } = await import('../components/ui.jsx')
const { planBalancesSave } = await import('./balances.js')
const { planOneOff } = await import('./oneOff.js')
const { planNewProperty } = await import('./properties.js')
const { planMissionSave } = await import('./writeGuards.js')

const SUMS = { '100*1.0625': 106.25, '250*0.333': 83.25, '1200/3.125': 384, '100 × 1.0625': 106.25, '1200 ÷ 3.125': 384, '=1.005+2': 3.01, '(4.005)+1': 5.01, '100/3': 33.33 }
const PLAIN = ['4638.005', '$1,234.567', '.125', '0.001', '-4.005', '− 4.005', '+4.005', '(4.005)', '=4.005', '= (4.005)', '-(4.005)', '  =4.005 ']

describe('places after the point', () => {
  it('a sum is never flagged for them, whatever its operands carry; its answer is to the cent', () => {
    for (const [t, v] of Object.entries(SUMS)) {
      expect(amountProblem(t), t).toBe(null)
      expect(parseAmount(t), t).toBe(v)
    }
  })
  it('a plain figure with three or more places is still flagged, however it is written', () => {
    for (const t of PLAIN) expect(amountProblem(t, { allowNegative: true }), t).toBe('cents')
    expect(amountProblem('-4.005')).toBe('cents')
  })
  it('a sum is still read in full: text it cannot read is still unreadable', () => {
    expect(amountProblem('100*1.06.25')).toBe('unreadable')
    expect(amountProblem('100*')).toBe('unreadable')
  })
})

describe('the field', () => {
  const field = (text) => {
    const m = mount(AmountEditor, { value: '', onCommit: vi.fn() })
    m.find((e) => e.type === 'input').props.onChange({ target: { value: text } })
    const alert = m.all((e) => e.type === 'p' && e.props.role === 'alert').map(textOf)
    // the answer line is AmountEditor's SumAnswer child, drawn here
    const answer = m.all((e) => e.type === SumAnswer).map((e) => mount(SumAnswer, e.props).tree).filter(Boolean).map(textOf)
    return { alert, answer }
  }
  it('shows the answer a sum comes to, to the cent, and no flag', () => {
    expect(field('100/3')).toEqual({ alert: [], answer: ['= $33.33'] })
    expect(field('100*1.0625')).toEqual({ alert: [], answer: ['= $106.25'] })
    expect(field('250*0.333')).toEqual({ alert: [], answer: ['= $83.25'] })
  })
  it('a plain figure with three places is flagged and shows no answer', () => {
    expect(field('4638.005')).toEqual({ alert: ['Cents go to two places. Check the figure.'], answer: [] })
    expect(field('=4.005')).toEqual({ alert: ['Cents go to two places. Check the figure.'], answer: [] })
  })
})

describe('what Save stores is the answer shown', () => {
  it('the balances sheet', () => {
    const cedar = { id: 'cedar_2026-12', templateKey: 'cedar', year: 2026, month: 12, name: 'CEDAR BALANCE', type: 'Balance', amount: 4638, estimated: true }
    expect(planBalancesSave([cedar], { [cedar.id]: '4000*1.0625' }).writes).toEqual([{ id: cedar.id, patch: { amount: 4250, estimated: false, userOverride: true } }])
  })
  it('a one-off', () => {
    const r = planOneOff({ kind: 'charge', name: 'Furnace filter', amount: '40*1.0625', day: '6', category: 'Bill', paid: true }, { y: 2026, m: 12 })
    expect(r.problems).toEqual({})
    expect(Math.abs(r.data.amount)).toBe(42.5)
  })
  it('a new property\'s rent and a mission\'s target', () => {
    const p = planNewProperty({ name: 'Maple Duplex', isRental: true, rent: '1800*1.0275', dueDay: '' }, { properties: [], templates: [], stored: [], today: { y: 2026, m: 12 } })
    expect(p.problems).toBeUndefined()
    expect(p.bill.data.amount).toBe(1849.5)
    const ms = planMissionSave({ description: 'New roof', targetAmount: '1200/3.125', year: 2027, month: 6 }, { y: 2026, m: 12 })
    expect(ms.problems?.amount).toBeUndefined()
    expect(ms.fields.targetAmount).toBe(384)
  })
})
