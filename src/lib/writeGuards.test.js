import { describe, it, expect } from 'vitest'
import { parseAmount } from './money'
import { initializeApp } from 'firebase/app'
import { initializeFirestore, doc, writeBatch, connectFirestoreEmulator } from 'firebase/firestore'
import { signed, storedAmount, templateChanges, billRowPatch, dormantRemovable, amountFollowsTemplate, earlierFigures, autoMarkable, planInstanceEdit, withoutId, propertyChanges } from './writeGuards'

// Synthetic data only.
const rent = { id: 'elm-street-rent', key: 'elm-street-rent', type: 'Expense', amount: -120, autopay: false,
  active: true, dueDay: 5, dueLabel: '5th', category: 'Bill', frequency: 'monthly' }

// The form loads the amount without its sign, so this is what Save sends.
const formOf = (t, over = {}) => ({
  name: t.name ?? 'Elm Street Rent', category: t.category, type: t.type, amount: Math.abs(t.amount),
  dueDay: t.dueDay, dueLabel: t.dueLabel, dueDay2: null, autopay: !!t.autopay, active: !!t.active,
  frequency: t.frequency, anchorDate: null, nextDue: null, episodic: false, currentOverride: null, ...over })

describe('S4: template save diff', () => {
  it('a save with nothing different changes nothing (name aside)', () => {
    const c = templateChanges({ ...rent, name: 'Elm Street Rent' }, formOf({ ...rent, name: 'Elm Street Rent' }))
    expect(c).toEqual({})
  })

  it('toggling autopay alone does not count as an amount change', () => {
    const c = templateChanges({ ...rent, name: 'Elm Street Rent' }, formOf(rent, { autopay: true }))
    expect(Object.keys(c)).toEqual(['autopay'])
  })

  it('fixing a due day alone does not count as an amount change', () => {
    const c = templateChanges({ ...rent, name: 'Elm Street Rent' }, formOf(rent, { dueDay: 7, dueLabel: '7th' }))
    expect('amount' in c).toBe(false)
  })

  it('a label the form re-derives from an unchanged day is not an edit', () => {
    const t = { ...rent, name: 'Elm Street Rent', dueLabel: '' }
    expect(templateChanges(t, formOf(t, { dueLabel: '5TH' }))).toEqual({})
    const c = templateChanges(t, formOf(t, { dueDay: 7, dueLabel: '7TH' }))
    expect(c).toEqual({ dueDay: 7, dueLabel: '7TH' })
  })

  it('a real amount change is still seen, and stored signed', () => {
    const c = templateChanges({ ...rent, name: 'Elm Street Rent' }, formOf(rent, { amount: 130 }))
    expect(c.amount).toBe(-130)
  })

  it('Income, Balance and Transfer templates are no-ops too', () => {
    // The form shows a size for income; a balance or a transfer shows its sign,
    // so untouched it sends back exactly what is stored.
    for (const [type, amount, shown] of [['Income', 900, 900], ['Balance', 50, 50], ['Balance', -50, -50], ['Transfer', -200, -200], ['Transfer', 200, 200]]) {
      const t = { ...rent, name: 'X', type, amount }
      expect(templateChanges(t, formOf(t, { amount: shown }))).toEqual({})
    }
  })

  it('a transfer or balance template is stored as typed: removing the minus changes its direction', () => {
    const t = { ...rent, name: 'X', type: 'Transfer', amount: -200 }
    expect(templateChanges(t, formOf(t, { amount: 200 }))).toEqual({ amount: 200 })
    expect(templateChanges(t, formOf(t, { amount: -250 }))).toEqual({ amount: -250 })
    const b = { ...rent, name: 'Y', type: 'Balance', amount: 50 }
    expect(templateChanges(b, formOf(b, { amount: -75.5 }))).toEqual({ amount: -75.5 })
  })

  it('changing the type with the same figure is a change', () => {
    const c = templateChanges({ ...rent, name: 'X' }, formOf(rent, { type: 'Income' }))
    expect(c.amount).toBe(120)
    expect(c.type).toBe('Income')
  })

  it('a template that never had the flag fields is not changed by a form that sends false', () => {
    const t = { ...rent, name: 'X' }; delete t.autopay
    expect(templateChanges(t, formOf(t))).toEqual({})
  })
})

