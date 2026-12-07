// An existing property's sheet: its money figures behave as a money field does in the
// rest of the app. A sum can be typed (the sum keys show for it), its answer to the cent
// is shown under the field and is what Save and Mark sold store; a plain figure with
// more than two places after the point is flagged and refused, never stored rounded.
// A figure as stored is shown as stored and is never flagged or rewritten while nobody
// types in it. The interest rate reads as it always has (the management fee, now a
// percentage of the rent, is Properties.feePct.test.jsx).
// Made-up household and figures.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { PropertySheet } = await import('./Properties.jsx')
const { Field, SumAnswer } = await import('../components/ui.jsx')
const { plainNumber } = await import('../lib/money.js')
const { _clearDrafts } = await import('../lib/drafts.js')

const HARBOR = { id: 'harbor-flat', name: 'Harbor Flat', isRental: true, interestRate: 5.875, rentAmount: 1650, managementFee: 132,
  maintenanceReserve: 120, purchasePrice: 215000, estValue: 248500.125, mortgageBalance: 171234.56, cashInvested: 43000, notes: '' }
const MONEY = [['rentAmount', 'Rent /mo'], ['maintenanceReserve', 'Maint. reserve /mo'], ['purchasePrice', 'Purchase price'],
  ['estValue', 'Est. current value'], ['mortgageBalance', 'Mortgage balance'], ['cashInvested', 'Cash invested']]
const KEPT = [['interestRate', 'Interest rate %']]
const onClose = vi.fn()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 6, 12))
  onClose.mockClear()
  ctx.current = { properties: [HARBOR], instances: [], templates: [], saveProperty: vi.fn(), markPropertySold: vi.fn() }
})
// Each opening starts clean: a sheet left with typing in it here keeps that typing as a draft.
const sheet = (p = HARBOR) => { _clearDrafts(); return mount(PropertySheet, { p, onClose }) }
const fieldOf = (s, label) => s.find((e) => e.type === Field && e.props.label === label)
const input = (s, label) => [fieldOf(s, label).props.children].flat(Infinity).find((c) => c && c.props && 'onChange' in c.props)
const type = (s, label, value) => input(s, label).props.onChange({ target: { value } })
const under = (s, label) => {
  const kids = [fieldOf(s, label).props.children].flat(Infinity).filter((c) => c && c.props)
  const answer = kids.find((c) => c.type === SumAnswer)
  return [kids.filter((c) => c.type === 'p').map((c) => textOf(c)).join(' '), answer ? renderToStaticMarkup(answer).replace(/<[^>]+>/g, '') : ''].join(' ').trim()
}
const CENTS = 'Cents go to two places. Check the figure.'
const markSold = (s) => { s.button('Sold this property?').props.onClick(); s.button('Mark sold').props.onClick() }

describe('the six money figures', () => {
  it('each opts into the sum keys; the fee percentage and the rate do not', () => {
    const s = sheet()
    for (const [, label] of MONEY) expect(input(s, label).props['data-sum'], label).toBe('')
    for (const label of ['Mgmt fee %', 'Interest rate %']) expect(input(s, label).props['data-sum'], label).toBeUndefined()
  })
  it('a sum shows its answer to the cent under the field, and Save stores that answer', () => {
    const s = sheet()
    type(s, 'Rent /mo', '1650+75.5')
    expect(under(s, 'Rent /mo')).toBe('= $1,725.50')
    type(s, 'Cash invested', '=43000+2*1250')
    expect(under(s, 'Cash invested')).toBe('= $45,500.00')
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).toHaveBeenCalledWith('harbor-flat', { rentAmount: 1725.5, cashInvested: 45500 })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('a sum\'s operands may carry any places; its answer is stored to the cent', () => {
    for (const [k, label] of MONEY) {
      const s = sheet()
      type(s, label, '3*33.333')
      expect(under(s, label), label).toBe('= $100.00')
      s.button('Save').props.onClick()
      expect(ctx.current.saveProperty, label).toHaveBeenLastCalledWith('harbor-flat', { [k]: 100 })
    }
  })
  it('a plain figure with three places is flagged under its field and refused by Save and Mark sold', () => {
    for (const [, label] of MONEY) {
      const s = sheet()
      type(s, label, '1725.505')
      expect(under(s, label), label).toBe(CENTS)
      expect(input(s, label).props['aria-invalid'], label).toBe(true)
      s.button('Save').props.onClick()
      markSold(s)
      expect(ctx.current.saveProperty, label).not.toHaveBeenCalled()
      expect(ctx.current.markPropertySold, label).not.toHaveBeenCalled()
      expect(onClose, label).not.toHaveBeenCalled()
      type(s, label, '1725.50')
      expect(under(s, label), label).toBe('')
    }
  })
  it('text that is not a figure or a sum is refused as before', () => {
    const s = sheet()
    type(s, 'Purchase price', '215000 12')
    expect(under(s, 'Purchase price')).toBe('Not understood. Check the figure.')
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).not.toHaveBeenCalled()
  })
  it('Mark sold stores a sum\'s answer with the sale, in one write', () => {
    const s = sheet()
    type(s, 'Mortgage balance', '171234.56-1234.56')
    markSold(s)
    expect(ctx.current.markPropertySold).toHaveBeenCalledTimes(1)
    expect(ctx.current.markPropertySold.mock.calls[0][2]).toEqual({ mortgageBalance: 170000 })
    expect(ctx.current.saveProperty).not.toHaveBeenCalled()
  })
  it('the reserve refuses a minus sign, typed or worked out; the others take it as before', () => {
    for (const v of ['-50', '-$1', '-50+10', '20-45']) {
      const s = sheet()
      type(s, 'Maint. reserve /mo', v)
      expect(under(s, 'Maint. reserve /mo'), v).toBe('A cost: type it without a minus sign.')
      s.button('Save').props.onClick()
      expect(ctx.current.saveProperty, v).not.toHaveBeenCalled()
    }
    const s = sheet()
    type(s, 'Cash invested', '20-45')
    expect(under(s, 'Cash invested')).toBe('= -$25.00')
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).toHaveBeenCalledWith('harbor-flat', { cashInvested: -25 })
  })
})

