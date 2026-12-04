import { describe, it, expect, vi } from 'vitest'
import { accountsOf, planBalancesSave, saveBalancesWith } from './balances'
import { fakeRowStore } from './rowStore.fake'
import { writeSlots } from './offerWrite'

const bal = (id, amount, f = {}) => ({ id, name: `${id} Balance`, type: 'Balance', category: 'Balance', amount, ...f })
const rows = [
  bal('cedar', 4312.57, { estimated: true }),
  bal('larkspur', 15000, { estimated: true, userOverride: true }),
  bal('pine', 820),
  bal('aspen', 0, { estimated: true }),
]
const text = { cedar: '4312.57', larkspur: '15000', pine: '820', aspen: '0' }   // as the sheet opens

describe('the Accounts line', () => {
  it('adds every balance (savings included) and counts the carried-forward ones', () => {
    const a = accountsOf([...rows, { id: 'x', type: 'Expense', amount: -50, name: 'Bill' }])
    expect(a.rows.map((i) => i.id)).toEqual(['cedar', 'larkspur', 'pine', 'aspen'])
    expect(a.total).toBe(20132.57)
    expect(a.toRecord).toBe(3)
  })
  it('a month with no balances has none', () => {
    expect(accountsOf([{ id: 'x', type: 'Expense', amount: -50, name: 'Bill' }])).toEqual({ rows: [], total: 0, toRecord: 0 })
  })
})

describe('what one Save of the balances sheet writes', () => {
  it('a changed figure writes what typing it into the row writes: amount, recorded, by hand', () => {
    const p = planBalancesSave(rows, { ...text, cedar: '4,100.10' })
    expect(p.writes.find((w) => w.id === 'cedar')).toEqual({ id: 'cedar', patch: { amount: 4100.1, estimated: false, userOverride: true } })
  })
  it('a changed figure on a recorded row: amount and by hand (it was already recorded)', () => {
    const p = planBalancesSave(rows, { ...text, pine: '900' })
    expect(p.writes.find((w) => w.id === 'pine').patch).toEqual({ amount: 900, estimated: false, userOverride: true })
  })
  it('an unchanged carried-forward figure is marked recorded, and kept from later fill-ins', () => {
    const p = planBalancesSave(rows, text)
    expect(p.writes).toEqual([
      { id: 'cedar', patch: { estimated: false, userOverride: true } },
      { id: 'larkspur', patch: { estimated: false } },                // already by hand: not written again
      { id: 'aspen', patch: { estimated: false, userOverride: true } }, // a confirmed $0 is a figure
    ])
  })
  it('an unchanged recorded figure writes nothing', () => {
    expect(planBalancesSave([rows[2]], { pine: '820' }).writes).toEqual([])
    expect(planBalancesSave([rows[2]], { pine: '820.00' }).writes).toEqual([])
  })
  it('a blank field writes nothing: the account is left exactly as it was, estimate and all', () => {
    const p = planBalancesSave(rows, { ...text, cedar: '', aspen: '   ' })
    expect(p.writes.map((w) => w.id)).toEqual(['larkspur'])
    expect(planBalancesSave(rows, {}).writes).toEqual([])
  })
  it('a negative figure is stored negative (an overdrawn account)', () => {
    const p = planBalancesSave(rows, { ...text, pine: '-125.40' })
    expect(p.writes.find((w) => w.id === 'pine').patch).toEqual({ amount: -125.4, estimated: false, userOverride: true })
    expect(planBalancesSave(rows, { ...text, pine: '(125.40)' }).writes.find((w) => w.id === 'pine').patch.amount).toBe(-125.4)
  })
  it('a sum is worked out', () => {
    expect(planBalancesSave([rows[2]], { pine: '=800+20.5' }).writes[0].patch.amount).toBe(820.5)
  })
  it('text it cannot read refuses the whole save and says which field', () => {
    const p = planBalancesSave(rows, { ...text, cedar: '4300', pine: '8 20' })
    expect(p).toEqual({ problems: { pine: 'unreadable' }, writes: [] })
  })
  it('one Save is one list of writes, at most one per row', () => {
    const p = planBalancesSave(rows, { cedar: '1', larkspur: '2', pine: '3', aspen: '4' })
    expect(p.writes.map((w) => w.id)).toEqual(['cedar', 'larkspur', 'pine', 'aspen'])
  })
})