describe('S4: a default the form re-sends is not an edit', () => {
  const old = { key: 'water', name: 'Water', type: 'Expense', amount: -40, category: 'Bill' } // no frequency stored
  it('monthly on a document with no frequency writes nothing', () => {
    expect(templateChanges(old, { frequency: 'monthly', amount: 40 })).toEqual({})
  })
  it('a real frequency choice is still written', () => {
    expect(templateChanges(old, { frequency: 'annual' })).toEqual({ frequency: 'annual' })
    expect(templateChanges({ ...old, frequency: 'annual' }, { frequency: 'monthly' })).toEqual({ frequency: 'monthly' })
  })
  it('a rename that would change the assumed account kind pins the kind the form showed', () => {
    const sav = { key: 'joint-savings', name: 'Joint Savings', type: 'Balance', amount: 0, category: 'Balance' }
    expect(templateChanges(sav, { name: 'Joint Savings', accountKind: 'savings' })).toEqual({})
    expect(templateChanges(sav, { name: 'Joint Reserve', accountKind: 'savings' }))
      .toEqual({ name: 'Joint Reserve', accountKind: 'savings' })
    const chk = { key: 'household', name: 'Household', type: 'Balance', amount: 0, category: 'Balance' }
    expect(templateChanges(chk, { name: 'Household savings', accountKind: 'checking' }))
      .toEqual({ name: 'Household savings', accountKind: 'checking' })
  })
  it('the account kind the app already assumes writes nothing; a different one does', () => {
    const bal = { key: 'main-checking', name: 'Main Checking', type: 'Balance', amount: 0, category: 'Balance' }
    const assumed = templateChanges(bal, { accountKind: 'checking' })
    const other = templateChanges(bal, { accountKind: 'savings' })
    expect([assumed, other].filter((c) => 'accountKind' in c).length).toBe(1)
  })
})

describe('S4: which rows a new template amount reaches', () => {
  const expected = [-138, -141] // the template's old figure and its history-based figure
  const row = (o) => ({ id: 'electric_2027-03', amount: -138, paid: false, notes: '', ...o })
  it('reaches a row that still holds the old template figure', () => {
    expect(amountFollowsTemplate(row({}), expected)).toBe(true)
    expect(amountFollowsTemplate(row({ amount: -141 }), expected)).toBe(true)
  })
  it('reaches empty, healed and presumed rows', () => {
    expect(amountFollowsTemplate(row({ amount: 0 }), expected)).toBe(true)
    expect(amountFollowsTemplate(row({ amount: -150, healed: true }), expected)).toBe(true)
    expect(amountFollowsTemplate(row({ amount: -150, estimated: true }), expected)).toBe(true)
  })
  it('leaves a row whose figure is its own, even with no override flag', () => {
    // e.g. a row imported from an old spreadsheet: a real bill for that month
    expect(amountFollowsTemplate(row({ amount: -176.38 }), expected)).toBe(false)
  })
  it('leaves a row with a note or the override flag', () => {
    expect(amountFollowsTemplate(row({ notes: 'rate change' }), expected)).toBe(false)
    expect(amountFollowsTemplate(row({ userOverride: true }), expected)).toBe(false)
    expect(amountFollowsTemplate(row({ amount: 0, notes: 'skip' }), expected)).toBe(false)
  })
})

