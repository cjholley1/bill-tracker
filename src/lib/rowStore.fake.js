// A stand-in for DataContext's rowStore in tests: the month rows in memory,
// with every call recorded. A batch is applied whole or not at all, a field
// set to the remove marker is removed. `refuseNext()` makes the next call fail
// the way a server refusal does (nothing written, the promise rejects with a
// server code); `breakNext()` makes it fail on the phone, before sending (an
// error with no server code).
export const GONE = Symbol('remove this field')

export function fakeRowStore(docs = {}) {
  const rows = new Map(Object.entries(docs).map(([id, d]) => [id, { ...d }]))
  const calls = []
  let refuse = null
  const answer = (apply) => {
    if (refuse) { const e = refuse; refuse = null; return Promise.reject(e) }
    apply()
    return Promise.resolve()
  }
  const patched = (cur, patch) => {
    const next = { ...cur }
    for (const [k, v] of Object.entries(patch)) { if (v === GONE) delete next[k]; else next[k] = v }
    return next
  }
  return {
    rows, calls,
    refuseNext: () => { refuse = Object.assign(new Error('refused'), { code: 'permission-denied' }) },
    breakNext: () => { refuse = new TypeError('Cannot read properties of undefined') },
    deleted: () => GONE,
    update: (list) => {
      calls.push(['update', list])
      return answer(() => {
        for (const { id } of list) if (!rows.has(id)) throw new Error(`no row ${id}`)
        for (const { id, patch } of list) rows.set(id, patched(rows.get(id), patch))
      })
    },
    set: (id, data) => { calls.push(['set', id, data]); return answer(() => rows.set(id, { ...data })) },
    remove: (id) => { calls.push(['remove', id]); return answer(() => rows.delete(id)) },
  }
}
