import { describe, it, expect } from 'vitest'
import { estimateDrift, carriedBySize } from './savingsEstimates'
import { transferKeys } from './savings'

// A made-up household; money into savings is stored as a negative transfer.
const T = (key, type, extra = {}) => ({ key, name: key.toUpperCase(), type, category: type, active: true, frequency: 'monthly', amount: 0, ...extra })
const templates = [
  T('sav', 'Balance', { accountKind: 'savings' }), T('chk', 'Balance', { accountKind: 'checking' }),
  T('line', 'Transfer'), T('save', 'Transfer', { amount: -500, savingsContribution: true }),
]
let n = 0
const r = (key, y, m, amount, extra = {}) => ({ id: `${key}_${y}-${m}-${n++}`, templateKey: key, year: y, month: m, amount, ...extra })

// October recorded at 20,000. October ticked 500 in and 1,000 back out.
// November and December were opened before a balance was typed, under the old
// rule: 20,000 + 1,500 = 21,500, then carried on. The new rule gives 19,500.
const old = () => [
  r('sav', 2026, 10, 20000),
  r('save', 2026, 10, -500, { paid: true }), r('line', 2026, 10, 1000, { paid: true }),
  r('sav', 2026, 11, 21500, { estimated: true }),
  r('sav', 2026, 12, 21500, { estimated: true }),
]

describe('estimated savings balances already stored', () => {
  it('the old carry was every ticked transfer by its size', () => {
    expect(carriedBySize(old(), transferKeys(templates), 2026, 10)).toBe(1500)
  })

  it('finds the estimates the change of rule makes wrong, and only by month', () => {
    const [a] = estimateDrift(templates, old())
    expect(a).toEqual({ account: 'savings account 1', estimates: 2, matches: [], ruleChange: ['NOV 26', 'DEC 26'], otherwise: [], notCarried: [] })
  })

  it('an estimate built only from money put in is the same under both rules', () => {
    const rows = [r('sav', 2026, 10, 20000), r('save', 2026, 10, -500, { paid: true }), r('sav', 2026, 11, 20500, { estimated: true })]
    expect(estimateDrift(templates, rows)[0]).toMatchObject({ estimates: 1, matches: ['NOV 26'], ruleChange: [] })
  })

  it('a recorded balance stops the chain, and one written under the new rule matches', () => {
    const rows = [...old(), r('sav', 2027, 1, 19000), r('line', 2027, 1, 300, { paid: true }), r('sav', 2027, 2, 18700, { estimated: true })]
    expect(estimateDrift(templates, rows)[0]).toMatchObject({ estimates: 3, ruleChange: ['NOV 26', 'DEC 26'], matches: ['FEB 27'] })
  })

  it('sorts out an estimate neither rule gives, and one with no month before it', () => {
    const rows = [r('sav', 2026, 8, 1000, { estimated: true }), r('sav', 2026, 9, 777, { estimated: true })]
    expect(estimateDrift(templates, rows)[0]).toMatchObject({ estimates: 2, notCarried: ['AUG 26'], otherwise: ['SEP 26'] })
  })

  it('reports nothing for a ledger with no savings account, and numbers several', () => {
    expect(estimateDrift(templates.filter((t) => t.key !== 'sav'), old())).toEqual([])
    const two = [...templates, T('sav2', 'Balance', { accountKind: 'savings' })]
    expect(estimateDrift(two, old()).map((x) => x.account)).toEqual(['savings account 1', 'savings account 2'])
  })
})