describe('S4: a bill filled in from its own history', () => {
  // The template has no figure; each new row was filled from the latest actual at the time.
  const past = [
    { year: 2026, month: 8, amount: -132 }, { year: 2026, month: 9, amount: -141 },
    { year: 2026, month: 11, amount: -147 }, { year: 2026, month: 10, amount: 25, isCredit: true },
  ]
  const expectedFor = (i) => [-0, -147, ...earlierFigures(i, past)]
  it('a future row still holding an earlier month\'s actual follows the template', () => {
    const dec = { year: 2026, month: 12, amount: -132, notes: '' }
    const jan = { year: 2027, month: 1, amount: -141, notes: '' }
    expect(amountFollowsTemplate(dec, expectedFor(dec))).toBe(true)
    expect(amountFollowsTemplate(jan, expectedFor(jan))).toBe(true)
  })
  it('a figure the bill never had stays, and so does a noted row', () => {
    const own = { year: 2027, month: 2, amount: -160, notes: '' }
    const noted = { year: 2027, month: 3, amount: -141, notes: 'estimate from the provider' }
    expect(amountFollowsTemplate(own, expectedFor(own))).toBe(false)
    expect(amountFollowsTemplate(noted, expectedFor(noted))).toBe(false)
  })
  it('only the twelve months before the row count, and one-off extras never do', () => {
    const old = [{ id: 'water_2019-03', year: 2019, month: 3, amount: -450 }, { id: 'water_2026-11', year: 2026, month: 11, amount: -147 },
      { id: 'water_2026-10_x1', year: 2026, month: 10, amount: -900 }]
    expect(earlierFigures({ year: 2026, month: 12 }, old)).toEqual([-147])
    expect(earlierFigures({ year: 2027, month: 11 }, old)).toEqual([-147])
    expect(earlierFigures({ year: 2027, month: 12 }, old)).toEqual([])
  })
  it('a row never counts its own month or a later one as history, and credits are not history', () => {
    const sep = { year: 2026, month: 9, amount: -141 }
    expect(earlierFigures(sep, past)).toEqual([-132])
    expect(earlierFigures({ year: 2027, month: 1 }, past)).toEqual([-132, -141, -147])
  })
})

describe('which rows opening the app may mark paid by itself', () => {
  const today = { y: 2026, m: 12, day: 6 }
  const none = new Set()
  const row = (o) => ({ id: 'stream_2026-12', templateKey: 'stream', year: 2026, month: 12, type: 'Expense',
    autopay: true, paid: false, dueDay: 5, amount: -12, notes: '', ...o })
  it('an autopay bill past its day is marked', () => {
    expect(autoMarkable(row({}), today, none)).toBe(true)
  })
  it('a note keeps it unmarked: the note may be why it will not go through', () => {
    expect(autoMarkable(row({ notes: 'card expired, pay by hand' }), today, none)).toBe(false)
  })
  it('never a hand-decided row, a dormant bill, a later day, another month, an empty or non-autopay row', () => {
    expect(autoMarkable(row({ userOverride: true }), today, none)).toBe(false)
    expect(autoMarkable(row({}), today, new Set(['stream']))).toBe(false)
    expect(autoMarkable(row({ dueDay: 6 }), today, none)).toBe(false)
    expect(autoMarkable(row({ dueDay: null }), today, none)).toBe(false)
    expect(autoMarkable(row({ month: 11 }), today, none)).toBe(false)
    expect(autoMarkable(row({ amount: 0 }), today, none)).toBe(false)
    expect(autoMarkable(row({ autopay: false }), today, none)).toBe(false)
    expect(autoMarkable(row({ paid: true }), today, none)).toBe(false)
    expect(autoMarkable(row({ type: 'Income' }), today, none)).toBe(false)
  })
})

describe('S5: what going dormant may remove', () => {
  const expected = [-120]
  const row = (o) => ({ id: 'elm-street-rent_2027-05', amount: -120, paid: false, userOverride: false, notes: '', ...o })

  it('removes an untouched row at the template amount, a blank one, an estimate and a healed one', () => {
    expect(dormantRemovable(row({}), expected)).toBe(true)
    expect(dormantRemovable(row({ amount: 0 }), expected)).toBe(true)
    expect(dormantRemovable(row({ amount: -77, estimated: true }), expected)).toBe(true)
    expect(dormantRemovable(row({ amount: -77, healed: true }), expected)).toBe(true)
  })

  it('keeps a row with a typed amount, a note, a paid mark, or an amount that is not the template', () => {
    expect(dormantRemovable(row({ amount: -150, userOverride: true }), expected)).toBe(false)
    expect(dormantRemovable(row({ notes: 'ask landlord' }), expected)).toBe(false)
    expect(dormantRemovable(row({ paid: true }), expected)).toBe(false)
    expect(dormantRemovable(row({ amount: -150 }), expected)).toBe(false) // imported differing figure
    expect(dormantRemovable(row({ id: 'elm-street-rent_2027-05_x2027512345' }), expected)).toBe(false)
  })
})

