// The share of income to debt payments (lib/advisor, lib/debt): which rows count,
// the yardstick at its edges, the parts against their total, the finding priced
// by the figures it prints, and the cases the owner asked to read true: a debt
// inside a card payment, a dormant bill, a bill in a rental group, a short
// history. Made-up household and figures only.
import { describe, it, expect } from 'vitest'
import { buildLedger, healthRead, debtPaid, debtShare, debtVerdict, findings, dollars, YARDSTICKS, lastWindow } from './advisor'
import { canBeDebt, isDebtPayment, debtBills } from './debt'
import { addMonths } from './dates'

const TODAY = { y: 2027, m: 1, day: 10 }
const RENTAL = ['Harbor Flat']

const tpl = (key, name, extra = {}) => ({ key, name, type: 'Expense', category: 'Bill', active: true, ...extra })
const BASE = [
  tpl('pay', 'Paycheck', { type: 'Income', category: 'Income' }),
  tpl('mortgage', 'Home Mortgage', { category: 'Home' }),
  tpl('truck', 'Truck Loan', { category: 'Auto' }),
  tpl('visa', 'Orchard Visa', { category: 'Credit Card' }),
  tpl('phone', 'Phone', {}),
  tpl('groceries', 'Groceries', { category: 'Food' }),
  tpl('to-savings', 'To Savings', { type: 'Transfer', category: 'Transfer' }),
]
const mark = (templates, ...keys) => templates.map((t) => (keys.includes(t.key) ? { ...t, debtPayment: true } : t))

// `months` complete months before TODAY, plus TODAY's own month; `extra(y, m, k)` adds rows (k: months back).
function household({ months = 14, extra = () => [] } = {}) {
  const rows = []
  for (let k = months; k >= 0; k--) {
    const { y, m } = addMonths(TODAY.y, TODAY.m, -k)
    const r = (key, category, type, amount, more = {}) =>
      rows.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount, paid: true, ...more })
    r('pay', 'Income', 'Income', 5000)
    r('mortgage', 'Home', 'Expense', -1400)
    r('truck', 'Auto', 'Expense', -450)
    r('visa', 'Credit Card', 'Expense', -600)
    r('phone', 'Bill', 'Expense', -80)
    r('groceries', 'Food', 'Expense', -700)
    r('to-savings', 'Transfer', 'Transfer', -300)
    rows.push(...extra(y, m, k))
  }
  return rows
}
const L = (rows, templates, today = TODAY) => buildLedger({ instances: rows, templates, rentalGroups: RENTAL, today })
const debtOf = (rows, templates, today) => healthRead(L(rows, templates, today)).debt

describe('which bills are debt payments (lib/debt)', () => {
  it('only a bill money goes out on can be one; only debtPayment: true marks it', () => {
    expect(canBeDebt({ type: 'Expense' })).toBe(true)
    for (const type of ['Income', 'Transfer', 'Balance', 'Account', undefined]) expect(canBeDebt({ type })).toBe(false)
    expect(canBeDebt(null)).toBe(false)
    expect(isDebtPayment({ type: 'Expense', debtPayment: true })).toBe(true)
    for (const v of [false, undefined, null, 'true', 1]) expect(isDebtPayment({ type: 'Expense', debtPayment: v })).toBe(false)
    for (const type of ['Income', 'Transfer', 'Balance']) expect(isDebtPayment({ type, debtPayment: true })).toBe(false)
  })
  it('debtBills lists the marked bills by key, with name, whether live, and group', () => {
    const m = debtBills([...mark(BASE, 'mortgage'), tpl('old', 'Old Loan', { debtPayment: true, active: false }), tpl('x', 'No Key', { key: undefined, debtPayment: true })])
    expect([...m.keys()]).toEqual(['mortgage', 'old'])
    expect(m.get('mortgage')).toEqual({ name: 'Home Mortgage', active: true, category: 'Home' })
    expect(m.get('old').active).toBe(false)
    expect(debtBills(null).size).toBe(0)
  })
})

