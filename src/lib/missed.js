import { sumCents } from './money'

// The missed-bills sheet: the rows it was opened with, grouped by month.
// Display only: nothing here writes.

/**
 * `ids` are the rows the sheet was opened with, in the order the banner
 * listed them; `rows` are today's rows. A row that has since been deleted is
 * dropped; one that has since been ticked stays, so a wrong tick can be undone
 * from the same place. Months come newest first; within a month the rows
 * keep their order. `due` is what is still unpaid in that month.
 */
export function missedGroups(ids, rows) {
  const byId = new Map(rows.map((i) => [i.id, i]))
  const months = new Map()
  for (const id of ids || []) {
    const i = byId.get(id)
    if (!i) continue
    const k = i.year * 12 + i.month
    if (!months.has(k)) months.set(k, { y: i.year, m: i.month, rows: [] })
    months.get(k).rows.push(i)
  }
  return [...months.entries()].sort((a, b) => b[0] - a[0]).map(([, g]) => ({
    ...g, due: sumCents(g.rows.filter((i) => !i.paid && !i.onCard).map((i) => Math.abs(i.amount))),
  }))
}

/** How many of the sheet's rows are still unpaid. */
export const unpaidCount = (groups) => groups.reduce((n, g) => n + g.rows.filter((i) => !i.paid && !i.onCard).length, 0)
