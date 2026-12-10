import { describe, it, expect, vi } from 'vitest'
import { offerWrite, restoreFields, writeSlots, refusedByServer, FAILED } from './offerWrite'
import { fakeRowStore } from './rowStore.fake'

// The Undo slot as DataContext keeps it: a value, set directly or from the current one.
const slot = () => {
  const s = { cur: null }
  s.set = (v) => { s.cur = typeof v === 'function' ? v(s.cur) : v }
  return s
}
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('a change offered without waiting for the server', () => {
  it('offers its Undo at once, before the server answers', () => {
    const u = slot()
    const action = { label: 'Saved 2 balances', undo: () => {} }
    offerWrite({ write: new Promise(() => {}), action }, { setUndo: u.set, notify: () => {}, refused: 'x' })
    expect(u.cur).toBe(action)
  })
  it('a refused change: its Undo is withdrawn and the refusal is said', async () => {
    const u = slot()
    const notify = vi.fn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const action = { label: 'Added: Gutter repair', undo: () => {} }
    offerWrite({ write: Promise.reject(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' })), action },
      { setUndo: u.set, notify, refused: 'Gutter repair was not added.' })
    await settle()
    expect(u.cur).toBe(null)
    expect(notify).toHaveBeenCalledWith('Gutter repair was not added.')
    errors.mockRestore()
  })
  it('a refusal never takes away the Undo of a change made since', async () => {
    const u = slot()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    let refuse
    const write = new Promise((_, reject) => { refuse = reject })
    const mine = { label: 'Saved 3 balances', undo: () => {} }
    offerWrite({ write, action: mine }, { setUndo: u.set, notify: () => {}, refused: 'x' })
    const newer = { label: 'Marked paid: Electric Co-op', undo: () => {} }
    u.set(newer)
    refuse(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }))
    await settle()
    expect(u.cur).toBe(newer)
    errors.mockRestore()
  })
  it('a change the server takes leaves the Undo up and says nothing', async () => {
    const u = slot()
    const notify = vi.fn()
    const action = { label: 'Saved 1 balance', undo: () => {} }
    await offerWrite({ write: Promise.resolve(), action }, { setUndo: u.set, notify, refused: 'x' })
    await settle()
    expect(u.cur).toBe(action)
    expect(notify).not.toHaveBeenCalled()
  })
})

describe('who a failure is blamed on', () => {
  it('the server, only for the codes Firestore gives a write the server turned down', () => {
    for (const code of ['permission-denied', 'unauthenticated', 'not-found', 'failed-precondition', 'aborted']) {
      expect(refusedByServer({ code })).toBe(true)
    }
  })
  it('the usage limit (resource-exhausted) is never called a refusal: it has its own words, in local time', async () => {
    expect(refusedByServer({ code: 'resource-exhausted' })).toBe(false)
    const u = slot()
    const notify = vi.fn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const action = { label: 'Added: Gutter repair', undo: () => {} }
    offerWrite({ write: Promise.reject(Object.assign(new Error('Quota exceeded.'), { code: 'resource-exhausted' })), action },
      { setUndo: u.set, notify, refused: 'Gutter repair was not added: the server refused it.', failed: 'Gutter repair was not added: it went wrong on this phone.' })
    await settle()
    errors.mockRestore()
    const [[words]] = notify.mock.calls
    expect(words).toMatch(/^That change was not made: the database's usage limit was reached, so it is back as it was\. Most often that is the free plan's daily limit, which starts again at midnight Pacific time: \d{1,2}:\d\d [AP]M (today|tomorrow), your time\. Try again after that\.$/)
    expect(words).not.toMatch(/refused|on this phone/)
    expect(u.cur).toBe(null)
  })
  it('never for bad data caught on the phone, a plain error, or nothing at all', () => {
    for (const e of [{ code: 'invalid-argument' }, new TypeError('x'), new Error('x'), undefined, null]) expect(refusedByServer(e)).toBe(false)
  })
  it('a change that went wrong before it was sent is said in its own words, not as a refusal', async () => {
    const u = slot()
    const notify = vi.fn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const action = { label: 'Added: Gutter repair', undo: () => {} }
    offerWrite({ write: Promise.reject(new TypeError('x')), action },
      { setUndo: u.set, notify, refused: 'Gutter repair was not added: the server refused it.', failed: 'Gutter repair was not added: it went wrong on this phone.' })
    await settle()
    expect(notify).toHaveBeenCalledWith('Gutter repair was not added: it went wrong on this phone.')
    expect(u.cur).toBe(null)
    offerWrite({ write: Promise.reject(new TypeError('x')), action }, { setUndo: u.set, notify, refused: 'the server refused it' })
    await settle()
    expect(notify).toHaveBeenLastCalledWith(FAILED)
    expect(FAILED).not.toMatch(/server refused/)
    errors.mockRestore()
  })
})