describe('the yardstick: 36% or less on track, 36 to 43 watch, above 43 act', () => {
  it('reads the printed whole percent at each edge', () => {
    expect(YARDSTICKS.debt).toEqual({ onTrack: 36, watch: 43 })
    expect([null, 0, 36, 37, 43, 44, 120].map(debtVerdict)).toEqual([null, 'ok', 'ok', 'watch', 'watch', 'act', 'act'])
  })
  it('the verdict follows the printed figure: 36.4% prints 36 and is on track, 36.5% prints 37 and is watch', () => {
    const at = (paid) => debtOf(household({ extra: () => [] }).map((r) => (r.templateKey === 'mortgage' ? { ...r, amount: -paid } : r)), mark(BASE, 'mortgage'))
    const a = at(1820), b = at(1825) // of 5000 a month: 36.4% and 36.5%
    expect([a.share, a.verdict]).toEqual([36, 'ok'])
    expect([b.share, b.verdict]).toEqual([37, 'watch'])
  })
})

describe('what is counted', () => {
  it('nothing marked: no figure, no verdict, no chart, no finding', () => {
    const d = debtOf(household(), BASE)
    expect(d).toMatchObject({ marked: 0, share: null, verdict: null, total: 0, bills: [], history: [] })
    expect(healthRead(L(household(), BASE)).findings.map((f) => f.key)).not.toContain('debt')
  })
  it('one marked bill, on track: its own payments over the last 12 complete months against income', () => {
    const d = debtOf(household(), mark(BASE, 'mortgage'))
    expect(d.n).toBe(12)
    expect(d.total).toBe(1400 * 12 * 100)
    expect(d.share).toBe(28)
    expect(d.verdict).toBe('ok')
    expect(d.bills).toEqual([{ key: 'mortgage', name: 'Home Mortgage', active: true, perMonth: 140000, shown: 1400 }])
    // the chart's last point is the headline's own figure
    expect(d.history.at(-1)).toMatchObject({ y: 2026, m: 12, value: 28 })
  })
  it('two marked, watch; with the card too, act', () => {
    expect(debtOf(household(), mark(BASE, 'mortgage', 'truck'))).toMatchObject({ share: 37, verdict: 'watch' })
    expect(debtOf(household(), mark(BASE, 'mortgage', 'truck', 'visa'))).toMatchObject({ share: 49, verdict: 'act' })
  })
  it('counts at what was paid each month: an extra payment adds, a refund on the bill comes off', () => {
    const rows = household({ extra: (y, m, k) => (k === 3 ? [
      { id: `truck_x_${y}-${m}`, templateKey: 'truck', type: 'Expense', category: 'Auto', year: y, month: m, amount: -1000 },
      { id: `truck_r_${y}-${m}`, templateKey: 'truck', type: 'Expense', category: 'Auto', year: y, month: m, amount: 50, isCredit: true },
    ] : []) })
    expect(debtOf(rows, mark(BASE, 'truck')).total).toBe((450 * 12 + 1000 - 50) * 100)
  })
  it('a row of an unmarked bill, of a transfer, of income or of no bill never counts, even if its bill carries the field', () => {
    const templates = [...mark(BASE, 'mortgage'), tpl('to-savings', 'To Savings', { type: 'Transfer', debtPayment: true })]
      .map((t) => (t.key === 'pay' ? { ...t, debtPayment: true } : t))
    const rows = household({ extra: (y, m) => [{ id: `loose_${y}-${m}`, type: 'Expense', category: 'Bill', year: y, month: m, amount: -999 }] })
    expect(debtOf(rows, templates).total).toBe(1400 * 12 * 100)
  })
  it('a row of a marked bill that is not an expense (left from before its type changed, or a transfer) never counts', () => {
    const rows = household({ extra: (y, m) => [
      { id: `mi_${y}-${m}`, templateKey: 'mortgage', type: 'Income', category: 'Home', year: y, month: m, amount: 70 },
      { id: `mt_${y}-${m}`, templateKey: 'mortgage', type: 'Transfer', category: 'Transfer', year: y, month: m, amount: -55 },
      { id: `mc_${y}-${m}`, templateKey: 'mortgage', type: 'Expense', category: 'Transfer', year: y, month: m, amount: -33 },
    ] })
    expect(debtOf(rows, mark(BASE, 'mortgage')).total).toBe(1400 * 12 * 100)
  })
  it('a field that is not true is no mark', () => {
    for (const v of [false, 'true', 1, null]) {
      expect(debtOf(household(), BASE.map((t) => (t.key === 'mortgage' ? { ...t, debtPayment: v } : t))).marked).toBe(0)
    }
  })
  it('the current month and months before the window are left out, like every other card', () => {
    const rows = household({ months: 20 }).map((r) => (r.templateKey === 'mortgage' && r.year === 2027 ? { ...r, amount: -99999 } : r))
    expect(debtOf(rows, mark(BASE, 'mortgage')).total).toBe(1400 * 12 * 100)
    expect(lastWindow(L(rows, BASE))).toHaveLength(12)
  })
})

