import { describe, it, expect } from 'vitest'
import { afterBills, rowKind, AFTER_BILLS_READING, READINGS } from './afterBills'

const templates = new Map([
  ['chk', { key: 'chk', name: 'Cedar Checking Balance', type: 'Balance' }],
  ['sav', { key: 'sav', name: 'Larkspur Savings Balance', type: 'Balance', accountKind: 'savings' }],
  ['joint', { key: 'joint', name: 'Joint Balance', type: 'Balance' }],
])
const kindOf = rowKind(templates)
const bal = (templateKey, amount, estimated = false) =>
  ({ id: templateKey, templateKey, name: templates.get(templateKey)?.name || templateKey, type: 'Balance', category: 'Balance', amount, estimated })
const row = (type, amount, f = {}) => ({ type, amount, category: f.category || (type === 'Income' ? 'Income' : 'Bill'), ...f })
const transfer = (amount, f = {}) => row('Transfer', amount, { category: 'Transfer', paid: true, ...f })
// A refund added from the + button (no bill), and a credit against a bill.
const refund = (amount, f = {}) => row('Expense', amount, { isCredit: true, templateKey: null, adhoc: true, ...f })
const credit = (amount, f = {}) => row('Expense', amount, { isCredit: true, templateKey: 'ins', adhoc: true, ...f })

// Transfers are stored the owner's way: negative is money INTO savings,
// positive is money coming back OUT of savings.
const month = [
  bal('chk', 4000), bal('joint', 1000), bal('sav', 15000),
  row('Income', 3000, { paid: true }), row('Income', 1500),                      // received, and still to come
  row('Expense', -2500, { paid: true }), row('Expense', -1200),                  // paid, and not yet
  row('Expense', 100, { isCredit: true, paid: true }),                           // a refund, in
  transfer(-430), transfer(-150, { paid: false }),                               // into savings: done, and still to go
  transfer(200),                                                                 // back from savings, in
]
const spendable = (rows, f = {}) => afterBills(rows, { kindOf, rel: 0, reading: 'spendable', ...f })
const all = (rows, f = {}) => afterBills(rows, { kindOf, rel: 0, reading: 'all', ...f })

describe('which reading is on', () => {
  it('is one named choice, and either answer is a one-line change', () => {
    expect(READINGS).toEqual(['all', 'spendable'])
    expect(READINGS).toContain(AFTER_BILLS_READING)
    expect(afterBills(month, { kindOf, rel: 0 })).toEqual(afterBills(month, { kindOf, rel: 0, reading: AFTER_BILLS_READING }))
  })
  it('an unknown reading is refused, never guessed', () => {
    expect(() => afterBills(month, { kindOf, rel: 0, reading: 'checking' })).toThrow(/no reading/)
  })
})

describe('After bills, reading "all": every account, savings included (as approved)', () => {
  it('is the balances on the 1st plus this month\'s net; transfers change nothing', () => {
    const a = all(month)
    expect(a.start).toBe(20000)
    expect(a.net).toBe(900)                         // 4500 in, 3700 out, 100 back
    expect(a.value).toBe(20900)
    expect(a.savings).toBe(0)
    expect([a.intoSavings, a.fromSavings, a.noAmountTransfers]).toEqual([0, 0, 0])
    expect(all(month.filter((i) => i.category !== 'Transfer')).value).toBe(20900)
  })
  it('says how much of it is still to come: unticked income and a refund not received yet', () => {
    const a = all([...month, refund(60, { paid: false })])
    expect(a.toCome).toBe(1560)
    expect(a.value).toBe(20960)
  })
  it('a carried-forward savings balance stars it here, as it is counted', () => {
    expect(all(month.map((i) => (i.templateKey === 'sav' ? { ...i, estimated: true } : i))).carried).toBe(1)
  })
})

