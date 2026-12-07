// The line under After bills, as the closed screen shows it (no DOM in this
// repo: rendered to markup and read as text).
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { AfterBillsNote, withoutAmount, missingShort } from './AfterBills'
import { afterBills } from '../lib/afterBills'

const text = (ab) => renderToStaticMarkup(<AfterBillsNote ab={ab} m={12} />).replace(/<[^>]+>/g, '')
const ab = (f = {}) => ({ show: true, reading: 'spendable', value: 5417, start: 7920, net: -1922, intoSavings: 580, fromSavings: 0,
  toCome: 5540, carried: 3, estimated: true, savings: 1, noAmount: 0, noAmountTransfers: 0, ...f })

describe('the line under After bills, detail closed', () => {
  it('says the figure counts on money still to come, never that a part is larger than the whole', () => {
    const t = text(ab())
    expect(t).toContain('Counts on $5,540 to come')
    expect(t).not.toMatch(/of it/)
    expect(t).toContain('before daily spending')
  })
  it('with nothing still to come, says so', () => {
    expect(text(ab({ toCome: 0 }))).toMatch(/^All the money expected is in · before daily spending how ›$/)
  })
  it('names by count what has no amount yet, bills and transfers apart', () => {
    expect(text(ab({ noAmount: 2 }))).toBe('Counts on $5,540 to come · 2 bills not in it how ›')
    expect(text(ab({ noAmountTransfers: 1 }))).toContain('· 1 transfer not in it how')
    expect(text(ab({ noAmount: 1, noAmountTransfers: 2 }))).toContain('· 3 with no amount how')
  })
  it('an old credit against a bill, never ticked, does not make it say money is to come', () => {
    const rows = [
      { id: 'c', templateKey: 'c', name: 'Checking Balance', type: 'Balance', category: 'Balance', amount: 1000 },
      { id: 'ins_2026-12_x5', templateKey: 'ins', adhoc: true, isCredit: true, type: 'Expense', category: 'Bill', amount: 80, paid: false, name: 'Insurance' },
    ]
    const t = text(afterBills(rows, { kindOf: () => 'checking', rel: 0 }))
    expect(t).toMatch(/^All the money expected is in/)
    expect(t).not.toContain('Counts on')
  })
  it('is one line: the detail is only there once tapped', () => {
    expect(text(ab())).not.toMatch(/accounts held on the 1st/)
  })
})

describe('what has no amount yet', () => {
  it('counts bills and transfers each on their own', () => {
    expect(withoutAmount({ noAmount: 0, noAmountTransfers: 0 })).toBe('')
    expect(withoutAmount({ noAmount: 1, noAmountTransfers: 0 })).toBe('1 bill')
    expect(withoutAmount({ noAmount: 0, noAmountTransfers: 3 })).toBe('3 transfers')
    expect(withoutAmount({ noAmount: 2, noAmountTransfers: 1 })).toBe('2 bills and 1 transfer')
    expect(missingShort({ noAmount: 0, noAmountTransfers: 0 })).toBe('')
    expect(missingShort({ noAmount: 1, noAmountTransfers: 0 })).toBe('1 bill not in it')
    expect(missingShort({ noAmount: 2, noAmountTransfers: 1 })).toBe('3 with no amount')
  })
})

describe('the "how ›" tap', () => {
  // Measured at 412 (7edf37a): the line is 15 px tall, the Accounts line's button starts 8 px
  // under it, and above it only text is drawn. The tap reaches 8 px down and is 44 px tall from
  // there, over nothing else that is tapped, and the line keeps its height (no padding of its own).
  it('reaches 44 px around its line without padding the line', () => {
    const html = renderToStaticMarkup(<AfterBillsNote ab={ab()} m={12} />)
    const cls = html.match(/<button[^>]*class="([^"]*)"/)[1].split(' ')
    expect(cls).toEqual(expect.arrayContaining(['relative', 'before:absolute', 'before:inset-x-0', 'before:-bottom-2', 'before:h-11']))
    expect(cls.filter((c) => /^-?m[ty]-|^-?p[ty]-/.test(c))).toEqual([])
  })
})