describe('the accounts come in the Grouped card\'s order', () => {
  it('the month\'s own order (balances have no due day), never re-sorted by name', () => {
    const list = [bal('pine', 1), { id: 'x', type: 'Expense', amount: -5, name: 'Bill', dueDay: 2 }, bal('cedar', 2), bal('aspen', 3)]
    expect(accountsOf(list).rows.map((i) => i.id)).toEqual(['pine', 'cedar', 'aspen'])
  })
  it('a balance with a due day sorts by it, as the card sorts every group', () => {
    expect(accountsOf([bal('pine', 1), bal('cedar', 2, { dueDay: 1 })]).rows.map((i) => i.id)).toEqual(['cedar', 'pine'])
  })
})

describe('one Save, handed to the database', () => {
  const stored = {
    cedar: { name: 'Cedar Balance', type: 'Balance', amount: 4638, estimated: true, userOverride: false },
    larkspur: { name: 'Larkspur Savings Balance', type: 'Balance', amount: 15632, estimated: true },   // no userOverride at all
    pine: { name: 'Pine Balance', type: 'Balance', amount: 2071, estimated: false, userOverride: true },
  }
  const setup = () => {
    const store = fakeRowStore(stored)
    const byId = new Map(Object.entries(stored).map(([id, d]) => [id, { id, ...d }]))
    const rows = [...byId.values()]
    return { store, byId, rows }
  }

  it('is one batch holding exactly the planned patches', async () => {
    const { store, byId, rows } = setup()
    const plan = planBalancesSave(rows, { cedar: '4105.22', larkspur: '15632', pine: '2071' })
    const { write, action } = saveBalancesWith(store, byId, plan.writes)
    await write
    expect(store.calls).toEqual([['update', [
      { id: 'cedar', patch: { amount: 4105.22, estimated: false, userOverride: true } },
      { id: 'larkspur', patch: { estimated: false, userOverride: true } },
    ]]])
    expect(action.label).toBe('Saved 2 balances')
  })
  it('Undo puts every field back exactly, removing a userOverride the row never had', async () => {
    const { store, byId, rows } = setup()
    const before = structuredClone(Object.fromEntries(store.rows))
    const { write, action } = saveBalancesWith(store, byId, planBalancesSave(rows, { cedar: '4105.22', larkspur: '15632' }).writes)
    await write
    expect(store.rows.get('larkspur').userOverride).toBe(true)
    await action.undo()
    expect(Object.fromEntries(store.rows)).toEqual(before)
    expect('userOverride' in store.rows.get('larkspur')).toBe(false)
    expect(store.rows.get('cedar').userOverride).toBe(false)
  })
  it('a row that is not stored: nothing at all is written', () => {
    const { store, byId } = setup()
    expect(() => saveBalancesWith(store, byId, [
      { id: 'cedar', patch: { estimated: false } }, { id: 'gone', patch: { amount: 1 } },
    ])).toThrow(/no stored row gone/)
    expect(store.calls).toEqual([])
  })
  it('nothing to write is refused rather than sent as an empty batch', () => {
    const { store, byId } = setup()
    expect(() => saveBalancesWith(store, byId, [])).toThrow(/nothing to write/)
    expect(store.calls).toEqual([])
  })
  it('a refused batch writes nothing and its promise says so', async () => {
    const { store, byId, rows } = setup()
    const before = structuredClone(Object.fromEntries(store.rows))
    store.refuseNext()
    const { write } = saveBalancesWith(store, byId, planBalancesSave(rows, { cedar: '1' }).writes)
    await expect(write).rejects.toThrow(/refused/)
    expect(Object.fromEntries(store.rows)).toEqual(before)
  })
  it('through the screen\'s wiring: refused or failed on the phone, the Undo goes and each is said in its own words', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const [fail, said] of [['refuseNext', 'refused by the server'], ['breakNext', 'went wrong on this phone']]) {
      const { store, byId, rows } = setup()
      const screen = { undo: null, notice: null }
      const slots = writeSlots((v) => { screen.undo = typeof v === 'function' ? v(screen.undo) : v }, (v) => { screen.notice = v })
      store[fail]()
      slots.offer(saveBalancesWith(store, byId, planBalancesSave(rows, { cedar: '1' }).writes), 'refused by the server', 'went wrong on this phone')
      expect(screen.undo.label).toBe('Saved 1 balance')
      await new Promise((r) => setTimeout(r, 0))
      expect([screen.undo, screen.notice.text]).toEqual([null, said])
    }
    errors.mockRestore()
  })
})