describe('a figure as stored, while nobody types in it', () => {
  const STORED = { ...HARBOR, rentAmount: 1650.125, maintenanceReserve: 120.4567, purchasePrice: '215000.505', estValue: 248500.125 }
  it('opens showing exactly what is stored, with no flag and no answer line', () => {
    const s = sheet(STORED)
    expect(String(input(s, 'Rent /mo').props.value)).toBe('1650.125')
    expect(String(input(s, 'Maint. reserve /mo').props.value)).toBe('120.4567')
    expect(String(input(s, 'Purchase price').props.value)).toBe('215000.505')
    for (const [, label] of MONEY) {
      expect(input(s, label).props['aria-invalid'], label).toBeUndefined()
      expect(under(s, label), label).toBe('')
    }
  })
  it('Save with nothing changed writes nothing; a change elsewhere writes only that', () => {
    const s = sheet(STORED)
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
    const t = sheet(STORED)
    type(t, 'Notes', 'Roof checked')
    type(t, 'Cash invested', '43000+500')
    t.button('Save').props.onClick()
    expect(ctx.current.saveProperty).toHaveBeenCalledWith('harbor-flat', { cashInvested: 43500, notes: 'Roof checked' })
  })
  it('Mark sold with nothing else changed writes no figure', () => {
    const s = sheet(STORED)
    markSold(s)
    expect(ctx.current.markPropertySold.mock.calls[0][2]).toEqual({})
  })
  it('typed back as it opened, it is still not flagged or written; typed anew with three places, it is', () => {
    const s = sheet(STORED)
    type(s, 'Rent /mo', '1650.12')
    type(s, 'Rent /mo', '1650.125')
    expect(under(s, 'Rent /mo')).toBe('')
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).not.toHaveBeenCalled()
    const t = sheet(STORED)
    type(t, 'Rent /mo', '1650.135')
    expect(under(t, 'Rent /mo')).toBe(CENTS)
  })
})

describe('what every money figure took before, it still takes and stores the same', () => {
  for (const v of ['1725', '1,725', '$1,725.50', '1725.5', '.5', '0', '-200', '- 200', '$ 1725', '1725%', '1,725.00']) {
    it(`"${v}"`, () => {
      for (const [k, label] of MONEY) {
        if (k === 'maintenanceReserve' && plainNumber(v) < 0) continue
        ctx.current.saveProperty = vi.fn()
        const s = sheet()
        type(s, label, v)
        expect(under(s, label), `${label} ${v}`).toBe('')
        s.button('Save').props.onClick()
        const want = plainNumber(v)
        const cur = HARBOR[k]
        if (want === cur) expect(ctx.current.saveProperty, `${label} ${v}`).not.toHaveBeenCalled()
        else expect(ctx.current.saveProperty, `${label} ${v}`).toHaveBeenCalledWith('harbor-flat', { [k]: want })
      }
    })
  }
})

describe('the rate, left as it was', () => {
  // [typed, stored or refused] as on b830899: plain figures only, any places, no sums.
  const CASES = [['4.125', 4.125], ['120.555', 120.555], ['$1,200', 1200], ['12%', 12], ['.5', 0.5], ['', null],
    ['100+20', 'refused'], ['=120', 'refused'], ['(50)', 'refused'], ['12abc', 'refused']]
  for (const [k, label] of KEPT) {
    it(`${label}: same reading, same refusals, nothing under it but a refusal`, () => {
      for (const [v, want] of CASES) {
        ctx.current.saveProperty = vi.fn()
        const s = sheet()
        type(s, label, v)
        s.button('Save').props.onClick()
        if (want === 'refused') {
          expect(ctx.current.saveProperty, `${label} ${v}`).not.toHaveBeenCalled()
          expect(under(s, label), `${label} ${v}`).toBe('Not understood. Check the figure.')
        } else {
          expect(under(s, label), `${label} ${v}`).toBe('')
          expect(ctx.current.saveProperty, `${label} ${v}`).toHaveBeenCalledWith('harbor-flat', { [k]: want })
        }
      }
    })
  }
  it('a stored three-place rate opens as stored and is not flagged', () => {
    const s = sheet({ ...HARBOR, interestRate: 6.125 })
    expect(String(input(s, 'Interest rate %').props.value)).toBe('6.125')
    expect(under(s, 'Interest rate %')).toBe('')
  })
  it('a rate stored as text reads as it did: Save stores the figure it reads, as on b830899', () => {
    const s = sheet({ ...HARBOR, interestRate: '5.875%' })
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).toHaveBeenCalledWith('harbor-flat', { interestRate: 5.875 })
  })
  it('the rate takes a minus as it did (it is not a cost)', () => {
    const s = sheet()
    type(s, 'Interest rate %', '-0.5')
    s.button('Save').props.onClick()
    expect(ctx.current.saveProperty).toHaveBeenCalledWith('harbor-flat', { interestRate: -0.5 })
  })
})