describe('S7: what a hand edit writes and what sets the override flag', () => {
  const inst = { id: 'a', type: 'Expense', amount: -120, paid: false, notes: '', dueDay: 5, autopay: true, userOverride: false }
  // What EditInstanceSheet sends: the prefilled values plus whatever he changed.
  const sheet = (over = {}) => ({ notes: '', paid: false, amount: 120, dueDay: 5, ...over })

  it('saving with nothing different writes nothing', () => {
    expect(planInstanceEdit(inst, sheet())).toEqual({})
  })

  it('adding a note writes the note only, no flag', () => {
    expect(planInstanceEdit(inst, sheet({ notes: 'call them' }))).toEqual({ notes: 'call them' })
  })

  it('a changed amount sets the flag and clears the estimate mark', () => {
    expect(planInstanceEdit(inst, sheet({ amount: 135 }))).toEqual({ amount: -135, estimated: false, userOverride: true })
  })

  it('a paid mark or a changed due day sets the flag', () => {
    expect(planInstanceEdit(inst, sheet({ paid: true }))).toEqual({ paid: true, userOverride: true })
    expect(planInstanceEdit(inst, sheet({ dueDay: 9 }))).toEqual({ dueDay: 9, userOverride: true })
  })

  it('an already-set flag is left alone, never cleared', () => {
    const p = planInstanceEdit({ ...inst, userOverride: true }, sheet({ notes: 'x' }))
    expect('userOverride' in p).toBe(false)
  })

  it('an estimated balance opened and saved untouched keeps its estimate mark', () => {
    const bal = { id: 'b', type: 'Balance', amount: 2500, estimated: true, paid: false, notes: '', dueDay: null }
    expect(planInstanceEdit(bal, { notes: '', paid: false, amount: 2500, dueDay: null })).toEqual({})
    expect(planInstanceEdit(bal, { notes: '', paid: false, amount: 2600, dueDay: null }))
      .toEqual({ amount: 2600, estimated: false, userOverride: true })
  })

  it('a credit keeps its positive sign and an untouched save leaves it alone', () => {
    const credit = { id: 'c', type: 'Expense', isCredit: true, amount: 40, paid: false, notes: '', dueDay: null }
    expect(planInstanceEdit(credit, { notes: '', paid: false, amount: 40, dueDay: null })).toEqual({})
    expect(planInstanceEdit(credit, { notes: '', paid: false, amount: 55, dueDay: null }).amount).toBe(55)
  })

  it('a Transfer or a Balance is stored as typed, and untouched it is not flipped', () => {
    // Their fields show the sign, so an untouched save sends back -300.
    const tr = { id: 't', type: 'Transfer', amount: -300, paid: false, notes: '', dueDay: 1 }
    expect(planInstanceEdit(tr, { notes: '', paid: false, amount: -300, dueDay: 1 })).toEqual({})
    expect(planInstanceEdit(tr, { amount: -450 })).toEqual({ amount: -450, estimated: false, userOverride: true })
    expect(planInstanceEdit(tr, { amount: 300 })).toEqual({ amount: 300, estimated: false, userOverride: true })
    const bal = { id: 'b', type: 'Balance', amount: -250.25, paid: false, notes: '', dueDay: null, userOverride: true }
    expect(planInstanceEdit(bal, { amount: -250.25 })).toEqual({})
    expect(planInstanceEdit(bal, { amount: 120 })).toEqual({ amount: 120, estimated: false })
    expect(planInstanceEdit({ ...bal, amount: 120 }, { amount: -40.1 })).toEqual({ amount: -40.1, estimated: false })
  })

  it('a row keeps the direction it was recorded with: an untouched save never flips it', () => {
    // An imported refund sits as a positive expense with no credit mark; a
    // clawback sits as negative income. The form shows their size.
    const refund = { id: 'r', type: 'Expense', amount: 20, paid: true, notes: '', dueDay: 3, userOverride: false }
    expect(planInstanceEdit(refund, { notes: '', paid: true, amount: 20, dueDay: 3 })).toEqual({})
    expect(planInstanceEdit(refund, { amount: 25 })).toEqual({ amount: 25, estimated: false, userOverride: true })
    const clawback = { id: 'c', type: 'Income', amount: -80, paid: true, notes: '', dueDay: 3, userOverride: false }
    expect(planInstanceEdit(clawback, { notes: '', paid: true, amount: 80, dueDay: 3 })).toEqual({})
    expect(planInstanceEdit(clawback, { amount: 95 })).toEqual({ amount: -95, estimated: false, userOverride: true })
  })

  it('with no figure recorded yet the type sets the direction, and zero is plain zero', () => {
    const empty = { id: 'e', type: 'Expense', amount: 0, paid: false, notes: '', dueDay: 3, userOverride: false }
    expect(planInstanceEdit(empty, { amount: 42 })).toEqual({ amount: -42, estimated: false, userOverride: true })
    const bill = { ...empty, amount: -42 }
    const cleared = planInstanceEdit(bill, { amount: 0 })
    expect(Object.is(cleared.amount, 0)).toBe(true)
  })
})

