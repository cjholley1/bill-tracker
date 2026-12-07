import { useState } from 'react'
import { MONTHS_FULL, MONTHS } from '../lib/dates'
import { fmt, fmtSigned, isNegative } from '../lib/money'

// The third figure on the Month summary, and the line under the figures that
// says what is in it (see lib/afterBills.js). The line is one short sentence:
// how much money still to come the figure counts on, then what it leaves out:
// bills or transfers with no amount yet when there are any, otherwise
// daily spending. Tapping it shows how the figure is worked out.

export function afterBillsFigure(ab) {
  if (!ab.show) {
    return { label: 'Net this month', value: fmtSigned(ab.net), tone: isNegative(ab.net) ? 'text-red-400' : 'text-emerald-400' }
  }
  return {
    label: 'After bills',
    value: `${fmtSigned(ab.value)}${ab.estimated ? '*' : ''}`,
    tone: isNegative(ab.value) ? 'text-red-400' : 'text-emerald-400',
  }
}

const B = ({ children }) => <b className="font-bold text-slate-300">{children}</b>
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

/** "2 bills and 1 transfer": what has no amount yet, so is not in the figure; '' if nothing. */
export function withoutAmount(ab) {
  return [
    ab.noAmount ? plural(ab.noAmount, 'bill', 'bills') : null,
    ab.noAmountTransfers ? plural(ab.noAmountTransfers, 'transfer', 'transfers') : null,
  ].filter(Boolean).join(' and ')
}

// The same for the closed line, which must stay one line at 412 px with up to
// $148,500 to come (measured): "2 bills not in it", or with both kinds missing
// just the count, "3 with no amount" (the detail names each kind).
export function missingShort(ab) {
  const n = ab.noAmount + ab.noAmountTransfers
  if (!n) return ''
  return ab.noAmount && ab.noAmountTransfers ? `${n} with no amount` : `${withoutAmount(ab)} not in it`
}

export function AfterBillsNote({ ab, m }) {
  const [open, setOpen] = useState(false)
  const missing = ab.show ? missingShort(ab) : ''
  if (!ab.show) {
    return ab.why === 'not-begun'
      ? <>After bills shows once {MONTHS_FULL[m - 1]} begins and its balances are in.</>
      : <>No balance to start from on the 1st, so this is income minus bills.</>
  }
  return (
    <>
      {/* A 44 px tap that leaves the line as tall as it is: it reaches 8 px down,
          to the Accounts line's tap, and up to 44 px from there (21 px over one
          line, 6 over two), where only text is drawn. */}
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="relative text-left before:absolute before:inset-x-0 before:-bottom-2 before:h-11">
        {ab.toCome
          ? <b className="font-bold text-amber-300/90">Counts on {fmt(ab.toCome)} to come</b>
          : 'All the money expected is in'}
        {missing ? <> · <span className="text-slate-400">{missing}</span>{' '}</> : ' · before daily spending '}
        <span className="font-bold text-sky-400">{open ? 'less ▾' : 'how ›'}</span>
      </button>
      {open && <AfterBillsDetail ab={ab} m={m} />}
    </>
  )
}

// Bills on cards are not in the figure. Where they are counted instead uses the
// same test as the row's sheet (lib/paidWith cardHoldsRow).
export function cardsSentence(ab, m) {
  const n = ab.onCards, loose = ab.onCardsLoose || 0
  const months = `${MONTHS[m - 1]} or ${MONTHS[m % 12]}`
  const lead = n === 1 ? 'A bill on a card is' : `${n} bills on cards are`
  if (!loose) return `${lead} not in it either: ${n === 1 ? 'it is' : 'they are'} counted in the card payments.`
  if (loose === n) {
    return `${lead} not in it either, and ${n === 1 ? 'its card has' : 'their cards have'} no payment in your bills in ${months}, so ${n === 1 ? 'it is' : 'they are'} in no card payment.`
  }
  return `${lead} not in it either: ${n - loose} ${n - loose === 1 ? 'is' : 'are'} counted in the card payments, and ${loose} ${loose === 1 ? 'is' : 'are'} in none, as ${loose === 1 ? 'its card has' : 'their cards have'} no payment in your bills in ${months}.`
}

function AfterBillsDetail({ ab, m }) {
  const spendable = ab.reading === 'spendable'
  const missing = withoutAmount(ab)
  const blanks = ab.noAmount + ab.noAmountTransfers
  return (
    <span className="mt-1 block">
      = {spendable ? 'what your accounts held on the 1st, savings left out,' : 'what all your accounts held on the 1st, savings included,'}{' '}
      <B>{fmtSigned(ab.start)}{ab.estimated ? '*' : ''}</B>{' '}
      {isNegative(ab.net) ? '−' : '+'} <B>{fmt(ab.net)}</B> this month (income less bills, paid or not)
      {ab.intoSavings ? <> − <B>{fmt(ab.intoSavings)}</B> into savings</> : null}
      {ab.fromSavings ? <> + <B>{fmt(ab.fromSavings)}</B> back from savings</> : null}.
      {ab.toCome ? <> It counts on <B>{fmt(ab.toCome)}</B> expected but not ticked as in yet.</> : null}
      {spendable ? null : ' Transfers between your accounts change nothing.'}
      {' '}Groceries, fuel and other everyday spending are not in it.
      {ab.onCards ? ` ${cardsSentence(ab, m)}` : ''}
      {missing
        ? ` ${missing} ${blanks === 1 ? 'has' : 'have'} no amount yet, so ${blanks === 1 ? 'it is' : 'they are'} not in it.`
        : ''}
      {ab.estimated
        ? <span className="text-amber-400/90"> * {ab.carried === 1
            ? 'One balance is last month\'s figure carried forward, not what the account held on the 1st.'
            : `${ab.carried} balances are last month's figures carried forward, not what the accounts held on the 1st.`}
            {' '}Record {ab.carried === 1 ? 'it' : 'them'} under Accounts.</span>
        : null}
    </span>
  )
}
