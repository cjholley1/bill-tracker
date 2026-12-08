// Past months entries whose landing the sheet must account for, by bill, held in memory only
// (closing the app forgets them, like drafts):
//   asked  entries a Save asked for whose landing this phone cannot vouch for: its answer was lost
//          ('unsure'), or they were found already just as asked ('same')
//   wrote  entries a Save wrote whose Undo did not go through (no connection, or its own answer
//          lost), so the person is told to take them out from the sheet (until the app is closed)
// While one is stored exactly as it was asked or written, its month says so and has Remove
// (PastMonthsSheet; DataContext removePastEntry).
const asked = new Map()
const wrote = new Map()
const of = (m, key) => m.get(key) || new Map()
const put = (m, key, v) => { if (v.size) m.set(key, v); else m.delete(key) }

export const pastAskedOf = (key) => of(asked, key)
export const pastWroteOf = (key) => of(wrote, key)

/** After a Save of bill `key` that asked for `planned` ([{ id, data }]) and answered `o`. */
export function notePastSave(key, planned, o) {
  const m = new Map(of(asked, key))
  if (o.status === 'unsure') for (const p of planned) m.set(p.id, p.data)
  if (o.status === 'saved') {
    for (const id of [...o.written, ...o.left]) m.delete(id)
    for (const id of o.same || []) { const p = planned.find((x) => x.id === id); if (p) m.set(id, p.data) }
  }
  put(asked, key, m)
  // A Save that wrote an entry again has its own Undo for it.
  if (o.status === 'saved' && wrote.has(key)) {
    const w = new Map(wrote.get(key))
    for (const id of o.written) w.delete(id)
    put(wrote, key, w)
  }
}

/** After the Undo of a Save of bill `key` that did not go through: the rows it wrote ([{ id, data }]). */
export function notePastWrote(key, rows) {
  const m = new Map(of(wrote, key))
  for (const { id, data } of rows) m.set(id, data)
  put(wrote, key, m)
}

// For tests.
export function _clearPastAsked() { asked.clear(); wrote.clear() }