describe('one sign rule wherever a figure is stored', () => {
  it('a balance or a transfer is the number itself, whatever was there before', () => {
    for (const type of ['Balance', 'Transfer']) {
      expect(storedAmount(type, -250)).toBe(-250)
      expect(storedAmount(type, 250)).toBe(250)
      expect(storedAmount(type, -250, 900)).toBe(-250)
      expect(storedAmount(type, 250, -900)).toBe(250)
    }
  })
  it('a new month generated from an overdrawn balance or an outgoing transfer keeps its direction', () => {
    // What the app writes when it carries a balance forward or fills a row from the bill or its history.
    expect(storedAmount('Balance', -312.4)).toBe(-312.4)
    expect(storedAmount('Transfer', -500)).toBe(-500)
    expect(storedAmount('Transfer', 500)).toBe(500)
  })
  it('anything else takes its type\'s direction when nothing is recorded, and keeps the recorded one after', () => {
    expect(storedAmount('Expense', 80)).toBe(-80)
    expect(storedAmount('Expense', -80)).toBe(-80)
    expect(storedAmount('Income', -80)).toBe(80)
    expect(storedAmount('Expense', 95, 80)).toBe(95)       // an imported refund stays a refund
    expect(storedAmount('Income', 95, -80)).toBe(-95)
    expect(storedAmount('Expense', 95, -80)).toBe(-95)
  })
  it('zero is plain zero, never -0, for every type', () => {
    for (const type of ['Expense', 'Income', 'Balance', 'Transfer'])
      for (const stored of [0, -80, 80]) expect(Object.is(storedAmount(type, 0, stored), 0)).toBe(true)
    expect(Object.is(storedAmount('Expense', ''), 0)).toBe(true)
  })
})

describe('a saved bill change reaching one of its rows', () => {
  const acct = { key: 'main', type: 'Balance', amount: 0 }
  const blank = { id: 'main_2027-01', type: 'Balance', amount: 0, paid: false, notes: '', userOverride: false }
  it('a balance row the app fills from the bill carries the estimate mark', () => {
    expect(billRowPatch(acct, { amount: 1500 }, blank, [0])).toEqual({ amount: 1500, estimated: true })
    expect(billRowPatch(acct, { amount: -80 }, blank, [0])).toEqual({ amount: -80, estimated: true })   // overdrawn, as the bill holds it
  })
  it('a balance row holding the owner\'s figure is left alone, mark and all', () => {
    const typed = { ...blank, amount: 912.4, userOverride: true }
    expect(billRowPatch(acct, { amount: 1500 }, typed, [0])).toEqual({})
  })
  it('a bill row takes the new size in its own direction and gets no estimate mark', () => {
    const power = { key: 'power', type: 'Expense', amount: -90 }
    const row = { id: 'power_2027-01', type: 'Expense', amount: -90, paid: false, notes: '', userOverride: false }
    expect(billRowPatch(power, { amount: -120 }, row, [-90])).toEqual({ amount: -120 })
    expect(billRowPatch(power, { type: 'Income', amount: 120 }, row, [-90])).toEqual({ type: 'Income', amount: 120 })
  })
  it('a change that is not the figure never touches the figure or the mark', () => {
    expect(billRowPatch(acct, { name: 'MAIN CHECKING' }, { ...blank, amount: 400, estimated: true }, [0])).toEqual({ name: 'MAIN CHECKING' })
    expect(billRowPatch(acct, { dueDay: 5 }, { ...blank, userOverride: true }, [0])).toEqual({})
  })
})

