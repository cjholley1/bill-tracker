// Past months entries whose landing the sheet must account for, by bill, held in memory only
// (closing the app forgets them, like drafts):
//   asked  entries a Save asked for whose landing this phone cannot vouch for: its answer was lost
//          ('unsure'), or they were found already just as asked ('same')
//   wrote  entries a Save wrote whose Undo did not go through (no connection, or its own answer
//          lost), so the person is told to take them out from the sheet (until the app is closed)
//   late   entries a Save wrote whose answer came too late to offer an Undo: after the app had
//          stopped waiting for it (lib/txLimit), or after the sign-in on this phone changed
// While one is stored exactly as it was asked or written, its month says so and has Remove
// (PastMonthsSheet; DataContext removePastEntry).
const asked = new Map()
const wrote = new Map()
const late = new Map()
const of = (m, key) => m.get(key) || new Map()
const put = (m, key, v) => { if (v.size) m.set(key, v); else m.delete(key) }

export const pastAskedOf = (key) => of(asked, key)
export const pastWroteOf = (key) => of(wrote, key)
export const pastLateOf = (key) => of(late, key)

/** After a Save of bill `key` wrote `rows` ([{ id, data }]) with an answer too late for an Undo. */
export function notePastLate(key, rows) {
  const m = new Map(of(late, key))
  const a = new Map(of(asked, key))
  for (const { id, data } of rows) { m.set(id, data); a.delete(id) }
  put(late, key, m)
  put(asked, key, a)
}

/** After a Save of bill `key` that asked for `planned` ([{ id, data }]) and answered `o`. */
export function notePastSave(key, planned, o) {
  const m = new Map(of(asked, key))
  // An entry the same Save is already known to have written late is not in doubt.
  if (o.status === 'unsure') for (const p of planned) if (!of(late, key).has(p.id)) m.set(p.id, p.data)
  if (o.status === 'saved') {
    for (const id of [...o.written, ...o.left]) m.delete(id)
    for (const id of o.same || []) { const p = planned.find((x) => x.id === id); if (p) m.set(id, p.data) }
  }
  put(asked, key, m)
  // A Save that wrote an entry again has its own Undo for it.
  // (Not one that ended after the sign-in changed, `noUndo`: its rows are noted late instead.)
  if (o.status === 'saved' && !o.noUndo) {
    for (const m of [wrote, late]) {
      if (!m.has(key)) continue
      const w = new Map(m.get(key))
      for (const id of o.written) w.delete(id)
      put(m, key, w)
    }
  }
}

/** After the Undo of a Save of bill `key` that did not go through: the rows it wrote ([{ id, data }]). */
export function notePastWrote(key, rows) {
  const m = new Map(of(wrote, key))
  for (const { id, data } of rows) m.set(id, data)
  put(wrote, key, m)
}

// For tests.
export function _clearPastAsked() { asked.clear(); wrote.clear(); late.clear() }
