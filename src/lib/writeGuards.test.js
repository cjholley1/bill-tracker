import { describe, it, expect } from 'vitest'
import { initializeApp } from 'firebase/app'
import { initializeFirestore, doc, writeBatch, connectFirestoreEmulator } from 'firebase/firestore'
import { signed, templateChanges, dormantRemovable, amountFollowsTemplate, earlierFigures, autoMarkable, planInstanceEdit, withoutId } from './writeGuards'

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

  it('Income, Balance and negative Transfer templates are no-ops too', () => {
    for (const [type, amount] of [['Income', 900], ['Balance', 50], ['Transfer', -200], ['Transfer', 200]]) {
      const t = { ...rent, name: 'X', type, amount }
      expect(templateChanges(t, formOf(t, { amount: Math.abs(amount) }))).toEqual({})
    }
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

  it('a Transfer saved untouched is not flipped to positive', () => {
    const tr = { id: 't', type: 'Transfer', amount: -300, paid: false, notes: '', dueDay: 1 }
    expect(planInstanceEdit(tr, { notes: '', paid: false, amount: 300, dueDay: 1 })).toEqual({})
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
