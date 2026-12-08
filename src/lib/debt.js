// Which bills are debt payments: a loan, a mortgage, a car payment, a card being
// paid down. The owner says so with one switch on the bill's sheet, stored as
// `debtPayment: true` on the bill. Turning it off removes the field, so a bill
// reads exactly as it did before it was marked. A bill without the field is
// not a debt payment, everywhere. Only a bill money goes out on (an Expense)
// can be one: never a balance account, income or a transfer, and not an Expense
// filed under the category Transfer either, which every figure reads as a
// transfer (lib/advisor isTransfer) and so would never count.
export const canBeDebt = (t) => !!t && t.type === 'Expense' && t.category !== 'Transfer'
export const isDebtPayment = (t) => canBeDebt(t) && t.debtPayment === true

/** The marked bills, by key: { name, active, category }. */
export function debtBills(templates) {
  const out = new Map()
  for (const t of templates || []) {
    if (isDebtPayment(t) && t.key) out.set(t.key, { name: t.name, active: t.active !== false, category: t.category })
  }
  return out
}