describe('After bills, reading "spendable": savings left out, transfers by direction', () => {
  it('is the non-savings balances on the 1st, plus net, less money into savings, plus money back', () => {
    const a = spendable(month)
    expect(a.start).toBe(5000)                      // savings left out
    expect(a.net).toBe(900)
    expect(a.intoSavings).toBe(580)                 // both negative transfers, done or not
    expect(a.fromSavings).toBe(200)
    expect(a.value).toBe(5520)                      // 5000 + 900 − 580 + 200
    expect(a.savings).toBe(1)
  })
  it('never counts the savings balance, however large', () => {
    const more = month.map((i) => (i.templateKey === 'sav' ? { ...i, amount: 900000 } : i))
    expect(spendable(more).value).toBe(5520)
  })
  it('money into savings that has not gone yet comes off now; money back not in yet is still to come', () => {
    const a = spendable([...month, transfer(300, { paid: false })])
    expect(a.value).toBe(5820)
    expect(a.toCome).toBe(1500 + 300)               // the unticked income, and the transfer back
    expect(spendable(month).toCome).toBe(1500)      // an unticked transfer INTO savings is not money to come
  })
  it('a refund not received yet is still to come; a received one is in', () => {
    expect(spendable([...month, refund(60, { paid: false })]).toCome).toBe(1560)
    expect(spendable([...month, refund(60, { paid: true })]).toCome).toBe(1500)
  })
  it('a credit against a bill, ticked or never ticked, is never money to come; it still counts in the figure', () => {
    for (const reading of READINGS) {
      const base = afterBills(month, { kindOf, rel: 0, reading })
      const withCredit = afterBills([...month, credit(80, { paid: false })], { kindOf, rel: 0, reading })
      expect(withCredit.toCome).toBe(base.toCome)
      expect(withCredit.value - base.value).toBe(80)
    }
    const onlyCredit = spendable([bal('chk', 1000), credit(80, { paid: false })])
    expect(onlyCredit.toCome).toBe(0)
  })
  it('a transfer with no amount yet is named with the bills that have none', () => {
    const a = spendable([...month, transfer(0, { paid: false }), row('Expense', 0)])
    expect(a.noAmountTransfers).toBe(1)
    expect(a.noAmount).toBe(1)
  })
  it('a transfer with no amount is counted with the transfers, never with the bills, however it is kept', () => {
    const a = spendable([...month, row('Expense', 0, { category: 'Transfer' }), transfer(0), row('Expense', 0)])
    expect(a.noAmountTransfers).toBe(2)
    expect(a.noAmount).toBe(1)
    expect(spendable([...month, row('Expense', 0, { category: 'Transfer' })])).toMatchObject({ noAmount: 0, noAmountTransfers: 1 })
  })
  it('a transfer kept as an expense row in the Transfer group is a transfer too, by its sign', () => {
    const a = spendable([...month.filter((i) => i.category !== 'Transfer'), row('Expense', -250, { category: 'Transfer', paid: true })])
    expect(a.intoSavings).toBe(250)
    expect(a.noAmount).toBe(0)
  })
  it('the star counts only carried-forward balances it counts', () => {
    const savGuess = month.map((i) => (i.templateKey === 'sav' ? { ...i, estimated: true } : i))
    expect(spendable(savGuess)).toMatchObject({ estimated: false, carried: 0 })
    const twoGuess = month.map((i) => (i.templateKey === 'chk' || i.templateKey === 'joint' ? { ...i, estimated: true } : i))
    expect(spendable(twoGuess)).toMatchObject({ estimated: true, carried: 2 })
  })
})

describe('After bills, either reading', () => {
  for (const reading of READINGS) {
    const ab = (rows, rel = 0) => afterBills(rows, { kindOf, rel, reading })
    it(`${reading}: a refund adds to it exactly as a credit adds to the month totals`, () => {
      const without = month.filter((i) => !i.isCredit)
      expect(ab(month).value - ab(without).value).toBe(100)
    })
    it(`${reading}: an overdrawn account counts against it`, () => {
      const od = month.map((i) => (i.templateKey === 'joint' ? { ...i, amount: -300 } : i))
      expect(ab(month).start - ab(od).start).toBe(1300)
    })
    it(`${reading}: counts the bills that have no amount yet, which it cannot include`, () => {
      const blanks = [...month, row('Expense', 0), row('Expense', 0, { isCredit: true }), row('Income', 0)]
      expect(ab(blanks).noAmount).toBe(1)
    })
    it(`${reading}: a past month works the same way`, () => {
      expect(ab(month, -1).value).toBe(ab(month).value)
    })
    it(`${reading}: is not shown for a month that has not begun (its balances are last month's)`, () => {
      expect(ab(month, 1)).toEqual({ show: false, why: 'not-begun', net: 900 })
    })
    it(`${reading}: is not shown with no balance to start from`, () => {
      expect(ab(month.filter((i) => i.type !== 'Balance'))).toEqual({ show: false, why: 'no-balance', net: 900 })
    })
    it(`${reading}: works in cents, with no float drift`, () => {
      expect(ab([bal('chk', 0.1), row('Income', 0.2, { paid: true }), row('Expense', -0.3)]).value).toBe(0)
    })
  }
  it('a month whose only balance is savings: nothing to start from in "spendable", savings in "all"', () => {
    const onlySav = month.filter((i) => i.type !== 'Balance' || i.templateKey === 'sav')
    expect(spendable(onlySav).show).toBe(false)
    expect(all(onlySav).start).toBe(15000)
  })
  it('a balance whose bill is gone is judged by its own name', () => {
    const orphan = { ...bal('gone', 2000), name: 'OLD SAVINGS BALANCE' }
    expect(spendable([orphan]).show).toBe(false)
    expect(spendable([{ ...orphan, name: 'Old checking' }]).start).toBe(2000)
  })
})
