import { accountKindOf } from './projections'
import { monthTotals } from './calc'
import { sumCents } from './money'
import { isNoBillRefund } from './status'
import { towardSavings } from './savings'

// "After bills" on the Month summary: roughly what the accounts will hold once
// this month's bills and income have all gone through. Display only.
//
// Which accounts it counts is one decision, made here and nowhere else:
//   'all'        every account, savings included: the balances on the 1st
//                plus this month's net (income − bills). A transfer moves
//                money between the owner's own accounts, so it changes nothing.
//   'spendable'  every account except savings: money set aside is not money
//                to spend. Transfers then count, each in its direction as
//                lib/savings reads it (towardSavings, the one place the
//                stored sign is interpreted): money going INTO savings comes
//                off; money coming back OUT of savings adds.
export const READINGS = ['all', 'spendable']
export const AFTER_BILLS_READING = 'spendable'
//
// Either way:
//   - It starts from the balances on the 1st (the app's balances are
//     start-of-month figures). A balance still carried forward is last
//     month's figure, not a reading on the 1st; the result says so.
//   - Bills count whether paid or not. A refund adds, as a credit does in
//     every month total.
//   - Money expected but not yet ticked as in (income, a refund added with no
//     bill and not yet received, a transfer back from savings) is in the
//     figure, and `toCome` says how much of it there is, so it is never
//     counted as present without saying so. A credit against a bill is not
//     money to come: main has always shown it as done, ticked or not.
//   - It is before everyday spending (groceries, fuel), which has no rows.
// It is shown only where there is a start to work from: not for a month that
// has not begun (its balances can only be last month's carried forward) and
// not where no account is counted.

/** A row's account kind, from its bill, or from its own name if the bill is gone. */
export const rowKind = (templateByKey) => (i) => accountKindOf(templateByKey.get(i.templateKey) || { name: i.name })

const isTransfer = (i) => i.type !== 'Balance' && (i.type === 'Transfer' || i.category === 'Transfer')
const amt = (i) => Number(i.amount) || 0

/**
 * `rows` are one month's rows; `kindOf(row)` says 'savings' or 'checking';
 * `rel` is the month against today (-1 past, 0 current, 1 future); `reading`
 * is 'all' or 'spendable' (above).
 * Returns { show, net, ... }:
 *   show        false: show net (income − bills) instead; `why` says why
 *   reading     which accounts are counted
 *   value       the After bills figure
 *   start       what the counted accounts held on the 1st
 *   net         this month's income − bills (transfers are not in it)
 *   intoSavings what transfers move into savings this month ('spendable' only)
 *   fromSavings what transfers bring back out of savings ('spendable' only)
 *   toCome      money in the figure that is not ticked as in yet
 *   carried     how many counted balances are carried forward, not recorded
 *   estimated   carried > 0
 *   savings     how many savings balances were left out
 *   noAmount    bills with no figure yet (so not in it)
 *   noAmountTransfers  transfers with no figure yet ('spendable' only)
 *   onCards     bills on a card (lib/paidWith.js): not in the figure, their card payment is
 *   onCardsLoose  of those, the ones whose card has no payment to be counted in
 *               (`cardHolds`, lib/paidWith cardHoldsRow): in no card payment either
 */
export function afterBills(rows, { kindOf, rel, reading = AFTER_BILLS_READING, cardHolds = () => true }) {
  if (!READINGS.includes(reading)) throw new Error(`afterBills: no reading "${reading}"`)
  const { net } = monthTotals(rows.filter((i) => !isTransfer(i)))
  if (rel > 0) return { show: false, why: 'not-begun', net }
  const balances = rows.filter((i) => i.type === 'Balance')
  const spendable = reading === 'spendable'
  const counted = spendable ? balances.filter((i) => kindOf(i) !== 'savings') : balances
  if (!counted.length) return { show: false, why: 'no-balance', net }
  const start = sumCents(counted.map(amt))   // an overdrawn account counts against it
  const transfers = spendable ? rows.filter(isTransfer) : []
  const toward = (i) => towardSavings(amt(i))
  const intoSavings = sumCents(transfers.filter((i) => toward(i) > 0).map(toward))
  const fromSavings = sumCents(transfers.filter((i) => toward(i) < 0).map((i) => -toward(i)))
  const toCome = sumCents([
    ...rows.filter((i) => i.type === 'Income' && !i.paid).map((i) => Math.abs(amt(i))),
    ...rows.filter((i) => isNoBillRefund(i) && !i.paid).map((i) => Math.abs(amt(i))),
    ...transfers.filter((i) => toward(i) < 0 && !i.paid).map((i) => -toward(i)),
  ])
  const carried = counted.filter((i) => i.estimated).length
  return {
    show: true,
    reading,
    value: sumCents([start, net, -intoSavings, fromSavings]),
    start, net, intoSavings, fromSavings, toCome,
    carried,
    estimated: carried > 0,
    savings: balances.length - counted.length,
    // A bill on a card is not in the figure with or without an amount.
    noAmount: rows.filter((i) => i.type === 'Expense' && !i.isCredit && !i.onCard && !isTransfer(i) && !amt(i)).length,
    noAmountTransfers: transfers.filter((i) => !amt(i)).length,
    onCards: rows.filter((i) => i.onCard && i.type === 'Expense' && !i.isCredit && amt(i)).length,
    onCardsLoose: rows.filter((i) => i.onCard && i.type === 'Expense' && !i.isCredit && amt(i) && !cardHolds(i)).length,
  }
}