describe('a figure stored at a half cent, saved untouched, writes nothing', () => {
  // The form shows the size rounded to the cent; saving that text back must compare equal for either sign.
  const shown = (n) => (Math.round(Math.abs(n) * 100) / 100).toFixed(2)
  it('a row of either sign', () => {
    for (const amount of [-10.125, 10.125, -1234.565, 0.005, -0.005]) {
      const row = { id: 'r', type: amount < 0 ? 'Expense' : 'Income', amount, estimated: true }
      expect(planInstanceEdit(row, { amount: shown(amount) })).toEqual({})
    }
  })
  it('a bill of either sign', () => {
    for (const amount of [-1234.565, 1234.565, -10.125]) {
      const t = { id: 'b', key: 'b', type: amount < 0 ? 'Expense' : 'Income', amount, active: true, autopay: false }
      expect(templateChanges(t, { amount: shown(amount) })).toEqual({})
    }
  })
})

describe('a bill saved untouched writes nothing, whatever sign it is stored with', () => {
  const bill = (type, amount) => ({ id: 'b', key: 'b', type, amount, autopay: false, active: true, category: 'Bill', frequency: 'monthly' })
  // The form shows a size for an expense or income, and the signed figure for a balance or transfer.
  const shown = (t) => (t.type === 'Balance' || t.type === 'Transfer' ? t.amount : Math.abs(t.amount))
  it('every type and every stored sign', () => {
    for (const type of ['Expense', 'Income', 'Balance', 'Transfer'])
      for (const amount of [-120, 120, 0]) {
        const t = bill(type, amount)
        expect(templateChanges(t, { amount: shown(t), type })).toEqual({})
        expect(templateChanges(t, { amount: shown(t), type, autopay: true })).toEqual({ autopay: true })
      }
  })
  it('a new size keeps the bill\'s direction; a new type sets it afresh', () => {
    expect(templateChanges(bill('Expense', 120), { amount: 150 })).toEqual({ amount: 150 })
    expect(templateChanges(bill('Expense', -120), { amount: 150 })).toEqual({ amount: -150 })
    expect(templateChanges(bill('Expense', -120), { amount: 120, type: 'Income' })).toEqual({ amount: 120, type: 'Income' })
    expect(templateChanges(bill('Expense', 120), { amount: 120, type: 'Income' })).toEqual({ type: 'Income' })
  })
  it('a balance or transfer bill is stored with the sign typed', () => {
    expect(templateChanges(bill('Balance', 900), { amount: -75 })).toEqual({ amount: -75 })
    expect(templateChanges(bill('Transfer', -200), { amount: 200 })).toEqual({ amount: 200 })
  })
})