describe('the cases asked to read true', () => {
  // A loan paid with the card: its rows carry onCard (lib/paidWith withCards), its money is inside the card payment.
  const onVisa = (rows) => rows.map((r) => (r.templateKey === 'truck' ? { ...r, onCard: { key: 'visa', name: 'Orchard Visa' } } : r))
  it('a marked loan paid with an unmarked card counts once, at its own figure', () => {
    const d = debtOf(onVisa(household()), mark(BASE, 'truck'))
    expect(d.total).toBe(450 * 12 * 100)
    expect(d.bills.map((b) => b.key)).toEqual(['truck'])
  })
  it('a marked loan paid with a marked card counts once, inside the card payment', () => {
    const d = debtOf(onVisa(household()), mark(BASE, 'truck', 'visa'))
    expect(d.total).toBe(600 * 12 * 100)
    expect(d.bills.map((b) => b.key)).toEqual(['visa'])
  })
  it('a marked card with unmarked bills on it counts at its whole payment', () => {
    const rows = household().map((r) => (r.templateKey === 'phone' ? { ...r, onCard: { key: 'visa', name: 'Orchard Visa' } } : r))
    expect(debtOf(rows, mark(BASE, 'visa')).total).toBe(600 * 12 * 100)
  })
  it('a marked bill made dormant counts for the months it was paid, and says it is dormant', () => {
    const templates = [...mark(BASE, 'mortgage'), tpl('old-loan', 'Old Loan', { debtPayment: true, active: false })]
    const rows = household({ extra: (y, m, k) => (k >= 7 ? [{ id: `old_${y}-${m}`, templateKey: 'old-loan', type: 'Expense', category: 'Bill', year: y, month: m, amount: -240 }] : []) })
    const d = debtOf(rows, templates)
    // months back 7 to 12 of the window: six payments
    expect(d.total).toBe((1400 * 12 + 240 * 6) * 100)
    expect(d.bills.find((b) => b.key === 'old-loan')).toMatchObject({ active: false, perMonth: (240 * 6 * 100) / 12, shown: 120 })
  })
  it('a marked bill in a rental group counts like any other, and its rent is in the income it is measured against', () => {
    const templates = [...BASE, tpl('harbor-mortgage', 'Harbor Mortgage', { category: 'Harbor Flat', debtPayment: true })]
    const rows = household({ extra: (y, m) => [
      { id: `hm_${y}-${m}`, templateKey: 'harbor-mortgage', type: 'Expense', category: 'Harbor Flat', year: y, month: m, amount: -980 },
      { id: `hr_${y}-${m}`, templateKey: 'harbor-rent', type: 'Income', category: 'Harbor Flat', year: y, month: m, amount: 1500 },
    ] })
    const d = debtOf(rows, templates)
    expect(d.total).toBe(980 * 12 * 100)
    expect(d.share).toBe(Math.round((980 * 100) / 6500))
  })
  it('under three complete months: the share reads the months there are, and there is no chart to draw', () => {
    const d = debtOf(household({ months: 2 }), mark(BASE, 'mortgage', 'truck'))
    expect(d.n).toBe(2)
    expect(d.total).toBe((1400 + 450) * 2 * 100)
    expect(d.share).toBe(37)
    expect(d.verdict).toBe('watch')
    expect(d.history.every((p) => p.value == null)).toBe(true)
  })
  it('marked, but no complete month with income: no figure, no verdict', () => {
    const rows = household().filter((r) => r.templateKey !== 'pay')
    expect(debtOf(rows, mark(BASE, 'mortgage'))).toMatchObject({ marked: 1, share: null, verdict: null })
  })
  it('marked, with no payment in the window: 0% of income, and no bill listed', () => {
    const templates = [...BASE, tpl('paid-off', 'Paid Off Loan', { debtPayment: true, active: false })]
    expect(debtOf(household(), templates)).toMatchObject({ marked: 1, share: 0, verdict: 'ok', total: 0, bills: [] })
  })
})