// DataContext keeps its Undo slot and notice with useState and hands both
// setters to writeSlots; these are the same setters' semantics.
const screen = () => {
  const s = { undo: null, notice: null }
  s.setUndo = (v) => { s.undo = typeof v === 'function' ? v(s.undo) : v }
  s.setNotice = (v) => { s.notice = typeof v === 'function' ? v(s.notice) : v }
  return s
}

describe('DataContext\'s wiring (writeSlots) against a store that rejects', () => {
  const row = { cedar: { amount: 4638, estimated: true } }
  const change = (store) => ({
    write: store.update([{ id: 'cedar', patch: { amount: 4105.22, estimated: false } }]),
    action: { label: 'Saved 1 balance', at: 1, undo: () => store.update([{ id: 'cedar', patch: { amount: 4638, estimated: true } }]) },
  })
  it('a server refusal: nothing stored, the Undo withdrawn, the refusal said', async () => {
    const s = screen()
    const slots = writeSlots(s.setUndo, s.setNotice)
    const store = fakeRowStore(row)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    store.refuseNext()
    const made = change(store)
    const write = slots.offer(made, 'Not saved: the server refused it.', 'Not saved: it went wrong on this phone.')
    expect(s.undo).toBe(made.action)                  // offered at once
    await expect(write).rejects.toThrow()
    await settle()
    expect(store.rows.get('cedar')).toEqual(row.cedar)
    expect(s.undo).toBe(null)
    expect(s.notice.text).toBe('Not saved: the server refused it.')
    slots.dismissNotice()
    expect(s.notice).toBe(null)
    errors.mockRestore()
  })
  it('a failure on the phone: the Undo withdrawn, said without blaming the server', async () => {
    const s = screen()
    const slots = writeSlots(s.setUndo, s.setNotice)
    const store = fakeRowStore(row)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    store.breakNext()
    slots.offer(change(store), 'Not saved: the server refused it.', 'Not saved: it went wrong on this phone.')
    await settle()
    expect(s.undo).toBe(null)
    expect(s.notice.text).toBe('Not saved: it went wrong on this phone.')
    errors.mockRestore()
  })
  it('a refusal arriving after a newer change leaves that change\'s Undo alone', async () => {
    const s = screen()
    const slots = writeSlots(s.setUndo, s.setNotice)
    const store = fakeRowStore(row)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    store.refuseNext()
    slots.offer(change(store), 'Not saved: the server refused it.')
    const newer = { label: 'Marked paid: Electric Co-op', at: 2, undo: () => {} }
    s.setUndo(newer)
    await settle()
    expect(s.undo).toBe(newer)
    expect(s.notice.text).toBe('Not saved: the server refused it.')
    errors.mockRestore()
  })
  it('retireUndo retires the action it is given and no other', () => {
    const s = screen()
    const { retireUndo } = writeSlots(s.setUndo, s.setNotice)
    const old = { label: 'a' }
    const newer = { label: 'b' }
    s.setUndo(newer)
    retireUndo(old)
    expect(s.undo).toBe(newer)
    retireUndo(null)
    expect(s.undo).toBe(newer)
    retireUndo(newer)
    expect(s.undo).toBe(null)
  })
})

describe('what puts fields back', () => {
  const GONE = Symbol('remove this field')
  it('a field the document had goes back to its value; one it never had is removed', () => {
    expect(restoreFields({ amount: 4638, estimated: true }, ['amount', 'estimated', 'userOverride'], () => GONE))
      .toEqual({ amount: 4638, estimated: true, userOverride: GONE })
  })
  it('false and 0 are values, not absences', () => {
    expect(restoreFields({ userOverride: false, amount: 0 }, ['userOverride', 'amount'], () => GONE))
      .toEqual({ userOverride: false, amount: 0 })
  })
})