describe('what saving the property sheet writes', () => {
  const p = { id: 'elm', name: 'Elm Street', isRental: true, mortgageHolder: 'Cedar Bank', interestRate: 6.125,
    managementFee: 0, maintenanceReserve: 0, rentAmount: null, purchasePrice: null, estValue: null,
    mortgageBalance: 198000, notes: null }
  const form = (o = {}) => ({ isRental: true, mortgageHolder: 'Cedar Bank', interestRate: 6.125, insuranceCarrier: '',
    managementFee: 0, maintenanceReserve: 0, rentAmount: '', purchasePrice: '', estValue: '', mortgageBalance: 198000,
    cashInvested: '', notes: '', ...o })

  it('a save with nothing changed writes nothing: a stored 0 stays 0 and an unset note stays unset', () => {
    expect(propertyChanges(p, form())).toEqual({ patch: {}, unreadable: [] })
  })
  it('only the field that changed is written, with every decimal kept', () => {
    expect(propertyChanges(p, form({ interestRate: '5.875%' })).patch).toEqual({ interestRate: 5.875 })
    expect(propertyChanges(p, form({ mortgageBalance: '$196,400.12', notes: 'refinanced' })).patch)
      .toEqual({ mortgageBalance: 196400.12, notes: 'refinanced' })
    expect(propertyChanges(p, form({ isRental: false })).patch).toEqual({ isRental: false })
  })
  it('a figure stored as text or with a minus is the same figure, not an edit, and does not block the save', () => {
    const p = { id: 'elm', name: 'Elm Street', rentAmount: '1200', cashInvested: -500, interestRate: 6.125, notes: 'old' }
    const form = { rentAmount: '1200', cashInvested: '-500', interestRate: '6.125', notes: 'new' }
    expect(propertyChanges(p, form)).toEqual({ patch: { notes: 'new' }, unreadable: [] })
  })

  it('an emptied figure becomes not set, and a typed 0 is 0', () => {
    expect(propertyChanges(p, form({ mortgageBalance: '' })).patch).toEqual({ mortgageBalance: null })
    expect(propertyChanges(p, form({ rentAmount: '0' })).patch).toEqual({ rentAmount: 0 })
  })
  it('a figure it cannot read is reported and never turned into a value', () => {
    for (const bad of ['12abc', '(500)', '100+20', '5,0000', '12,50']) {
      const r = propertyChanges(p, form({ mortgageBalance: bad }))
      expect(r.unreadable).toEqual(['mortgageBalance'])
      expect('mortgageBalance' in r.patch).toBe(false)
    }
  })
})



describe('S9: the payload that restores a deleted document', () => {
  const g = { id: 'm1', description: 'Roof fund', targetAmount: 5000, targetDate: { year: 2028, month: 6 },
    checked: true, status: 'active', createdAt: 1, resolvedAt: null }

  it('drops the id and keeps every stored field', () => {
    const { id, ...rest } = g
    expect(withoutId(g)).toEqual(rest)
    expect('id' in withoutId(g)).toBe(false)
  })

  it('is accepted by Firestore\'s own write validator, and the old payload is not', () => {
    const app = initializeApp({ projectId: 'demo-bt-test' }, 'writeguards')
    const db = initializeFirestore(app, { host: '127.0.0.1:1', ssl: false })
    void connectFirestoreEmulator
    const ref = doc(db, 'missions', g.id)
    expect(() => writeBatch(db).set(ref, withoutId(g))).not.toThrow()
    expect(() => writeBatch(db).set(ref, { ...g, id: undefined })).toThrow(/undefined/)
  })
})

it('signed keeps its contract', () => {
  expect(signed('Expense', 5)).toBe(-5)
  expect(signed('Income', -5)).toBe(5)
  expect(signed('Transfer', -5)).toBe(-5)
})

describe('S8: a figure that agrees to the cent is not an edit', () => {
  // A carried-forward balance plus contributions is a float sum, e.g. 2048.2999999999997.
  const noisy = { id: 'n', type: 'Balance', amount: 2048.2999999999997, estimated: true, paid: false, notes: '', dueDay: null, userOverride: false }

  it('the cents the field shows, saved back unchanged, write nothing', () => {
    expect(planInstanceEdit(noisy, { amount: 2048.3 })).toEqual({})
    expect(planInstanceEdit({ ...noisy, type: 'Expense', amount: -0.30000000000000004 }, { amount: 0.3 })).toEqual({})
    expect(planInstanceEdit({ ...noisy, type: 'Expense', isCredit: true, amount: 20.000000001 }, { amount: 20 })).toEqual({})
  })

  it('a balance typed to the cent is stored to the cent', () => {
    const bal = { id: 'b', type: 'Balance', amount: 4312.57, estimated: true, paid: false, notes: '', dueDay: null, userOverride: false }
    expect(planInstanceEdit(bal, { amount: 4312.57 })).toEqual({})
    expect(planInstanceEdit(bal, { amount: 4312.58 })).toEqual({ amount: 4312.58, estimated: false, userOverride: true })
    expect(planInstanceEdit(bal, { amount: 4313 })).toEqual({ amount: 4313, estimated: false, userOverride: true })
  })

  it('a template amount equal to the cent is not a change', () => {
    expect(templateChanges({ type: 'Expense', amount: -138.00000000001 }, { amount: 138 })).toEqual({})
    expect(templateChanges({ type: 'Expense', amount: -138 }, { amount: 138.01 })).toEqual({ amount: -138.01 })
  })
})