describe('parts add to their total', () => {
  it('three bills of $100.50 a month print $101, $101, $100 under a $302 total, never $101 three times', () => {
    const three = ['a', 'b', 'c']
    const templates = [...BASE, ...three.map((k) => tpl(k, `Loan ${k.toUpperCase()}`, { debtPayment: true }))]
    const rows = household({ extra: (y, m) => three.map((key) => ({ id: `${key}_${y}-${m}`, templateKey: key, name: key, type: 'Expense', category: 'Bill', year: y, month: m, amount: -100.5 })) })
    const d = debtOf(rows, templates)
    expect(dollars(d.perMonth)).toBe(302)
    expect(d.bills.map((b) => b.shown).sort()).toEqual([100, 101, 101])
  })
  it('each bill in whole dollars a month adds to the whole dollars of the payments a month', () => {
    const odd = [['a', 333.33], ['b', 212.71], ['c', 99.99], ['d', 45.45], ['e', 17.17]]
    const templates = [...BASE, ...odd.map(([k]) => tpl(k, `Loan ${k.toUpperCase()}`, { debtPayment: true }))]
    const rows = household({ extra: (y, m, k) => odd.map(([key, v]) => ({ id: `${key}_${y}-${m}`, templateKey: key, type: 'Expense', category: 'Bill', year: y, month: m, amount: -(v + (k % 3) * 0.37) })) })
    const d = debtOf(rows, templates)
    expect(d.bills.map((b) => b.key)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(d.bills.reduce((s, b) => s + b.shown, 0)).toBe(dollars(d.perMonth))
    expect(debtShare(lastWindow(L(rows, templates)), debtBills(templates))).toBe(d.share)
    expect(debtPaid(lastWindow(L(rows, templates)), debtBills(templates)).total).toBe(d.total)
  })
})

describe('"Look here first": debt above the on-track line, priced by the figures it prints', () => {
  it('above 36%: the payments a month and 36% of income, both printed, and the gap between them', () => {
    const H = healthRead(L(household(), mark(BASE, 'mortgage', 'truck', 'visa')))
    const f = H.findings.find((x) => x.key === 'debt')
    expect(f).toBeTruthy()
    expect(f.title).toBe('Debt payments above 36% of income on record')
    // 2,450 a month paid; 36% of 5,000 is 1,800. Measured against the income on record, said not to be a lender's measure.
    expect(f.text).toBe('Over the last 12 months payments on the bills marked as debt came to $2,450 a month, 49% of the income on record. 36% of that income ($5,000 a month) is $1,800, $650 a month below the payments, $7,800 a year. Lenders measure against income before tax: if the income on record is take-home pay, their share is lower than this one and the gap smaller.')
    expect(f.text).not.toMatch(/a month less/)
    expect([f.perMonth, f.perYear, f.about]).toEqual([650, 7800, false])
    expect(f.rule).toBe('Shown when payments on the bills marked as debt take more than 36% of the income on record.')
  })
  it('at 36% or below there is no debt finding', () => {
    const at = (paid) => healthRead(L(household().map((r) => (r.templateKey === 'mortgage' ? { ...r, amount: -paid } : r)), mark(BASE, 'mortgage'))).findings
    expect(at(1820).map((f) => f.key)).not.toContain('debt')
    expect(at(1825).map((f) => f.key)).toContain('debt')
  })
  it('the month printed is the difference of the two figures printed, to the dollar', () => {
    // $1,900.70 paid prints $1,901; 36% of $5,001 is $1,800.36 and prints $1,800: the month is $101 (the cents between them, $100.34, would print $100)
    const rows = household().map((r) => (r.templateKey === 'mortgage' ? { ...r, amount: -1900.7 } : r.templateKey === 'pay' ? { ...r, amount: 5001 } : r))
    const H = healthRead(L(rows, mark(BASE, 'mortgage')))
    const f = H.findings.find((x) => x.key === 'debt')
    const [paid, , aim] = [...f.text.matchAll(/\$([\d,]+)/g)].map((m) => Number(m[1].replace(/,/g, '')))
    expect([paid, aim]).toEqual([1901, 1800])
    expect(f.perMonth).toBe(paid - aim)
    expect(f.perMonth).toBe(101)
    expect(f.perYear).toBe(12 * f.perMonth)
  })
  it('findings asked without a debt read still work as before', () => {
    const H = healthRead(L(household(), BASE))
    const { T, kept, cushion, growth, rentals } = { T: H.totals, ...H }
    expect(findings(L(household(), BASE), { T, kept, cushion, growth, rentals })).toEqual(H.findings)
  })
})

describe('round 2: the cases the reader found', () => {
  it('an Expense filed under the category Transfer cannot be one: every figure reads it as a transfer', () => {
    expect(canBeDebt({ type: 'Expense', category: 'Transfer' })).toBe(false)
    expect(isDebtPayment({ type: 'Expense', category: 'Transfer', debtPayment: true })).toBe(false)
    expect(canBeDebt({ type: 'Expense', category: 'Credit Card' })).toBe(true)
    expect(debtBills([tpl('x', 'Filed As Transfer', { category: 'Transfer', debtPayment: true })]).size).toBe(0)
  })
  it('says how much of the payments is in a rental group, whose rent is in income; counting unchanged', () => {
    const templates = [...mark(BASE, 'mortgage'), tpl('flat-loan', 'Harbor Flat Mortgage', { category: 'Harbor Flat', debtPayment: true }), tpl('flat-rent', 'Harbor Flat Rent', { type: 'Income', category: 'Harbor Flat' })]
    const rows = household({ extra: (y, m) => [
      { id: `flat-loan_${y}-${m}`, templateKey: 'flat-loan', name: 'flat-loan', category: 'Harbor Flat', type: 'Expense', year: y, month: m, amount: -900, paid: true },
      { id: `flat-rent_${y}-${m}`, templateKey: 'flat-rent', name: 'flat-rent', category: 'Harbor Flat', type: 'Income', year: y, month: m, amount: 1200, paid: true }] })
    const d = debtOf(rows, templates)
    expect(d.perMonth).toBe(230000)
    expect(d.share).toBe(37) // 2,300 of 6,200: the rental mortgage still counts, as its rent counts in income
    expect(d.rental).toEqual({ perMonth: 90000, groups: ['Harbor Flat'] })
    expect(debtOf(household(), mark(BASE, 'mortgage')).rental).toBe(null)
  })
  it('more refunded than paid never reads as a negative payment or share', () => {
    const templates = [...BASE, tpl('refunds', 'Store Card Plan', { debtPayment: true })]
    const rows = household({ extra: (y, m) => [{ id: `refunds_${y}-${m}`, templateKey: 'refunds', name: 'refunds', category: 'Bill', type: 'Expense', year: y, month: m, amount: 428, isCredit: true, paid: true }] })
    const d = debtOf(rows, templates)
    expect(d.share).toBe(0)
    expect(d.perMonth).toBe(0)
    expect(d.total).toBe(0)
    expect(d.refund).toBe(42800)
    expect(d.verdict).toBe('ok')
    expect(d.bills).toEqual([])
    expect(d.history.filter((p) => p.value != null).every((p) => p.value === 0)).toBe(true)
    expect(debtShare(healthRead(L(rows, templates)).window, debtBills(templates))).toBe(0)
  })
  it('marked bills and no income on record: says there is none to measure against, and names the bills', () => {
    const d = debtOf(household().filter((r) => r.templateKey !== 'pay'), mark(BASE, 'truck', 'mortgage'))
    expect(d.noIncome).toBe(true)
    expect(d.share).toBe(null)
    expect(d.names).toEqual(['Home Mortgage', 'Truck Loan'])
    // named in order of name, whatever the order of the bills
    expect(debtOf(household().filter((r) => r.templateKey !== 'pay'), [...mark(BASE, 'truck', 'mortgage')].reverse()).names).toEqual(['Home Mortgage', 'Truck Loan'])
    expect(debtOf(household(), mark(BASE, 'mortgage')).noIncome).toBe(false)
    expect(debtOf(household().filter((r) => r.templateKey !== 'pay'), BASE).noIncome).toBe(false)
  })
  it('a marked card with no payment in a month: the marked bills on it count at their own figures that month', () => {
    const onVisa = { onCard: { key: 'visa', name: 'Orchard Visa' } }
    // June 2026 has no Orchard Visa row; the truck loan, on the card, is owed that month too
    const rows = household().filter((r) => !(r.templateKey === 'visa' && r.year === 2026 && r.month === 6))
      .map((r) => (r.templateKey === 'truck' ? { ...r, ...onVisa } : r))
    const d = debtOf(rows, mark(BASE, 'visa', 'truck'))
    expect(d.total).toBe(11 * 60000 + 45000)
    expect(d.bills.map((b) => [b.name, b.perMonth * 12])).toEqual([['Orchard Visa', 660000], ['Truck Loan', 45000]])
    expect(d.ownMonths).toEqual([{ name: 'Truck Loan', card: 'Orchard Visa', months: [{ y: 2026, m: 6 }] }])
    expect(d.inside).toEqual([{ name: 'Truck Loan', card: 'Orchard Visa' }])
    // every month with the card's payment: the truck loan is inside it, as before
    const full = debtOf(household().map((r) => (r.templateKey === 'truck' ? { ...r, ...onVisa } : r)), mark(BASE, 'visa', 'truck'))
    expect(full.total).toBe(12 * 60000)
    expect(full.ownMonths).toEqual([])
  })
})

describe('round 3: the re-read at d433e28', () => {
  const onVisa = { onCard: { key: 'visa', name: 'Orchard Visa' } }
  // June 2026's only Orchard Visa row is `june`; the truck loan is paid with the card every month.
  const cardMonth = (june) => household().map((r) => (r.templateKey === 'visa' && r.year === 2026 && r.month === 6 ? { ...r, ...june } : r))
    .map((r) => (r.templateKey === 'truck' ? { ...r, ...onVisa } : r))

  it('A: a card month whose only row is a refund is no payment: the marked bill on it counts at its own figure, and that month is said', () => {
    const d = debtOf(cardMonth({ amount: 40, isCredit: true }), mark(BASE, 'visa', 'truck'))
    // the card: 11 payments of $600 less the $40 refund; the truck loan: its own $450 in June
    expect(d.total).toBe(11 * 60000 - 4000 + 45000)
    expect(d.ownMonths).toEqual([{ name: 'Truck Loan', card: 'Orchard Visa', months: [{ y: 2026, m: 6 }] }])
  })

  it('A: a card month whose only row is $0 is no payment either', () => {
    const d = debtOf(cardMonth({ amount: 0 }), mark(BASE, 'visa', 'truck'))
    expect(d.total).toBe(11 * 60000 + 45000)
    expect(d.ownMonths).toEqual([{ name: 'Truck Loan', card: 'Orchard Visa', months: [{ y: 2026, m: 6 }] }])
    // a real payment that month beside a refund is a payment: the truck loan stays inside it
    const both = debtOf(cardMonth({}).concat([{ id: 'visa-refund', templateKey: 'visa', name: 'visa', category: 'Credit Card', type: 'Expense', year: 2026, month: 6, amount: 40, isCredit: true, paid: true }]), mark(BASE, 'visa', 'truck'))
    expect(both.ownMonths).toEqual([])
    expect(both.total).toBe(12 * 60000 - 4000)
  })

  it('B: the marked cards are listed by name for the card to say they count at their whole payment', () => {
    expect(debtOf(household(), mark(BASE, 'visa', 'mortgage')).cards).toEqual(['Orchard Visa'])
    expect(debtOf(household(), mark(BASE, 'mortgage')).cards).toEqual([])
  })

  it('C: every dollar of the finding follows from figures printed: the income a month in whole dollars, 36% of it, the gap and the year', () => {
    // $4,998.60 of income prints $4,999; 36% of $4,999 is $1,799.64 and prints $1,800 (36% of the unrounded $4,998.60 would print $1,799)
    const rows = household().map((r) => (r.templateKey === 'pay' ? { ...r, amount: 4998.6 } : r))
    const f = healthRead(L(rows, mark(BASE, 'mortgage', 'truck', 'visa'))).findings.find((x) => x.key === 'debt')
    expect(f.text).toContain('came to $2,450 a month, 49% of the income on record. 36% of that income ($4,999 a month) is $1,800, $650 a month below the payments, $7,800 a year.')
    const [paid, income, aim, gap, year] = [...f.text.matchAll(/\$([\d,]+)/g)].map((m) => Number(m[1].replace(/,/g, '')))
    expect(aim).toBe(Math.round(income * 0.36))
    expect(gap).toBe(paid - aim)
    expect(year).toBe(12 * gap)
    expect([f.perMonth, f.perYear]).toEqual([gap, year])
  })

  it('D: a refund inside a rental group comes off the rental part, never adds to it', () => {
    const templates = [...mark(BASE, 'mortgage'), tpl('flat-loan', 'Harbor Flat Mortgage', { category: 'Harbor Flat', debtPayment: true })]
    const rows = household({ extra: (y, m, k) => [
      { id: `flat-loan_${y}-${m}`, templateKey: 'flat-loan', name: 'flat-loan', category: 'Harbor Flat', type: 'Expense', year: y, month: m, amount: -900, paid: true },
      ...(k === 3 ? [{ id: `flat-loan-refund_${y}-${m}`, templateKey: 'flat-loan', name: 'flat-loan', category: 'Harbor Flat', type: 'Expense', year: y, month: m, amount: 120, isCredit: true, paid: true }] : [])] })
    const d = debtOf(rows, templates)
    expect(d.rental).toEqual({ perMonth: (12 * 90000 - 12000) / 12, groups: ['Harbor Flat'] })
    expect(d.total).toBe(12 * 140000 + 12 * 90000 - 12000)
  })

  it('D: the rental part is never more than the payments, when the other marked bills are net refunded', () => {
    const templates = [...BASE, tpl('flat-loan', 'Harbor Flat Mortgage', { category: 'Harbor Flat', debtPayment: true }), tpl('refunds', 'Store Card Plan', { debtPayment: true })]
    const rows = household({ extra: (y, m) => [
      { id: `flat-loan_${y}-${m}`, templateKey: 'flat-loan', name: 'flat-loan', category: 'Harbor Flat', type: 'Expense', year: y, month: m, amount: -300, paid: true },
      { id: `refunds_${y}-${m}`, templateKey: 'refunds', name: 'refunds', category: 'Bill', type: 'Expense', year: y, month: m, amount: 200, isCredit: true, paid: true }] })
    const d = debtOf(rows, templates)
    // $300 in the rental group, $200 refunded on the other: $100 a month in all, and the rental part is that $100
    expect(d.perMonth).toBe(10000)
    expect(d.rental).toEqual({ perMonth: 10000, groups: ['Harbor Flat'] })
  })
})

describe('names in order of name, and a payment refunded in full', () => {
  const onVisa = { onCard: { key: 'visa', name: 'Orchard Visa' } }
  it('rental groups are named in order of name, whatever order their payments come in', () => {
    const templates = [...mark(BASE, 'mortgage'), tpl('harbor-loan', 'Harbor Flat Mortgage', { category: 'Harbor Flat', debtPayment: true }),
      tpl('elm-loan', 'Elm Cottage Mortgage', { category: 'Elm Cottage', debtPayment: true })]
    // Harbor Flat's payment is stored before Elm Cottage's every month
    const rows = household({ extra: (y, m) => [
      { id: `harbor-loan_${y}-${m}`, templateKey: 'harbor-loan', name: 'harbor-loan', category: 'Harbor Flat', type: 'Expense', year: y, month: m, amount: -900, paid: true },
      { id: `elm-loan_${y}-${m}`, templateKey: 'elm-loan', name: 'elm-loan', category: 'Elm Cottage', type: 'Expense', year: y, month: m, amount: -500, paid: true }] })
    const d = healthRead(buildLedger({ instances: rows, templates, rentalGroups: ['Harbor Flat', 'Elm Cottage'], today: TODAY })).debt
    expect(d.rental).toEqual({ perMonth: 140000, groups: ['Elm Cottage', 'Harbor Flat'] })
  })
  it('bills counted inside a marked card are named in order of name, whatever order they come in', () => {
    const templates = [...mark(BASE, 'visa', 'truck'), tpl('appliance', 'Appliance Plan', { debtPayment: true })]
    // Truck Loan's row comes before Appliance Plan's every month; both are paid with the marked card
    const rows = household({ extra: (y, m) => [{ id: `appliance_${y}-${m}`, templateKey: 'appliance', name: 'appliance', category: 'Bill', type: 'Expense', year: y, month: m, amount: -75, paid: true, ...onVisa }] })
      .map((r) => (r.templateKey === 'truck' ? { ...r, ...onVisa } : r))
    const d = debtOf(rows, templates)
    expect(d.inside).toEqual([{ name: 'Appliance Plan', card: 'Orchard Visa' }, { name: 'Truck Loan', card: 'Orchard Visa' }])
    expect(d.total).toBe(12 * 60000)
  })
  it('marked cards are named in order of name, whatever order the bills are kept in', () => {
    const templates = mark([...BASE, tpl('apex', 'Apex Card', { category: 'Credit Card' })], 'visa', 'apex')
    expect(debtOf(household(), templates).cards).toEqual(['Apex Card', 'Orchard Visa'])
  })
  it('a bill paid and refunded to the cent in every month: nothing paid, no refund over, and no bill listed', () => {
    const templates = [...BASE, tpl('plan', 'Store Card Plan', { debtPayment: true })]
    const rows = household({ extra: (y, m) => [
      { id: `plan_${y}-${m}`, templateKey: 'plan', name: 'plan', category: 'Bill', type: 'Expense', year: y, month: m, amount: -120, paid: true },
      { id: `plan-back_${y}-${m}`, templateKey: 'plan', name: 'plan', category: 'Bill', type: 'Expense', year: y, month: m, amount: 120, isCredit: true, paid: true }] })
    const d = debtOf(rows, templates)
    expect([d.total, d.perMonth, d.refund, d.share]).toEqual([0, 0, 0, 0])
    expect(d.bills).toEqual([])
  })
})
