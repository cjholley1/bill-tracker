import { PROPERTY_CATEGORIES } from './status'
import { trailingMonths, monthKey, cmpMonth } from './dates'

export const forMonth = (instances, y, m) =>
  instances.filter((i) => i.year === y && i.month === m)

// Sign is derived from `type`, never trusted from the stored value. One row
// saved with the wrong sign used to flip a whole month's net from red to green.
export function monthTotals(list) {
  let income = 0, expense = 0
  for (const i of list) {
    if (i.type === 'Income') income += Math.abs(i.amount)
    else if (i.type === 'Expense') expense += i.isCredit ? Math.abs(i.amount) : -Math.abs(i.amount)
  }
  return { income, expense, net: income + expense }
}

export function billProgress(list) {
  const bills = list.filter((i) => i.type === 'Expense' && i.amount !== 0 && !i.isCredit)
  const paid = bills.filter((i) => i.paid)
  const paidAmt = paid.reduce((s, i) => s + Math.abs(i.amount), 0)
  const totalAmt = bills.reduce((s, i) => s + Math.abs(i.amount), 0)
  return { count: bills.length, paidCount: paid.length, paidAmt, totalAmt, remainingAmt: totalAmt - paidAmt }
}

// map of "YYYY-MM" -> instance list
export function byMonth(instances) {
  const map = new Map()
  for (const i of instances) {
    const k = monthKey(i.year, i.month)
    if (!map.has(k)) map.set(k, [])
    map.get(k).push(i)
  }
  return map
}

/**
 * Unpaid bills from months already gone by. Nothing used to surface these -- once
 * the calendar flipped, a missed bill simply vanished from every screen.
 */
export function missedBills(instances, today, limitMonths = 18) {
  const floor = today.y * 12 + today.m - limitMonths
  return instances
    .filter((i) =>
      i.type === 'Expense' && !i.paid && i.amount !== 0 && !i.isCredit &&
      cmpMonth(i.year, i.month, today.y, today.m) < 0 &&
      i.year * 12 + i.month >= floor)
    .sort((a, b) => (b.year * 12 + b.month) - (a.year * 12 + a.month) || (a.dueDay ?? 99) - (b.dueDay ?? 99))
}

export function monthlySeries(instances, months, filterFn, valueFn = (i) => i.amount) {
  const map = byMonth(instances)
  return months.map(({ y, m }) => {
    const list = (map.get(monthKey(y, m)) || []).filter(filterFn)
    return { y, m, value: list.reduce((s, i) => s + valueFn(i), 0) }
  })
}

export function propertyStats(instances, propName, today) {
  const months = trailingMonths(12, today)
  const map = byMonth(instances)
  let income = 0, expense = 0, mortgage = 0, rentMonths = 0
  for (const { y, m } of months) {
    const list = (map.get(monthKey(y, m)) || []).filter((i) => i.category === propName)
    let mi = 0
    for (const i of list) {
      if (i.type === 'Income') { income += Math.abs(i.amount); if (i.paid && i.amount) mi += Math.abs(i.amount) }
      else if (i.type === 'Expense') {
        const amt = i.isCredit ? Math.abs(i.amount) : -Math.abs(i.amount)
        expense += amt
        if (/mortgage|heloc/i.test(i.name)) mortgage += amt
      }
    }
    if (mi > 0) rentMonths++
  }
  const cashflow = income + expense
  const noi = cashflow - mortgage // add debt service back out
  return { income, expense, cashflow, mortgage, noi, rentMonths, months: months.length,
    cashflowMonthly: cashflow / (months.length || 1) }
}
