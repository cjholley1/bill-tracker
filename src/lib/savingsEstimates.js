// Estimated savings balances already in the store, checked against the rule
// for carrying transfers into them.
//
// When a month is opened before its savings balance is recorded, the app
// writes that balance as last month's plus what last month moved into savings,
// stamped `estimated`. It writes it once, when the row is missing, and never
// rewrites it: the estimate is replaced only when a real figure is typed. Until
// this rule changed, "what last month moved" was the size of every ticked
// transfer, so money taken OUT of savings was added too. Now each transfer
// counts in its direction (lib/savings). Estimates written under the old rule
// stay as they were written.
//
// estimateDrift works out, for every stored estimate, what each rule would have
// written from the rows now in the store, and sorts the estimates by whether the
// stored figure is what the new rule gives. Pure: it reads, it never writes.

import { accountKindOf } from './projections'
import { transferKeys, carriedIntoSavings } from './savings'
import { isAdhoc } from './frequency'
import { MONTHS } from './dates'

const cents = (n) => Math.round((Number(n) || 0) * 100)
const ym = (i) => i.year * 12 + i.month
const label = (i) => `${MONTHS[i.month - 1]} ${String(i.year).slice(2)}`

/** What the app carried before this change: the size of every ticked transfer. */
export function carriedBySize(instances, keys, y, m) {
  let sum = 0
  for (const i of instances) {
    if (i.year !== y || i.month !== m || !i.paid || !keys.has(i.templateKey)) continue
    sum += Math.abs(i.amount || 0)
  }
  return sum
}

/**
 * For each savings account, its stored estimates sorted into:
 *   matches      the stored figure is what the new rule gives
 *   ruleChange   it differs, and it is exactly what the old rule gave: the
 *                change of rule alone makes it wrong
 *   otherwise    it differs, and the old rule does not give it either (a row
 *                ticked after the month was opened, a bill figure typed over it)
 *   notCarried   no month before it, so it was filled in from the bill's own
 *                figure and no transfer ever reached it
 * Each list holds month labels ("DEC 26"), never amounts. `accounts` are
 * numbered, never named.
 */
export function estimateDrift(templates, instances) {
  const keys = transferKeys(templates)
  const accounts = templates.filter((t) => t.type === 'Balance' && accountKindOf(t) === 'savings')
  return accounts.map((t, n) => {
    const rows = new Map(instances
      .filter((i) => i.templateKey === t.key && !isAdhoc(i.id || ''))
      .map((i) => [ym(i), i]))
    const memo = { size: new Map(), direction: new Map() }
    const carry = {
      size: (i) => carriedBySize(instances, keys, i.year, i.month),
      direction: (i) => carriedIntoSavings(instances, keys, i.year, i.month),
    }
    // The figure a rule would have written in this row, chaining back through
    // the estimates before it to the last recorded balance.
    const expected = (row, rule) => {
      if (!row.estimated) return Number(row.amount) || 0
      const prev = rows.get(ym(row) - 1)
      if (!prev) return Number(row.amount) || 0
      if (!memo[rule].has(ym(row))) memo[rule].set(ym(row), expected(prev, rule) + carry[rule](prev))
      return memo[rule].get(ym(row))
    }
    const out = { account: `savings account ${n + 1}`, estimates: 0, matches: [], ruleChange: [], otherwise: [], notCarried: [] }
    for (const row of [...rows.values()].sort((a, b) => ym(a) - ym(b))) {
      if (!row.estimated) continue
      out.estimates++
      if (!rows.has(ym(row) - 1)) { out.notCarried.push(label(row)); continue }
      const stored = cents(row.amount)
      if (cents(expected(row, 'direction')) === stored) out.matches.push(label(row))
      else if (cents(expected(row, 'size')) === stored) out.ruleChange.push(label(row))
      else out.otherwise.push(label(row))
    }
    return out
  })
}