describe('the current value on a bill, saved untouched', () => {
  const bill = { type: 'Expense', amount: -120 }
  it('is not a change, whatever precision it was stored at', () => {
    for (const stored of [10.005, 2048.2999999999997, 33.333, 0.005, 1.005, -10.005, 40, 0]) {
      // What the sheet sends for a field nobody typed in: the stored figure, read by the parser.
      const sent = parseAmount(String(stored))
      expect([stored, templateChanges({ ...bill, currentOverride: stored }, { currentOverride: sent })]).toEqual([stored, {}])
    }
    expect(templateChanges(bill, { currentOverride: null })).toEqual({})
    expect(templateChanges({ ...bill, currentOverride: null }, { currentOverride: null })).toEqual({})
  })
  it('is a change when a different figure, a first figure or a cleared figure is saved', () => {
    expect(templateChanges({ ...bill, currentOverride: 10.005 }, { currentOverride: 10 })).toEqual({ currentOverride: 10 })
    expect(templateChanges({ ...bill, currentOverride: 40 }, { currentOverride: 40.01 })).toEqual({ currentOverride: 40.01 })
    expect(templateChanges(bill, { currentOverride: 40 })).toEqual({ currentOverride: 40 })
    expect(templateChanges({ ...bill, currentOverride: 40 }, { currentOverride: null })).toEqual({ currentOverride: null })
    expect(templateChanges({ ...bill, currentOverride: 40 }, { currentOverride: -40 })).toEqual({ currentOverride: -40 })
  })
  it('a stored value the forecast cannot read is cleared or replaced by a save, never kept', () => {
    for (const stored of ['abc', true, false, 1e-7, 1e21, NaN]) {
      expect([String(stored), templateChanges({ ...bill, currentOverride: stored }, { currentOverride: null })]).toEqual([String(stored), { currentOverride: null }])
    }
    expect(templateChanges({ ...bill, currentOverride: '$1,200' }, { currentOverride: 1200 })).toEqual({ currentOverride: 1200 })
    expect(templateChanges({ ...bill, currentOverride: 'abc' }, { currentOverride: 15 })).toEqual({ currentOverride: 15 })
  })
  it('numeric text and empty text are read as what they say', () => {
    expect(templateChanges({ ...bill, currentOverride: '40' }, { currentOverride: 40 })).toEqual({})
    expect(templateChanges({ ...bill, currentOverride: ' 40 ' }, { currentOverride: 40 })).toEqual({})
    expect(templateChanges({ ...bill, currentOverride: '10.005' }, { currentOverride: parseAmount('10.005') })).toEqual({})
    expect(templateChanges({ ...bill, currentOverride: '' }, { currentOverride: null })).toEqual({})
    expect(templateChanges({ ...bill, currentOverride: '40' }, { currentOverride: null })).toEqual({ currentOverride: null })
  })
  it('text the forecast reads differently from the sheet is never kept', () => {
    // Spaces: the sheet shows an empty field, the forecast reads a stated 0.
    expect(templateChanges({ ...bill, currentOverride: '  ' }, { currentOverride: null })).toEqual({ currentOverride: null })
    // The sheet works this out as 0 times 12; the forecast reads it as 18.
    expect(templateChanges({ ...bill, currentOverride: '0x12' }, { currentOverride: 0 })).toEqual({ currentOverride: 0 })
  })
})
