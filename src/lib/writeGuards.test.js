import { describe, it, expect } from 'vitest'
import { parseAmount } from './money'
import { initializeApp } from 'firebase/app'
import { initializeFirestore, doc, writeBatch, connectFirestoreEmulator } from 'firebase/firestore'
import { billKeyOf, signed, storedAmount, templateChanges, billRowPatch, dormantRemovable, amountFollowsTemplate, earlierFigures, autoMarkable, staleScheduleRows, scheduleChanged, planInstanceEdit, withoutId, propertyChanges,
  planMissionSave, missionDropFields, canDropMission, canRestoreMission, missionRestoreFields, missionSettlement, missionEditUndo,
  canAccomplishMission, missionAccomplishedFields, canReopenAchievedMission } from './writeGuards'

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
    expect(autoMarkable(row({ month: 10 }), today, none)).toBe(false)
    expect(autoMarkable(row({ month: 1 }), today, none)).toBe(false)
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
    expect(planInstanceEdit(inst, sheet({ dueDay: 9 }))).toEqual({ dueDay: 9, dayByHand: true, userOverride: true })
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
    expect(propertyChanges(p, form())).toEqual({ patch: {}, unreadable: [], cents: [], over: [] })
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
    expect(propertyChanges(p, form)).toEqual({ patch: { notes: 'new' }, unreadable: [], cents: [], over: [] })
  })

  it('an emptied figure becomes not set, and a typed 0 is 0', () => {
    expect(propertyChanges(p, form({ mortgageBalance: '' })).patch).toEqual({ mortgageBalance: null })
    expect(propertyChanges(p, form({ rentAmount: '0' })).patch).toEqual({ rentAmount: 0 })
  })
  it('a figure it cannot read is reported and never turned into a value', () => {
    for (const bad of ['12abc', '5,0000', '12,50', '1.2.3', '100+']) {
      const r = propertyChanges(p, form({ mortgageBalance: bad }))
      expect(r.unreadable).toEqual(['mortgageBalance'])
      expect('mortgageBalance' in r.patch).toBe(false)
    }
    // the rate reads a plain figure only, as it always has: no sums, no brackets
    for (const bad of ['12abc', '(500)', '100+20', '5,0000', '12,50']) {
      const r = propertyChanges(p, form({ interestRate: bad }))
      expect(r.unreadable).toEqual(['interestRate'])
      expect('interestRate' in r.patch).toBe(false)
    }
  })
  it('a money figure reads a sum to the cent, and a plain figure with three places is reported, not rounded', () => {
    expect(propertyChanges(p, form({ mortgageBalance: '198000-1600.5' })).patch).toEqual({ mortgageBalance: 196399.5 })
    expect(propertyChanges(p, form({ mortgageBalance: '(500)' })).patch).toEqual({ mortgageBalance: -500 })
    const r = propertyChanges(p, form({ mortgageBalance: '196400.125' }))
    expect(r).toEqual({ patch: {}, unreadable: [], cents: ['mortgageBalance'], over: [] })
    // the fee percentage and the rate keep every place typed
    expect(propertyChanges(p, form({ managementFeePct: '8.125', interestRate: '5.8755' })))
      .toEqual({ patch: { managementFeePct: 8.125, interestRate: 5.8755 }, unreadable: [], cents: [], over: [] })
  })
  it('the fee is a percentage of the rent in a field of its own: 0 to 100, no sums, no dollar sign', () => {
    expect(propertyChanges(p, form({ managementFeePct: '10' })).patch).toEqual({ managementFeePct: 10 })
    expect(propertyChanges(p, form({ managementFeePct: '100%' })).patch).toEqual({ managementFeePct: 100 })
    expect(propertyChanges(p, form({ managementFeePct: '0' })).patch).toEqual({ managementFeePct: 0 })
    expect(propertyChanges(p, form({ managementFeePct: '' })).patch).toEqual({})
    expect(propertyChanges({ ...p, managementFeePct: 9 }, form({ managementFeePct: 9 })).patch).toEqual({})
    expect(propertyChanges({ ...p, managementFeePct: 9 }, form({ managementFeePct: '' })).patch).toEqual({ managementFeePct: null })
    for (const v of ['100.5', '250']) expect(propertyChanges(p, form({ managementFeePct: v }))).toEqual({ patch: {}, unreadable: [], cents: [], over: ['managementFeePct'] })
    for (const v of ['5+5', '$10', '10 dollars', '(5)']) {
      const r = propertyChanges(p, form({ managementFeePct: v }))
      expect(r.unreadable, v).toEqual(['managementFeePct'])
      expect('managementFeePct' in r.patch, v).toBe(false)
    }
  })
  it('the dollar fee entered before the percentage is never written, whatever the form holds', () => {
    for (const f of [form(), form({ managementFee: 150 }), form({ managementFee: '' }), form({ managementFeePct: '10', managementFee: '1' })]) {
      expect('managementFee' in propertyChanges({ ...p, managementFee: 150 }, f).patch).toBe(false)
    }
  })
  it('a money figure as stored, left as it opened, is neither reported nor written, whatever its places', () => {
    const q = { ...p, estValue: 312345.678, rentAmount: '1650.125' }
    expect(propertyChanges(q, form({ estValue: 312345.678, rentAmount: '1650.125' }))).toEqual({ patch: {}, unreadable: [], cents: [], over: [] })
    // text that is no figure at all is still reported, as it always was
    const r = { ...p, purchasePrice: 'about 240k' }
    expect(propertyChanges(r, form({ purchasePrice: 'about 240k' })).unreadable).toEqual(['purchasePrice'])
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

describe('S52: what a mission sheet may save', () => {
  const today = { y: 2026, m: 12, day: 3 }
  const form = (o = {}) => ({ description: 'Roof fund', targetAmount: '5000', year: 2027, month: 6, ...o })

  it('saves a complete new mission with trimmed name, numeric target and the date', () => {
    const r = planMissionSave(form({ description: '  Roof fund ' }), today)
    expect(r.problems).toEqual({})
    expect(r.fields).toEqual({ description: 'Roof fund', targetAmount: 5000, targetDate: { year: 2027, month: 6 } })
  })
  it('refuses a blank or spaces-only description instead of saving "Untitled"', () => {
    for (const d of ['', '   ']) {
      const r = planMissionSave(form({ description: d }), today)
      expect(r.problems.description).toBe('blank')
      expect(r.fields).toBe(null)
    }
  })
  it('refuses a blank target, a zero target, and text it cannot read', () => {
    expect(planMissionSave(form({ targetAmount: '' }), today).problems.amount).toBe('blank')
    expect(planMissionSave(form({ targetAmount: '   ' }), today).problems.amount).toBe('blank')
    expect(planMissionSave(form({ targetAmount: '0' }), today).problems.amount).toBe('zero')
    expect(planMissionSave(form({ targetAmount: '0.00' }), today).problems.amount).toBe('zero')
    expect(planMissionSave(form({ targetAmount: '12abc' }), today).problems.amount).toBe('unreadable')
    expect(planMissionSave(form({ targetAmount: '-5' }), today).problems.amount).toBe('negative')
  })
  it('refuses a new mission in a month before this one, but takes this month and later', () => {
    expect(planMissionSave(form({ year: 2026, month: 11 }), today).problems.month).toBe('past')
    expect(planMissionSave(form({ year: 2025, month: 12 }), today).problems.month).toBe('past')
    expect(planMissionSave(form({ year: 2026, month: 12 }), today).problems).toEqual({})
    expect(planMissionSave(form({ year: 2027, month: 1 }), today).problems).toEqual({})
  })
  it('names every problem at once', () => {
    const r = planMissionSave({ description: '', targetAmount: '', year: 2026, month: 1 }, today)
    expect(Object.keys(r.problems).sort()).toEqual(['amount', 'description', 'month'])
  })

  describe('editing one that already exists', () => {
    const lapsed = { id: 'm1', description: 'Elm Street fence', targetAmount: 3000, targetDate: { year: 2026, month: 9 },
      status: 'lapsed', checked: false, resolvedAt: 5 }
    it('is not blocked from a change that leaves its past month alone', () => {
      const r = planMissionSave(form({ description: 'Elm Street fence, new', targetAmount: '3500', year: 2026, month: 9 }), today, lapsed)
      expect(r.problems).toEqual({})
      expect(r.fields).toEqual({ description: 'Elm Street fence, new', targetAmount: 3500, targetDate: { year: 2026, month: 9 } })
    })
    it('still needs a name and a target above zero', () => {
      const r = planMissionSave(form({ description: '', targetAmount: '0', year: 2026, month: 9 }), today, lapsed)
      expect(r.problems).toEqual({ description: 'blank', amount: 'zero' })
    })
    it('a mission whose stored name is already blank can still be edited', () => {
      const r = planMissionSave(form({ description: '', year: 2026, month: 9 }), today, { ...lapsed, description: '' })
      expect(r.problems).toEqual({})
      expect(r.fields.description).toBe('')
    })
    it('re-dating a resolved mission to this month or later puts it back in play; to a past month it does not', () => {
      expect(planMissionSave(form({ year: 2027, month: 2 }), today, lapsed).fields)
        .toMatchObject({ status: 'active', checked: true, resolvedAt: null })
      expect(planMissionSave(form({ year: 2026, month: 12 }), today, lapsed).fields).toMatchObject({ status: 'active' })
      expect('status' in planMissionSave(form({ year: 2026, month: 10 }), today, lapsed).fields).toBe(false)
    })
    it('leaves an active mission\'s status alone when it is moved', () => {
      const active = { ...lapsed, status: 'active', checked: true, resolvedAt: null }
      expect('status' in planMissionSave(form({ year: 2027, month: 2 }), today, active).fields).toBe(false)
    })
  })
})

describe('S50: dropping and restoring a mission', () => {
  const today = { y: 2026, m: 12, day: 3 }
  const m = (status, extra = {}) => ({ id: 'm', description: 'Elm Street fence', targetAmount: 3000,
    targetDate: { year: 2027, month: 3 }, status, checked: status === 'active', resolvedAt: null, ...extra })

  it('an active or a lapsed mission can be dropped; achieved and dropped ones cannot', () => {
    expect(canDropMission(m('active'))).toBe(true)
    expect(canDropMission(m('lapsed'))).toBe(true)
    expect(canDropMission({ ...m('active'), status: undefined })).toBe(true)
    expect(canDropMission(m('achieved'))).toBe(false)
    expect(canDropMission(m('abandoned'))).toBe(false)
  })
  it('dropping unticks it and stamps when', () => {
    expect(missionDropFields(1234)).toEqual({ status: 'abandoned', checked: false, resolvedAt: 1234 })
  })
  it('only a dropped mission can be restored', () => {
    expect(canRestoreMission(m('abandoned'))).toBe(true)
    for (const s of ['active', 'lapsed', 'achieved']) expect(canRestoreMission(m(s))).toBe(false)
  })
  it('restoring puts a future-dated mission back ticked, and a past-dated one back unticked', () => {
    expect(missionRestoreFields(m('abandoned'), today)).toEqual({ status: 'active', checked: true, resolvedAt: null })
    expect(missionRestoreFields(m('abandoned', { targetDate: { year: 2026, month: 12 } }), today).checked).toBe(true)
    expect(missionRestoreFields(m('abandoned', { targetDate: { year: 2026, month: 3 } }), today))
      .toEqual({ status: 'active', checked: false, resolvedAt: null })
  })
})

describe('D18: which mission edits offer Undo, and what Undo puts back', () => {
  const today = { y: 2026, m: 12, day: 3 }
  const NOW = 1_800_000_000_000
  // savings recorded: 4000 in 2026-06, nothing before. Missions dated earlier than that have no balance on record.
  const savingsAt = (y, m) => (y * 12 + m >= 2026 * 12 + 6 ? 4000 : null)
  const mk = (o = {}) => ({ id: 'g', description: 'Roof fund', targetAmount: 3000, status: 'active', checked: true,
    resolvedAt: null, createdAt: 1, targetDate: { year: 2027, month: 6 }, ...o })

  // What the database holds after a write, and after Undo's payload (a field the
  // document never had is removed again, as restoreOf does).
  const apply = (doc, patch) => ({ ...doc, ...patch })
  const settled = (doc) => { const w = missionSettlement(doc, today, savingsAt, NOW); return w ? apply(doc, w) : doc }
  const undone = (before, after, keys) => {
    const out = { ...after }
    for (const k of keys) { if (before[k] === undefined) delete out[k]; else out[k] = before[k] }
    return out
  }

  describe('missionSettlement: what the app writes by itself', () => {
    it('settles a ticked active mission whose month has passed, by the balance then', () => {
      expect(missionSettlement(mk({ targetDate: { year: 2026, month: 8 } }), today, savingsAt, NOW))
        .toEqual({ checked: false, status: 'achieved', resolvedAt: NOW })
      expect(missionSettlement(mk({ targetDate: { year: 2026, month: 8 }, targetAmount: 5000 }), today, savingsAt, NOW))
        .toEqual({ checked: false, status: 'lapsed', resolvedAt: NOW })
    })
    it('does nothing when unticked, not active, this month or later, undated, or with no balance on record', () => {
      const past = { targetDate: { year: 2026, month: 8 } }
      expect(missionSettlement(mk({ ...past, checked: false }), today, savingsAt, NOW)).toBeNull()
      for (const status of ['achieved', 'lapsed', 'abandoned', undefined]) {
        expect(missionSettlement(mk({ ...past, status }), today, savingsAt, NOW)).toBeNull()
      }
      expect(missionSettlement(mk({ targetDate: { year: 2026, month: 12 } }), today, savingsAt, NOW)).toBeNull()
      expect(missionSettlement(mk({ targetDate: null }), today, savingsAt, NOW)).toBeNull()
      expect(missionSettlement(mk({ targetDate: { year: 2026, month: 2 } }), today, savingsAt, NOW)).toBeNull()
    })
  })

  describe('a tick or untick that a second tap can reverse offers no Undo', () => {
    it('ticking or unticking a future-dated mission', () => {
      expect(missionEditUndo(mk({ checked: false }), { checked: true }, today, savingsAt).offer).toBe(false)
      expect(missionEditUndo(mk(), { checked: false }, today, savingsAt).offer).toBe(false)
    })
    it('ticking a past-dated mission the app has no balance to judge (it stays, tick box and all)', () => {
      const g = mk({ checked: false, targetDate: { year: 2026, month: 2 } })
      expect(missionEditUndo(g, { checked: true }, today, savingsAt).offer).toBe(false)
    })
    it('unticking a past-dated mission', () => {
      const g = mk({ checked: true, targetDate: { year: 2026, month: 2 } })
      expect(missionEditUndo(g, { checked: false }, today, savingsAt).offer).toBe(false)
    })
  })

  describe('case A: ticking a past-dated, unticked, active mission that the app settles at once', () => {
    const g = mk({ checked: false, targetDate: { year: 2026, month: 8 } })
    it('offers Undo, and it covers what the app writes', () => {
      const u = missionEditUndo(g, { checked: true }, today, savingsAt)
      expect(u.offer).toBe(true)
      expect([...u.keys].sort()).toEqual(['checked', 'resolvedAt', 'status'])
    })
    it('Undo leaves the document exactly as it was, and nothing settles it again', () => {
      const u = missionEditUndo(g, { checked: true }, today, savingsAt)
      const after = settled(apply(g, { checked: true }))
      expect(after.status).toBe('achieved')
      const back = undone(g, after, u.keys)
      expect(back).toEqual(g)
      expect(missionSettlement(back, today, savingsAt, NOW)).toBeNull()
    })
    it('a document that never had resolvedAt gets it removed again, not stored as null', () => {
      const bare = mk({ checked: false, targetDate: { year: 2026, month: 8 } }); delete bare.resolvedAt
      const u = missionEditUndo(bare, { checked: true }, today, savingsAt)
      const back = undone(bare, settled(apply(bare, { checked: true })), u.keys)
      expect(back).toEqual(bare)
      expect('resolvedAt' in back).toBe(false)
    })
  })

  describe('case B: moving a ticked, active mission to a past month that the app then settles', () => {
    const g = mk()   // ticked, active, June 2027
    const fields = { description: 'Roof fund', targetAmount: 3000, targetDate: { year: 2026, month: 8 } }
    it('Undo covers checked, status and resolvedAt as well as the edited fields', () => {
      const u = missionEditUndo(g, fields, today, savingsAt)
      expect(u.offer).toBe(true)
      expect([...u.keys].sort()).toEqual(['checked', 'description', 'resolvedAt', 'status', 'targetAmount', 'targetDate'])
    })
    it('Undo leaves the document exactly as it was, and nothing settles it again', () => {
      const u = missionEditUndo(g, fields, today, savingsAt)
      const after = settled(apply(g, fields))
      expect(after).toMatchObject({ status: 'achieved', checked: false })
      const back = undone(g, after, u.keys)
      expect(back).toEqual(g)
      expect(missionSettlement(back, today, savingsAt, NOW)).toBeNull()
    })
    it('with no balance on record nothing is settled, so Undo restores only the edited fields', () => {
      const early = { ...fields, targetDate: { year: 2026, month: 2 } }
      expect([...missionEditUndo(g, early, today, savingsAt).keys].sort()).toEqual(['description', 'targetAmount', 'targetDate'])
    })
  })

  it('every other edit offers Undo for exactly the fields it writes', () => {
    const g = mk()
    const e = missionEditUndo(g, { description: 'x', targetAmount: 1, targetDate: { year: 2027, month: 1 } }, today, savingsAt)
    expect(e).toEqual({ offer: true, keys: ['description', 'targetAmount', 'targetDate'] })
    expect(missionEditUndo(g, missionDropFields(1), today, savingsAt)).toEqual({ offer: true, keys: ['status', 'checked', 'resolvedAt'] })
    expect(missionEditUndo(mk({ status: 'abandoned', checked: false }), missionRestoreFields(mk({ status: 'abandoned' }), today), today, savingsAt).offer).toBe(true)
  })

  it('putting back a dropped past-dated mission is not settled by the app (unticked)', () => {
    const g = mk({ status: 'abandoned', checked: false, resolvedAt: 5, targetDate: { year: 2026, month: 8 } })
    const fields = missionRestoreFields(g, today)
    const u = missionEditUndo(g, fields, today, savingsAt)
    expect(u.keys).toEqual(['status', 'checked', 'resolvedAt'])
    expect(undone(g, settled(apply(g, fields)), u.keys)).toEqual(g)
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

describe('S1: the month just ended is swept once, older months are not', () => {
  const today = { y: 2026, m: 12, day: 1 }
  const none = new Set()
  const row = (o) => ({ id: 'mortgage_2026-11', templateKey: 'mortgage', year: 2026, month: 11, type: 'Expense',
    autopay: true, paid: false, dueDay: 30, amount: -1200, notes: '', ...o })
  it('a bill due on the last day of last month is marked on the 1st', () => {
    expect(autoMarkable(row({}), today, none)).toBe(true)
  })
  it('so is one due on the 27th, opened for the first time in the next month', () => {
    expect(autoMarkable(row({ dueDay: 27 }), { y: 2026, m: 12, day: 20 }, none)).toBe(true)
  })
  it('works across the year end', () => {
    expect(autoMarkable(row({ year: 2026, month: 12, dueDay: 31 }), { y: 2027, m: 1, day: 2 }, none)).toBe(true)
  })
  it('two months back and older are left for the missed-bills banner', () => {
    expect(autoMarkable(row({ month: 10 }), today, none)).toBe(false)
    expect(autoMarkable(row({ year: 2025, month: 11 }), today, none)).toBe(false)
  })
  it('the hand-decided, noted, dormant, undated and empty rows stay unmarked in last month too', () => {
    expect(autoMarkable(row({ userOverride: true }), today, none)).toBe(false)
    expect(autoMarkable(row({ notes: 'card expired' }), today, none)).toBe(false)
    expect(autoMarkable(row({}), today, new Set(['mortgage']))).toBe(false)
    expect(autoMarkable(row({ dueDay: null }), today, none)).toBe(false)
    expect(autoMarkable(row({ amount: 0 }), today, none)).toBe(false)
    expect(autoMarkable(row({ autopay: false }), today, none)).toBe(false)
    expect(autoMarkable(row({ paid: true }), today, none)).toBe(false)
  })
  it('this month still waits for the day to pass', () => {
    expect(autoMarkable(row({ month: 12, dueDay: 1 }), today, none)).toBe(false)
    expect(autoMarkable(row({ month: 12, dueDay: 1 }), { y: 2026, m: 12, day: 2 }, none)).toBe(true)
  })
})

describe('S3: a schedule change takes away the rows the app filled in itself', () => {
  const today = { y: 2026, m: 12, day: 3 }
  const ymid = (y, m) => `insure_${y}-${String(m).padStart(2, '0')}`
  const mk = (y, m, o = {}) => ({ id: ymid(y, m), templateKey: 'insure', year: y, month: m, seq: 1,
    type: 'Expense', amount: -100, paid: false, userOverride: false, notes: '', dueDay: 9, ...o })
  const rows = [mk(2026, 12), mk(2027, 1), mk(2027, 2, { amount: -140 }), mk(2027, 3, { notes: 'renewal quote' }),
    mk(2027, 4, { paid: true }), mk(2027, 5, { userOverride: true }), mk(2027, 6), mk(2027, 7, { amount: 0 }),
    mk(2027, 8, { id: 'insure_2027-08_x5', adhoc: true })]
  const expected = () => [-100]
  const annualFromJune = { key: 'insure', type: 'Expense', active: true, frequency: 'annual', nextDue: { year: 2027, month: 6 }, dueDay: 9 }

  it('monthly to annual: untouched future rows go, the current month and the one the schedule wants stay', () => {
    const { removable } = staleScheduleRows(annualFromJune, rows, today, expected)
    expect(removable.map((r) => r.id).sort()).toEqual(['insure_2027-01', 'insure_2027-07'])
  })
  it("rows with the owner's own figure, a note, a paid mark or an override stay, and are counted", () => {
    const { removable, kept } = staleScheduleRows(annualFromJune, rows, today, expected)
    const ids = removable.map((r) => r.id)
    for (const keep of ['insure_2027-02', 'insure_2027-03', 'insure_2027-04', 'insure_2027-05', 'insure_2026-12', 'insure_2027-06', 'insure_2027-08_x5']) {
      expect(ids).not.toContain(keep)
    }
    expect(kept).toBe(4)
  })
  it('a schedule that still wants every row removes none', () => {
    const monthly = { ...annualFromJune, frequency: 'monthly', nextDue: null }
    expect(staleScheduleRows(monthly, rows, today, expected).removable).toEqual([])
  })
  it('a dormant bill is left to the dormant rule', () => {
    expect(staleScheduleRows({ ...annualFromJune, active: false }, rows, today, expected).removable).toEqual([])
  })
  it("another bill's rows are never considered", () => {
    const other = [{ ...mk(2027, 1), templateKey: 'water', id: 'water_2027-01' }]
    expect(staleScheduleRows(annualFromJune, other, today, expected).removable).toEqual([])
  })
  it('moving an every-two-weeks anchor keeps the rows: each is the nearest new date. Only a row beyond the new count goes, never a paid one', () => {
    const pay = { key: 'pay', type: 'Income', active: true, frequency: 'biweekly', anchorDate: '2026-07-16' }
    const pr = (id, dueDay, o = {}) => ({ id, templateKey: 'pay', year: 2027, month: 1, type: 'Income', amount: 0, dueDay, paid: false, notes: '', userOverride: false, ...o })
    // Jan 2027 under the new anchor (a Thursday): 14, 28
    const two = [pr('pay_2027-01', 12), pr('pay_2027-01_2', 26, { paid: true })]
    expect(staleScheduleRows(pay, two, today, () => [])).toEqual({ removable: [], kept: 0 })
    // three rows for two dates: the untouched one furthest from any date goes
    const three = [pr('pay_2027-01', 1), pr('pay_2027-01_2', 15), pr('pay_2027-01_3', 29, { paid: true })]
    expect(staleScheduleRows(pay, three, today, () => []).removable.map((r) => r.id)).toEqual(['pay_2027-01'])
    // and when the extra one is paid it stays, counted as kept
    const paidExtra = [pr('pay_2027-01', 1, { paid: true }), pr('pay_2027-01_2', 15), pr('pay_2027-01_3', 29)]
    expect(staleScheduleRows(pay, paidExtra, today, () => [])).toMatchObject({ removable: [], kept: 1 })
  })
})

describe('a due day typed into a row', () => {
  const row = { id: 'r', type: 'Expense', amount: -40, paid: false, notes: '', dueDay: null, userOverride: false }
  it('is marked as typed, so the 1st can be chosen on a bill with no day', () => {
    expect(planInstanceEdit(row, { dueDay: 1 })).toEqual({ dueDay: 1, dayByHand: true, userOverride: true })
    expect(planInstanceEdit({ ...row, dueDay: 1, dayByHand: true, userOverride: true }, { dueDay: 1 })).toEqual({})
  })
  it('clearing the day writes no mark, and a second change does not repeat it', () => {
    expect(planInstanceEdit({ ...row, dueDay: 7 }, { dueDay: null })).toEqual({ dueDay: null, userOverride: true })
    expect(planInstanceEdit({ ...row, dueDay: 7, dayByHand: true, userOverride: true }, { dueDay: 9 })).toEqual({ dueDay: 9 })
  })
  it('an untouched sheet writes nothing, whatever the row holds', () => {
    expect(planInstanceEdit(row, { amount: 40, paid: false, notes: '', dueDay: null })).toEqual({})
  })
})

describe('whether a saved bill change is a change of schedule', () => {
  const quarterly = { key: 'q', frequency: 'quarterly', nextDue: null }
  it('a first nextDue on a bill that had none is not', () => {
    expect(scheduleChanged(quarterly, { nextDue: { year: 2026, month: 12 } })).toBe(false)
    expect(scheduleChanged(quarterly, { nextDue: { year: 2026, month: 12 }, name: 'Insurance' })).toBe(false)
  })
  it('a moved nextDue, or any other schedule field, is', () => {
    expect(scheduleChanged({ ...quarterly, nextDue: { year: 2026, month: 12 } }, { nextDue: { year: 2027, month: 1 } })).toBe(true)
    expect(scheduleChanged(quarterly, { frequency: 'annual', nextDue: { year: 2026, month: 12 } })).toBe(true)
    for (const f of ['frequency', 'anchorDate', 'dueDay', 'dueDay2']) expect(scheduleChanged(quarterly, { [f]: 1 })).toBe(true)
    expect(scheduleChanged(quarterly, { name: 'x', amount: -5, autopay: true })).toBe(false)
  })
})

describe('billKeyOf: a bill\'s key from its name', () => {
  it('lower case and dashes, as addTemplate always made it', () => {
    expect(billKeyOf('Car Insurance')).toBe('car-insurance')
    expect(billKeyOf('  --Ünit 5-- ')).toBe('nit-5')
    expect(billKeyOf('x'.repeat(80))).toHaveLength(56)
  })
  it('empty for a name with no letter a to z or digit: no bill can be stored under it', () => {
    for (const n of ['🏦', '!!!', '日本', '  ', '-']) expect(billKeyOf(n)).toBe('')
  })
})

describe('Mission accomplished: marking a mission achieved by hand', () => {
  const today = { y: 2026, m: 12, day: 3 }
  const m = (status, extra = {}) => ({ id: 'm', description: 'Elm Street fence', targetAmount: 3000,
    targetDate: { year: 2027, month: 3 }, status, checked: status === 'active', resolvedAt: null, ...extra })
  const covered = () => 5000, short = () => 10, none = () => null

  it('an active (ticked or not, or with no status stored) or a lapsed mission can be marked; achieved and dropped ones cannot', () => {
    expect(canAccomplishMission(m('active'))).toBe(true)
    expect(canAccomplishMission(m('active', { checked: false }))).toBe(true)
    expect(canAccomplishMission({ ...m('active'), status: undefined })).toBe(true)
    expect(canAccomplishMission(m('lapsed'))).toBe(true)
    expect(canAccomplishMission(m('achieved'))).toBe(false)
    expect(canAccomplishMission(m('abandoned'))).toBe(false)
  })
  it('stores exactly what the app\'s own settlement stores for an achieved mission: the same fields, values and order', () => {
    const settled = missionSettlement(m('active', { targetDate: { year: 2026, month: 11 } }), today, covered, 1234)
    expect(settled.status).toBe('achieved')
    expect(missionAccomplishedFields(1234)).toEqual(settled)
    expect(Object.keys(missionAccomplishedFields(1234))).toEqual(Object.keys(settled))
    expect(missionAccomplishedFields(1234)).toEqual({ checked: false, status: 'achieved', resolvedAt: 1234 })
  })
  it('a mission marked by hand is never judged again, whatever the balance or the date', () => {
    for (const status of ['active', 'lapsed']) {
      for (const targetDate of [{ year: 2026, month: 11 }, { year: 2026, month: 12 }, { year: 2027, month: 3 }, null]) {
        const g = { ...m(status, { targetDate }), ...missionAccomplishedFields(1) }
        for (const when of [today, { y: 2027, m: 4, day: 1 }, { y: 2030, m: 1, day: 1 }]) {
          for (const bal of [covered, short, none]) expect(missionSettlement(g, when, bal, 99)).toBe(null)
        }
      }
    }
  })
  it('the tap offers Undo, and Undo covers exactly the three fields it writes', () => {
    for (const g of [m('active'), m('active', { checked: false }), m('lapsed', { targetDate: { year: 2026, month: 9 } }),
      m('active', { targetDate: { year: 2026, month: 11 } })]) {
      expect(missionEditUndo(g, missionAccomplishedFields(1), today, covered)).toEqual({ offer: true, keys: ['checked', 'status', 'resolvedAt'] })
    }
  })
  it('an achieved mission whose month has not passed, or that has no month, can be put back in play; one whose month has passed cannot', () => {
    expect(canReopenAchievedMission(m('achieved'), today)).toBe(true)
    expect(canReopenAchievedMission(m('achieved', { targetDate: { year: 2026, month: 12 } }), today)).toBe(true)
    expect(canReopenAchievedMission(m('achieved', { targetDate: null }), today)).toBe(true)
    expect(canReopenAchievedMission(m('achieved', { targetDate: undefined }), today)).toBe(true)
    expect(canReopenAchievedMission(m('achieved', { targetDate: { year: 2026, month: 11 } }), today)).toBe(false)
    expect(canReopenAchievedMission(m('achieved', { targetDate: { year: 2025, month: 12 } }), today)).toBe(false)
    for (const s of ['active', 'lapsed', 'abandoned', undefined]) expect(canReopenAchievedMission(m(s), today)).toBe(false)
  })
  it('putting it back makes it ticked and active again, and the app leaves it so until its month has passed', () => {
    for (const targetDate of [{ year: 2027, month: 3 }, { year: 2026, month: 12 }, null]) {
      const g = m('achieved', { targetDate, checked: false, resolvedAt: 7 })
      const fields = missionRestoreFields(g, today)
      expect(fields).toEqual({ status: 'active', checked: true, resolvedAt: null })
      expect(missionSettlement({ ...g, ...fields }, today, covered, 1)).toBe(null)
      expect(missionEditUndo(g, fields, today, covered)).toEqual({ offer: true, keys: ['status', 'checked', 'resolvedAt'] })
    }
  })
})
