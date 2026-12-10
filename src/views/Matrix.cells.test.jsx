// The Yearly Matrix: a cell with several rows, months nobody has opened, the
// savings contribution's extras, bills paid with a card, and what a tap does.
// Today is pinned to 4 Dec 2026, so every month of 2026 before December is past.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToString } from 'react-dom/server'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/dates', async (orig) => ({ ...(await orig()), todayParts: () => ({ y: 2026, m: 12, day: 4 }) }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { Matrix, matrixRows } = await import('./Matrix.jsx')
const { MatrixPanel, PanelBody, aheadMonths, cardLines, skipLine, HELD_LINE, HELD_LONG_LINE } = await import('./MatrixPanel.jsx')
const { LONG_WAIT_MS } = await import('../components/useLongWait.js')
const { SheetUndo } = await import('../components/MissedSheet')
const { SheetFooter } = await import('../components/ui')
const { skippedDue } = await import('../lib/payAhead.js')
const { cellTotal, rowAverage, toneOf, markOf, figure, cellLabel } = await import('../lib/matrixCells.js')
const { withCards } = await import('../lib/paidWith.js')

const TODAY = { y: 2026, m: 12, day: 4 }
const r = (id, templateKey, name, month, amount, extra = {}) => ({
  id, templateKey, name, type: 'Expense', category: 'Bill', year: 2026, month, seq: 1, amount,
  paid: false, autopay: false, dueDay: 5, notes: '', ...extra,
})
// One bill, WATER, its regular figure 120, due the 5th:
//   JAN  regular 120 paid + a one-off charge of 30 (unpaid) + a credit of 50 (paid)
//        cost 120 + 30 − 50 = 100; two of three ticked; three rows
//   FEB  regular 120, unpaid                                  cost 120
//   MAR  a refund of 40 against the bill, nothing else         cost −40, money back
//   APR  regular 120 paid + a credit of 120 paid               cost 0
//   AVG  (100 + 120 − 40 + 0) / 4 = 45
const WATER = [
  r('water_2026-01', 'water', 'WATER', 1, -120, { paid: true }),
  r('water_2026-01_x1', 'water', 'WATER', 1, -30, { adhoc: true, dueDay: 18 }),
  r('water_2026-01_x2', 'water', 'WATER', 1, 50, { adhoc: true, isCredit: true, paid: true, dueDay: 9 }),
  r('water_2026-02', 'water', 'WATER', 2, -120),
  r('water_2026-03_x3', 'water', 'WATER', 3, 40, { adhoc: true, isCredit: true }),
  r('water_2026-04', 'water', 'WATER', 4, -120, { paid: true }),
  r('water_2026-04_x4', 'water', 'WATER', 4, 120, { adhoc: true, isCredit: true, paid: true, dueDay: 12 }),
]
// Two paychecks in one month: income brought in 2,000.
const PAY = [
  r('pay_2026-05', 'pay', 'PAY', 5, 1000, { type: 'Income', category: 'Income', dueDay: 1 }),
  r('pay_2026-05_2', 'pay', 'PAY', 5, 1000, { type: 'Income', category: 'Income', dueDay: 15, paid: true }),
]

// The text of each month's cell on one bill's line, tags stripped.
const cellsOf = (html, name) => {
  const line = html.split('<tr ').find((l) => l.includes(`>${name}<`))
  return line.split('<td').slice(2, 14).map((c) => c.replace(/<[^>]*>/g, '').replace(/^[^>]*>/, '').trim())
}
const avgOf = (html, name) => html.split('<tr ').find((l) => l.includes(`>${name}<`)).split('<td').at(-1).split('</td>')[0].replace(/<[^>]*>/g, '').replace(/^[^>]*>/, '')
const draw = (instances, extra = {}) => {
  ctx.current = { instances, setPaid: vi.fn(), payAhead: vi.fn(async () => 1), contributionKeys: new Set(), ...extra }
  return renderToString(<Matrix />).replace(/<!-- -->/g, '')
}

describe('a month with several rows of one bill', () => {
  const row = matrixRows(WATER, 2026, false).find((x) => x.key === 'water')

  it('keeps every row in its cell, by day', () => {
    expect(row.cells[1].rows.map((e) => e.row.id)).toEqual(['water_2026-01', 'water_2026-01_x2', 'water_2026-01_x1'])
    expect(row.cells[4].rows).toHaveLength(2)
  })

  it('a cell holds what the month really cost: a credit takes off, a refund alone is money back', () => {
    expect([1, 2, 3, 4].map((m) => cellTotal(row.cells[m]))).toEqual([100, 120, -40, 0])
    expect(rowAverage(row)).toBe(45)
  })

  it('draws the figures, the part-paid mark and the number of rows', () => {
    const html = draw(WATER)
    expect(cellsOf(html, 'WATER').slice(0, 5)).toEqual(['100×3', '·120', '·+40', '✓0×2', '·'])
    // January is part paid: a disc filled two thirds, read out as such.
    const jan = html.split('<tr ').find((l) => l.includes('>WATER<')).split('<td')[2]
    expect(jan).toMatch(/role="img" aria-label="2 of 3 paid"/)
    expect(jan).toContain('conic-gradient(currentColor 0 67%, transparent 0)')
    expect(avgOf(html, 'WATER')).toBe('$45')
    // A refund with no bill is a line of its own: on average it is money back.
    const boots = { ...r('oneoff_x9', null, 'BOOTS BACK', 6, 40, { adhoc: true, isCredit: true }) }
    expect(avgOf(draw([...WATER, boots]), 'BOOTS BACK')).toBe('+$40')
  })

  it('colours: a part-paid month with a late unpaid charge is red; money back is muted, never late', () => {
    expect(toneOf(row.cells[1].rows, TODAY)).toBe('text-red-400 font-bold')
    expect(toneOf(row.cells[3].rows, TODAY)).toBe('text-slate-500')
    expect(toneOf(row.cells[4].rows, TODAY)).toBe('text-emerald-400')
    expect(markOf(row.cells[1].rows)).toBe('◑')
  })

  it('colours: one row paid and one not due yet is part paid, never red (today is 4 Dec)', () => {
    const DEC = [r('gym_2026-12', 'gym', 'GYM', 12, -40, { dueDay: 2, paid: true }),
      r('gym_2026-12_x1', 'gym', 'GYM', 12, -25, { dueDay: 20, adhoc: true })]
    const gym = matrixRows(DEC, 2026, false).find((x) => x.key === 'gym')
    expect(toneOf(gym.cells[12].rows, TODAY)).toBe('text-slate-400')
    const line = draw(DEC).split('<tr ').find((l) => l.includes('>GYM<'))
    expect(line).not.toContain('text-red-400')
    expect(line).toMatch(/aria-label="1 of 2 paid"/)
    // The same two rows with the extra due on the 3rd, already gone by: red.
    const late = [DEC[0], { ...DEC[1], dueDay: 3 }]
    expect(toneOf(matrixRows(late, 2026, false).find((x) => x.key === 'gym').cells[12].rows, TODAY)).toBe('text-red-400 font-bold')
  })

  it('income: two paychecks in a month are both there, and the average is of whole months', () => {
    const html = draw([...WATER, ...PAY])
    expect(html).not.toContain('>PAY<')                       // income only when asked for
    const pay = matrixRows(PAY, 2026, true).find((x) => x.key === 'pay')
    expect(cellTotal(pay.cells[5])).toBe(2000)
    expect(rowAverage(pay)).toBe(2000)
    expect(figure(-15, 'Income')).toBe('−15')
    expect(figure(-15, 'Expense')).toBe('+15')
  })

})

// The bills behind the rows, for months nobody has opened.
const tpl = (key, name, type, extra) => ({
  id: key, key, name, type, category: type === 'Transfer' ? 'Transfer' : type === 'Income' ? 'Income' : 'Bill',
  active: true, autopay: false, dueLabel: '', dueDay: 8, frequency: 'monthly', nextDue: null, anchorDate: null, amount: 0, ...extra,
})
const POWER = tpl('power', 'POWER', 'Expense', { amount: -90 })
const SAVE = tpl('save', 'MONTHLY SAVE', 'Transfer', { amount: -500, dueDay: 2, savingsContribution: true })
const LINE = tpl('line', 'OLD LINE', 'Transfer', { amount: -400 })
const WAGE = tpl('wage', 'WAGE', 'Income', { amount: 3000, dueDay: 1 })
const NOFIG = tpl('nofig', 'NO FIGURE YET', 'Expense', { amount: 0 })
const GONE = tpl('gone', 'STOPPED', 'Expense', { amount: -20, active: false })
const TEMPLATES = [POWER, SAVE, LINE, WAGE, NOFIG, GONE]
const amountOf = (t) => t.amount
const AHEAD = { templates: TEMPLATES, today: TODAY, amountOf }
const NOCARD = () => null
// December 2026 and January 2027 are opened; February 2027 on are not.
const OPENED = [
  r('power_2026-12', 'power', 'POWER', 12, -90, { dueDay: 8 }),
  { ...r('power_2027-01', 'power', 'POWER', 1, -90, { dueDay: 8 }), year: 2027 },
]

describe('a month nobody has opened', () => {
  it('holds what opening it would add: the row ids, figures and days the Month screen would write', () => {
    const rows = matrixRows(OPENED, 2027, false, new Set(['save']), NOCARD, AHEAD)
    const power = rows.find((x) => x.key === 'power')
    expect(power.cells[1]).toMatchObject({ ahead: [] })
    expect(power.cells[1].rows).toHaveLength(1)
    expect(power.cells[2].rows).toEqual([])
    expect(power.cells[2].ahead.map((e) => [e.slot.id, e.bill.amount, e.bill.dueDay, e.bill.paid])).toEqual([['power_2027-02', -90, 8, false]])
    // The contribution's regular row, as a bill; any other transfer stays off; no figure, no cell; a stopped bill, none.
    expect(rows.find((x) => x.key === 'save').cells[2].ahead[0].bill).toMatchObject({ type: 'Expense', amount: -500 })
    expect(rows.map((x) => x.key).sort()).toEqual(['power', 'save'])
  })

  it('only from this month to the furthest month that may be opened (18 ahead)', () => {
    const in26 = matrixRows(OPENED, 2026, false, new Set(), NOCARD, AHEAD).find((x) => x.key === 'power')
    expect(Object.keys(in26.cells).map(Number)).toEqual([12])   // December opened; no earlier month offered
    const in28 = matrixRows([], 2028, false, new Set(), NOCARD, AHEAD).find((x) => x.key === 'power')
    expect(Object.keys(in28.cells).map(Number)).toEqual([1, 2, 3, 4, 5, 6])
    expect(matrixRows(OPENED, 2027, false, new Set(), NOCARD, null).find((x) => x.key === 'power').cells[2]).toBeUndefined()
  })

  it('income too when shown, never offered to be paid', () => {
    const wage = matrixRows([], 2027, true, new Set(), NOCARD, AHEAD).find((x) => x.key === 'wage')
    expect(wage.cells[3].ahead[0].bill.amount).toBe(3000)
    expect(aheadMonths(wage, 3)).toEqual([])
  })

  it('is no figure in the average', () => {
    const power = matrixRows(OPENED, 2027, false, new Set(), NOCARD, AHEAD).find((x) => x.key === 'power')
    expect(rowAverage(power)).toBe(90)
  })

  it('draws its expected figure dashed and dimmed; the year list reaches the furthest month', () => {
    ctx.current = { instances: OPENED, templates: TEMPLATES, effectiveAmount: amountOf, setPaid: vi.fn(), contributionKeys: new Set(['save']) }
    const fig = renderToString(<Matrix />).replace(/<!-- -->/g, '')
    expect([...fig.matchAll(/<option[^>]*>(\d+)<\/option>/g)].map((m) => m[1])).toEqual(['2028', '2027', '2026'])
    expect(cellsOf(fig, 'POWER').at(-1)).toBe('·90')   // 2026 is shown first: December opened
    expect(cellsOf(fig, 'MONTHLY SAVE').at(-1)).toBe('500')   // December, not opened for it: the dashed figure
    expect(fig).toMatch(/border-dashed[^>]*>500</)
    expect(fig).toContain('dashed: a month not opened yet, tap to pay ahead.')
  })

  it('the panel offers the month tapped and every later one not opened', () => {
    const power = matrixRows(OPENED, 2027, false, new Set(), NOCARD, AHEAD).find((x) => x.key === 'power')
    expect(aheadMonths(power, 3)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(aheadMonths(power, 1)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  })
})

describe('the panel pays ahead what was picked, and nothing else', () => {
  const power = matrixRows(OPENED, 2027, false, new Set(), NOCARD, AHEAD).find((x) => x.key === 'power')
  it('this month picked; ticking a later one adds it; the bill and months go to payAhead', async () => {
    const onPayAhead = vi.fn(async () => 2)
    const p = mount(PanelBody, { row: power, m: 2, year: 2027, onTick: vi.fn(), onPayAhead })
    const boxes = p.all((e) => e.props?.role === 'checkbox')
    expect(boxes.map((b) => [textOf(b).slice(2, 10), b.props['aria-checked']])).toEqual(
      [['FEB 2027', true], ['MAR 2027', false], ['APR 2027', false], ['MAY 2027', false], ['JUN 2027', false],
        ['JUL 2027', false], ['AUG 2027', false], ['SEP 2027', false], ['OCT 2027', false], ['NOV 2027', false], ['DEC 2027', false]])
    boxes[2].props.onClick()
    await p.button('Pay 2 months ahead · $180').props.onClick()
    expect(onPayAhead).toHaveBeenCalledWith(POWER, [{ y: 2027, m: 2 }, { y: 2027, m: 4 }])
  })
  it('the pay button is in the footer that stays put, says how many months and how much, and needs a month ticked', async () => {
    const onPayAhead = vi.fn(async () => 1)
    const footer = <button>Done</button>
    const p = mount(PanelBody, { row: power, m: 2, year: 2027, onTick: vi.fn(), onPayAhead, footer })
    const bottom = p.find((e) => e.type?.name === 'SheetFooter' || /^sticky /.test(e.props?.className ?? ''))
    expect(textOf(bottom)).toBe('Pay 1 month ahead · $90Done')
    // Drawn: the button and Done sit in a footer stuck to the bottom of the sheet.
    const html = renderToString(<PanelBody row={power} m={2} year={2027} onTick={vi.fn()} onPayAhead={onPayAhead} footer={footer} />).replace(/<!-- -->/g, '')
    expect(html).toMatch(/<div style="bottom:calc\(-1 \* \(20px \+ env\(safe-area-inset-bottom\)\)\);margin-bottom:calc\(-1 \* \(20px \+ env\(safe-area-inset-bottom\)\)\);padding-bottom:calc\(20px \+ env\(safe-area-inset-bottom\)\)" class="sticky [^"]*"><button[^>]*>Pay 1 month ahead · \$90<\/button><button>Done<\/button><\/div>/)
    p.all((e) => e.props?.role === 'checkbox')[0].props.onClick()   // February unticked: nothing picked
    const off = p.button('Tick a month to pay ahead')
    expect(off.props.disabled).toBe(true)
    await off.props.onClick()
    expect(onPayAhead).not.toHaveBeenCalled()
    for (const k of [1, 2, 3]) p.all((e) => e.props?.role === 'checkbox')[k].props.onClick()
    expect(textOf(p.button('Pay 3 months ahead · $270'))).toBe('Pay 3 months ahead · $270')
  })
  it('a cell with several rows: each row has its own tick, and the month total is shown', () => {
    const water = matrixRows(WATER, 2026, false).find((x) => x.key === 'water')
    const onTick = vi.fn()
    const p = mount(PanelBody, { row: water, m: 1, year: 2026, onTick, onPayAhead: vi.fn() })
    const ticks = p.all((e) => /^Mark (paid|unpaid)$/.test(textOf(e)) && e.props.onClick)
    expect(ticks.map(textOf)).toEqual(['Mark unpaid', 'Mark unpaid', 'Mark paid'])
    ticks[2].props.onClick()
    expect(onTick.mock.calls[0][0].row.id).toBe('water_2026-01_x1')
    expect(textOf(p.tree)).toContain('What January cost$100')
  })
})

describe('a tap opens the cell', () => {
  const ONE = [r('gas_2026-12', 'gas', 'GAS', 12, -60, { dueDay: 20 }), r('tv_2026-11', 'tv', 'TV', 11, -15, { paid: true }), ...WATER]
  let setPaid
  beforeEach(() => {
    setPaid = vi.fn()
    ctx.current = { instances: ONE, setPaid, payAhead: vi.fn(), contributionKeys: new Set() }
  })
  const panelOf = (m) => m.find((e) => e.type === MatrixPanel).props

  it('a one-row cell: nothing is ticked until the panel says so', () => {
    const m = mount(Matrix, {})
    m.button('·60').props.onClick()
    expect(setPaid).not.toHaveBeenCalled()
    expect([panelOf(m).open, panelOf(m).row.key, panelOf(m).m]).toEqual([true, 'gas', 12])
    panelOf(m).onTick(panelOf(m).row.cells[12].rows[0])
    expect(setPaid).toHaveBeenCalledWith(ONE[0], true)
    m.button('✓15').props.onClick()                    // a paid one: its tick un-ticks it
    panelOf(m).onTick(panelOf(m).row.cells[11].rows[0])
    expect(setPaid).toHaveBeenLastCalledWith(ONE[1], false)
    panelOf(m).onClose()
    expect(panelOf(m).open).toBe(false)
  })

  it('a cell with several rows: the panel, never a tick', () => {
    const m = mount(Matrix, {})
    m.find((e) => typeof e.props?.onClick === 'function' && textOf(e) === '100×3').props.onClick()
    expect(setPaid).not.toHaveBeenCalled()
    expect([panelOf(m).row.key, panelOf(m).m]).toEqual(['water', 1])
  })

  it('a month nobody has opened: the panel, to pay it ahead', () => {
    ctx.current = { instances: OPENED, templates: TEMPLATES, effectiveAmount: amountOf, setPaid, payAhead: vi.fn(), contributionKeys: new Set() }
    const m = mount(Matrix, {})
    m.find((e) => e.type === 'select').props.onChange({ target: { value: '2027' } })
    m.all((e) => typeof e.props?.onClick === 'function' && e.type === 'button' && textOf(e) === '90')[0].props.onClick()
    expect(setPaid).not.toHaveBeenCalled()
    expect([panelOf(m).open, panelOf(m).row.key, panelOf(m).m]).toEqual([true, 'power', 2])
  })

  it('paying ahead from the panel closes it once written', async () => {
    const payAhead = vi.fn(async () => 1)
    ctx.current = { instances: OPENED, templates: TEMPLATES, effectiveAmount: amountOf, setPaid, payAhead, contributionKeys: new Set() }
    const m = mount(Matrix, {})
    m.find((e) => e.type === 'select').props.onChange({ target: { value: '2027' } })
    m.all((e) => e.type === 'button' && textOf(e) === '90')[0].props.onClick()
    await panelOf(m).onPayAhead(POWER, [{ y: 2027, m: 2 }])
    expect(payAhead).toHaveBeenCalledWith(POWER, [{ y: 2027, m: 2 }])
    expect(panelOf(m).open).toBe(false)
  })
})

// The savings contribution, MONTHLY SAVE (a transfer; into savings is stored negative):
//   JUN  regular 500 into savings, paid + an extra 200 into savings, not paid
//        + 150 taken back out of savings                cost 500 + 200 = 700, ×2
//        (money out of savings is not on the row)
//   JUL  regular 500 into savings, paid                  cost 500
//   AVG  (700 + 500) / 2 = 600
const SAVED = [
  r('save_2026-06', 'save', 'MONTHLY SAVE', 6, -500, { type: 'Transfer', category: 'Transfer', dueDay: 2, paid: true }),
  r('save_2026-06_x1', 'save', 'MONTHLY SAVE', 6, -200, { type: 'Transfer', category: 'Transfer', dueDay: 20, adhoc: true }),
  r('save_2026-06_x2', 'save', 'MONTHLY SAVE', 6, 150, { type: 'Transfer', category: 'Transfer', dueDay: 25, adhoc: true, paid: true }),
  r('save_2026-07', 'save', 'MONTHLY SAVE', 7, -500, { type: 'Transfer', category: 'Transfer', dueDay: 2, paid: true }),
]

describe('the savings contribution shows its extras like any bill', () => {
  const save = matrixRows(SAVED, 2026, false, new Set(['save'])).find((x) => x.key === 'save')
  it('an extra into savings is in the cell, counted; money back out of savings is not on the row', () => {
    expect(save.cells[6].rows.map((e) => e.row.id)).toEqual(['save_2026-06', 'save_2026-06_x1'])
    expect(save.cells[6].rows.map((e) => e.bill.type)).toEqual(['Expense', 'Expense'])
    expect([cellTotal(save.cells[6]), cellTotal(save.cells[7]), rowAverage(save)]).toEqual([700, 500, 600])
    const html = draw(SAVED, { contributionKeys: new Set(['save']) })
    expect(cellsOf(html, 'MONTHLY SAVE').slice(5, 7)).toEqual(['700×2', '✓500'])
    expect(avgOf(html, 'MONTHLY SAVE')).toBe('$600')
  })
  it('its panel lists each payment into savings with its own tick', () => {
    const onTick = vi.fn()
    const p = mount(PanelBody, { row: save, m: 6, year: 2026, onTick, onPayAhead: vi.fn() })
    expect(p.all((e) => /^Mark (paid|unpaid)$/.test(textOf(e)) && e.props.onClick).map(textOf)).toEqual(['Mark unpaid', 'Mark paid'])
    expect(textOf(p.tree)).toContain('What June cost$700')
  })
  it('with no bill marked, every transfer stays off', () => {
    expect(matrixRows(SAVED, 2026, false, new Set()).find((x) => x.key === 'save')).toBeUndefined()
  })
})

// A bill paid with a card: TUNES on SKYLINE VISA from the start.
const VISA = tpl('visa', 'SKYLINE VISA', 'Expense', { category: 'Credit Card', amount: -300, dueDay: 25 })
const TUNE = tpl('tune', 'TUNES', 'Expense', { amount: -11, dueDay: 14, paidWith: { card: 'visa' } })
const CARDS = [VISA, TUNE]
const TUNED = [
  r('tune_2026-11', 'tune', 'TUNES', 11, -11, { dueDay: 14 }),
  r('tune_2026-11_x1', 'tune', 'TUNES', 11, -4, { dueDay: 20, adhoc: true, paid: true }),
  r('visa_2026-11', 'visa', 'SKYLINE VISA', 11, -300, { category: 'Credit Card', dueDay: 25 }),
]

describe('a bill paid with a card', () => {
  const read = withCards(TUNED, CARDS)
  it('an owed month on the card is violet, never a late bill, however long ago', () => {
    const tune = matrixRows(read, 2026, false, new Set(), () => 'SKYLINE VISA').find((x) => x.key === 'tune')
    expect(tune.card).toBe('SKYLINE VISA')
    expect(toneOf(tune.cells[11].rows, TODAY)).toBe('text-violet-400')
    const visa = matrixRows(read, 2026, false, new Set(), () => null).find((x) => x.key === 'visa')
    expect(toneOf(visa.cells[11].rows, TODAY)).toBe('text-red-400 font-bold')   // the card payment itself is late
  })
  it('its panel says which card holds each row', () => {
    const tune = matrixRows(read, 2026, false, new Set(), NOCARD).find((x) => x.key === 'tune')
    const p = mount(PanelBody, { row: tune, m: 11, year: 2026, onTick: vi.fn(), onPayAhead: vi.fn() })
    expect(textOf(p.tree)).toContain('Regular · due 14 · on SKYLINE VISA · not paid')
  })
  it('a month not opened yet reads as on the card, in the grid and in the panel', () => {
    const tune = matrixRows([], 2027, false, new Set(), NOCARD, { templates: CARDS, today: TODAY, amountOf }).find((x) => x.key === 'tune')
    expect(tune.cells[2].ahead[0].bill.onCard).toEqual({ key: 'visa', name: 'SKYLINE VISA' })
    const p = mount(PanelBody, { row: tune, m: 2, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn() })
    expect(textOf(p.all((e) => e.props?.role === 'checkbox')[0])).toContain('FEB 2027 · due 14 · on SKYLINE VISA')
    ctx.current = { instances: read, templates: CARDS, effectiveAmount: amountOf, setPaid: vi.fn(), payAhead: vi.fn(), contributionKeys: new Set() }
    const html = renderToString(<Matrix />).replace(/<!-- -->/g, '')
    expect(html).toContain('💳 </span>TUNES')
    expect(html).toMatch(/border-violet-800[^"]*">11</)   // December, not opened: dashed, on the card
    expect(html).toContain('blue autopay · violet: on a card that month · 💳 on a card now · + money back')
  })
})

// The panel writes every figure in full, cents when it has them; the grid and AVG stay whole dollars.
const SONGS = tpl('songs', 'SONGS', 'Expense', { amount: -10.99, dueDay: 14 })
const TIPS = tpl('tips', 'TIPS', 'Income', { amount: 3000.5, dueDay: 1 })
const CENTS = [
  r('songs_2026-11', 'songs', 'SONGS', 11, -10.99, { dueDay: 14 }),
  r('songs_2026-11_x1', 'songs', 'SONGS', 11, -4.5, { dueDay: 20, adhoc: true }),
  r('songs_2026-11_x2', 'songs', 'SONGS', 11, 0.4, { dueDay: 22, adhoc: true, isCredit: true, paid: true }),
]

describe('the panel names each figure in full', () => {
  const songs = matrixRows(CENTS, 2026, false).find((x) => x.key === 'songs')
  it('each row, money back with its sign, and what the month cost', () => {
    const p = mount(PanelBody, { row: songs, m: 11, year: 2026, onTick: vi.fn(), onPayAhead: vi.fn() })
    const text = textOf(p.tree)
    expect(text).toContain('$10.99Regular')
    expect(text).toContain('$4.50One-off')
    expect(text).toContain('+$0.40Money back')
    expect(text).toContain('What November cost$15.09')
    // The grid keeps whole dollars, as before.
    expect(cellsOf(draw(CENTS), 'SONGS')[10]).toBe('15×3')
  })
  it('each month to pay ahead, and the button the exact sum of the months ticked', () => {
    const ahead = matrixRows([], 2027, false, new Set(), NOCARD, { templates: [SONGS], today: TODAY, amountOf }).find((x) => x.key === 'songs')
    const p = mount(PanelBody, { row: ahead, m: 2, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn() })
    expect(textOf(p.all((e) => e.props?.role === 'checkbox')[0])).toBe('☑ FEB 2027 · due 14$10.99')
    expect(textOf(p.button('Pay 1 month ahead · $10.99'))).toBe('Pay 1 month ahead · $10.99')
    for (const k of [1, 2]) p.all((e) => e.props?.role === 'checkbox')[k].props.onClick()
    expect(textOf(p.button('Pay 3 months ahead · $32.97'))).toBe('Pay 3 months ahead · $32.97')
  })
  it('income not opened yet: the figure expected, in full', () => {
    const tips = matrixRows([], 2027, true, new Set(), NOCARD, { templates: [TIPS], today: TODAY, amountOf }).find((x) => x.key === 'tips')
    const p = mount(PanelBody, { row: tips, m: 3, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn() })
    expect(textOf(p.tree)).toContain('Not opened yet: $3,000.50 expected.')
  })
})

// What a screen reader says for each cell: the bill, the month, its state and the figure.
describe('every cell has a name a screen reader can say', () => {
  const labelOf = (rows, key, m, year = 2026) => {
    const r = rows.find((x) => x.key === key)
    return cellLabel(r.name, m, year, r.cells[m], r.type, TODAY)
  }
  const water = matrixRows(WATER, 2026, false)
  it('part paid and late; not paid and late; money back; paid', () => {
    expect(labelOf(water, 'water', 1)).toBe('WATER, January 2026, part paid, 2 of 3 paid, late, $100, 3 rows')
    expect(labelOf(water, 'water', 2)).toBe('WATER, February 2026, not paid, late, $120')
    expect(labelOf(water, 'water', 3)).toBe('WATER, March 2026, not paid, money back $40')
    expect(labelOf(water, 'water', 4)).toBe('WATER, April 2026, paid, $0, 2 rows')
  })
  it('autopay; due today is not late; still to come', () => {
    const DEC = [r('net_2026-11', 'net', 'NET', 11, -60.5, { autopay: true, dueDay: 3 }),
      r('rent_2026-12', 'rent', 'RENT', 12, -900, { dueDay: 4 }), r('gas_2026-12', 'gas', 'GAS', 12, -60, { dueDay: 20 })]
    const rows = matrixRows(DEC, 2026, false)
    expect(labelOf(rows, 'net', 11)).toBe('NET, November 2026, not paid, autopay, $60.50')
    expect(labelOf(rows, 'rent', 12)).toBe('RENT, December 2026, not paid, $900')     // due today (4 Dec): not late
    expect(toneOf(rows.find((x) => x.key === 'rent').cells[12].rows, TODAY)).toBe('text-slate-400')
    expect(labelOf(rows, 'gas', 12)).toBe('GAS, December 2026, not paid, $60')
  })
  it('income received and part received', () => {
    const pay = matrixRows(PAY, 2026, true)
    expect(labelOf(pay, 'pay', 5)).toBe('PAY, May 2026, part received, 1 of 2 received, $2,000, 2 rows')
  })
  it('on a card, stored and not opened yet; not opened yet from the bank', () => {
    const read = withCards(TUNED, CARDS)
    expect(labelOf(matrixRows(read, 2026, false), 'tune', 11)).toBe('TUNES, November 2026, part paid, 1 of 2 paid, on SKYLINE VISA, $15, 2 rows')
    const next = matrixRows([], 2027, false, new Set(), NOCARD, { templates: [...CARDS, POWER], today: TODAY, amountOf })
    expect(labelOf(next, 'tune', 2, 2027)).toBe('TUNES, February 2027, not opened yet, on SKYLINE VISA, expected $11')
    expect(labelOf(next, 'power', 2, 2027)).toBe('POWER, February 2027, not opened yet, expected $90')
  })
  it('is on the grid button; the visible text does not change', () => {
    const html = draw(WATER)
    expect(html).toContain('aria-label="WATER, January 2026, part paid, 2 of 3 paid, late, $100, 3 rows"')
    expect(cellsOf(html, 'WATER').slice(0, 4)).toEqual(['100×3', '·120', '·+40', '✓0×2'])
  })
})

// A cell's figure and count describe the same rows: the stored ones when the
// month has any; a row not made yet is in the sheet, to pay ahead.
describe('a month opened with a row not made yet', () => {
  const HALF = tpl('half', 'HALF', 'Expense', { amount: -33, frequency: 'semimonthly', dueDay: 1, dueDay2: 15 })
  const ONE_OF_TWO = [r('half_2026-12', 'half', 'HALF', 12, -33, { dueDay: 1 })]
  const half = matrixRows(ONE_OF_TWO, 2026, false, new Set(), NOCARD, { templates: [HALF], today: TODAY, amountOf }).find((x) => x.key === 'half')
  it('reads its stored row alone, in the cell, its name and AVG; the sheet offers the other', () => {
    expect(half.cells[12].ahead).toHaveLength(1)
    ctx.current = { instances: ONE_OF_TWO, templates: [HALF], effectiveAmount: amountOf, setPaid: vi.fn(), payAhead: vi.fn(), contributionKeys: new Set() }
    const html = renderToString(<Matrix />).replace(/<!-- -->/g, '')
    expect(cellsOf(html, 'HALF')[11]).toBe('·33')
    expect(avgOf(html, 'HALF')).toBe('$33')
    expect(cellLabel(half.name, 12, 2026, half.cells[12], half.type, TODAY)).toBe('HALF, December 2026, not paid, late, $33')
    const p = mount(PanelBody, { row: half, m: 12, year: 2026, onTick: vi.fn(), onPayAhead: vi.fn() })
    expect(textOf(p.all((e) => e.props?.role === 'checkbox')[0])).toBe('☑ DEC 2026 · due 15$33')
  })
  it('a month not opened yet counts the rows opening it would make', () => {
    const next = matrixRows([], 2027, false, new Set(), NOCARD, { templates: [HALF], today: TODAY, amountOf }).find((x) => x.key === 'half')
    ctx.current = { instances: [], templates: [HALF], effectiveAmount: amountOf, setPaid: vi.fn(), payAhead: vi.fn(), contributionKeys: new Set() }
    const m = mount(Matrix, {})
    m.find((e) => e.type === 'select').props.onChange({ target: { value: '2027' } })
    expect(textOf(m.find((e) => e.props?.['aria-label']?.startsWith('HALF, January 2027')))).toBe('66×2')
    expect(next.cells[1].ahead).toHaveLength(2)
  })
})

describe('AVG with no stored month', () => {
  it('reads as a dash, not $0', () => {
    ctx.current = { instances: OPENED, templates: TEMPLATES, effectiveAmount: amountOf, setPaid: vi.fn(), contributionKeys: new Set(['save']) }
    const html = renderToString(<Matrix />).replace(/<!-- -->/g, '')
    expect(avgOf(html, 'MONTHLY SAVE')).toBe('—')
    expect(avgOf(html, 'POWER')).toBe('$90')
  })
})

describe('a bill due every few months: paying a later month only', () => {
  const QUART = tpl('quart', 'QUART', 'Expense', { amount: -300, dueDay: 10, frequency: 'quarterly', nextDue: { year: 2027, month: 1 } })
  const SEMI = tpl('semi', 'SEMI', 'Expense', { amount: -600, dueDay: 10, frequency: 'semiannual', nextDue: { year: 2027, month: 3 } })
  const ANNUAL = tpl('ann', 'ANNUAL', 'Expense', { amount: -900, dueDay: 10, frequency: 'annual', nextDue: { year: 2027, month: 2 } })
  const rowOf = (bill, year, stored = []) => matrixRows(stored, year, false, new Set(), NOCARD, { templates: [bill], today: TODAY, amountOf }).find((x) => x.key === bill.key)
  const boxes = (p) => p.all((e) => e.props?.role === 'checkbox')
  const warning = (p) => p.all((e) => e.type === 'p' && /next due date/.test(textOf(e))).map(textOf)
  // The words for picks in the viewed year, as the sheet tapped on month `m` says them.
  const says = (bill, year, m, picks, stored = []) =>
    skipLine(skippedDue(bill, picks.map((k) => ({ y: year, m: k })), stored, TODAY), year, aheadMonths(rowOf(bill, year, stored), m))
  const row27 = (id, month, paid, extra = {}) => r(id, 'quart', 'QUART', month, -300, { year: 2027, paid, dueDay: 10, ...extra })

  it('names the listed months the next due date moves past, before paying', () => {
    const quart = rowOf(QUART, 2027)
    expect(aheadMonths(quart, 1)).toEqual([1, 4, 7, 10])
    expect(skippedDue(QUART, [{ y: 2027, m: 10 }], [], TODAY)).toEqual([{ y: 2027, m: 1 }, { y: 2027, m: 4 }, { y: 2027, m: 7 }])
    const p = mount(PanelBody, { row: quart, m: 1, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn() })
    expect(warning(p)).toEqual([])                                  // January alone: nothing skipped
    boxes(p)[0].props.onClick(); boxes(p)[3].props.onClick()        // October only
    expect(warning(p)).toEqual(['This moves the next due date past January, April and July. Tick those too if they are still to pay.'])
    boxes(p)[0].props.onClick(); boxes(p)[2].props.onClick()        // January, July and October
    expect(warning(p)).toEqual(['This moves the next due date past April. Tick that too if it is still to pay.'])
    boxes(p)[1].props.onClick()                                     // all four
    expect(warning(p)).toEqual([])
  })
  it('names an earlier month of the year that the sheet does not list, and says to pay it from its own cell first', () => {
    // Tapping April lists April, July and October; January is due first.
    const quart = rowOf(QUART, 2027)
    expect(aheadMonths(quart, 4)).toEqual([4, 7, 10])
    const p = mount(PanelBody, { row: quart, m: 4, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn() })
    expect(warning(p)).toEqual(['This moves the next due date past January. It is not in this list: if it is still to pay, pay it first from its own cell.'])
    // Every six months, tapped in September: March is earlier in the year.
    expect(says(SEMI, 2027, 9, [9])).toBe('This moves the next due date past March. It is not in this list: if it is still to pay, pay it first from its own cell.')
  })
  it('names a month of an earlier year, with its year', () => {
    // Annual, viewed in 2028: February 2027 is still to pay.
    expect(aheadMonths(rowOf(ANNUAL, 2028), 2)).toEqual([2])
    expect(says(ANNUAL, 2028, 2, [2])).toBe('This moves the next due date past February 2027. It is not in this list: if it is still to pay, pay it first from its own cell.')
    // Every six months, viewed in 2028: March and September 2027.
    expect(says(SEMI, 2028, 3, [3])).toBe('This moves the next due date past March 2027 and September 2027. They are not in this list: if they are still to pay, pay them first from their own cells.')
  })
  it('listed and unlisted months together: tick the listed ones, pay the others from their cells', () => {
    expect(says(QUART, 2027, 4, [10])).toBe('This moves the next due date past January, April and July. Tick April and July too if they are still to pay. January is not in this list: if it is still to pay, pay it first from its own cell.')
    // Quarterly viewed in 2028, tapped in January, April 2028 ticked: four months of 2027 and January 2028.
    expect(says(QUART, 2028, 1, [4])).toBe('This moves the next due date past January 2027, April 2027, July 2027 and 2 more months. Tick January too if it is still to pay. January 2027, April 2027, July 2027 and October 2027 are not in this list: if they are still to pay, pay them first from their own cells.')
  })
  it('many months: the first three by name and a count of the rest', () => {
    expect(says(QUART, 2028, 4, [4])).toBe('This moves the next due date past January 2027, April 2027, July 2027 and 2 more months. They are not in this list: if they are still to pay, pay them first from their own cells.')
  })
  it('a month already paid, or a past month never opened, is not named; a stored month still unpaid is', () => {
    expect(says(QUART, 2027, 4, [4], [row27('quart_2027-01', 1, true)])).toBe(null)
    expect(says(QUART, 2027, 4, [4], [row27('quart_2027-01', 1, false)])).toBe('This moves the next due date past January. It is not in this list: if it is still to pay, pay it first from its own cell.')
    // A one-off charge in January does not stand for the bill's January.
    expect(says(QUART, 2027, 4, [4], [row27('quart_2027-01', 1, true), row27('quart_2027-01_x1', 1, false, { adhoc: true })])).toBe(null)
    // Due from October 2026, a month gone that was never opened: no row can come for it.
    const PAST = { ...QUART, nextDue: { year: 2026, month: 10 } }
    expect(skippedDue(PAST, [{ y: 2027, m: 1 }], [], TODAY)).toEqual([])
  })
  it('silent when nothing is skipped, and for a monthly bill', () => {
    expect(says(QUART, 2027, 1, [1])).toBe(null)
    expect(says(QUART, 2027, 1, [1, 4, 7, 10])).toBe(null)
    expect(skippedDue(POWER, [{ y: 2027, m: 5 }], [], TODAY)).toEqual([])
  })
  it('the sheet reads the stored rows it is given: an opened January still unpaid is named from the April sheet', () => {
    const stored = [row27('quart_2027-01', 1, false)]
    const quart = rowOf(QUART, 2027, stored)
    const p = mount(PanelBody, { row: quart, m: 4, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn(), stored })
    expect(warning(p)).toEqual(['This moves the next due date past January. It is not in this list: if it is still to pay, pay it first from its own cell.'])
    ctx.current = { undoAction: null, retireUndo: vi.fn(), instances: [row27('quart_2027-01', 1, true)] }
    const sheet = mount(MatrixPanel, { open: true, row: rowOf(QUART, 2027, ctx.current.instances), m: 4, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn(), onClose: vi.fn() })
    expect(sheet.find((e) => e.type === PanelBody).props.stored).toBe(ctx.current.instances)
  })
})

// Without the server's copy of the bills (no signal, or changes not yet sent),
// a payment whose ticks move the next due date is held (DataContext payAhead).
describe("paying ahead without the server's copy", () => {
  const QUART = tpl('quart', 'QUART', 'Expense', { amount: -300, dueDay: 10, frequency: 'quarterly', nextDue: { year: 2027, month: 1 } })
  const rowOf = (bill, year) => matrixRows([], year, false, new Set(), NOCARD, { templates: [bill], today: TODAY, amountOf }).find((x) => x.key === bill.key)
  it('a bill due every few months: the button is held and the sheet says why', async () => {
    const onPayAhead = vi.fn()
    const p = mount(PanelBody, { row: rowOf(QUART, 2027), m: 1, year: 2027, onTick: vi.fn(), onPayAhead, confirmed: false })
    const pay = p.button('Pay 1 month ahead · $300')
    expect(pay.props.disabled).toBe(true)
    expect(textOf(p.tree)).toContain(HELD_LINE)
    await pay.props.onClick()
    expect(onPayAhead).not.toHaveBeenCalled()
  })
  it('a wait that goes on: the held line, then after LONG_WAIT_MS one line in its place; confirmed: none and Pay comes on; a later wait starts young', async () => {
    vi.useFakeTimers()
    try {
      const props = { row: rowOf(QUART, 2027), m: 1, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn(), confirmed: false }
      const p = mount(PanelBody, props)
      const held = () => p.all((e) => e.type === 'p' && [HELD_LINE, HELD_LONG_LINE].includes(textOf(e))).map(textOf)
      expect(held()).toEqual([HELD_LINE])
      await vi.advanceTimersByTimeAsync(LONG_WAIT_MS - 1)
      expect(held()).toEqual([HELD_LINE])
      await vi.advanceTimersByTimeAsync(1)
      expect(held()).toEqual([HELD_LONG_LINE])
      expect(p.button('Pay 1 month ahead · $300').props.disabled).toBe(true)
      p.rerender({ ...props, confirmed: true })
      expect(held()).toEqual([])
      expect(p.button('Pay 1 month ahead · $300').props.disabled).toBe(false)
      p.rerender({ ...props, confirmed: false })
      expect(held()).toEqual([HELD_LINE])
      await vi.advanceTimersByTimeAsync(LONG_WAIT_MS)
      expect(held()).toEqual([HELD_LONG_LINE])
      // Nothing ticked: nothing held, so no line, long wait or not.
      p.all((e) => e.props?.role === 'checkbox')[0].props.onClick()
      expect(held()).toEqual([])
    } finally { vi.useRealTimers() }
  })
  it('the panel counts from when it opens, and a short wait then another starts the count again', async () => {
    vi.useFakeTimers()
    try {
      await vi.advanceTimersByTimeAsync(60_000)
      const props = { row: rowOf(QUART, 2027), m: 1, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn(), confirmed: false }
      const p = mount(PanelBody, props)
      const held = () => p.all((e) => e.type === 'p' && [HELD_LINE, HELD_LONG_LINE].includes(textOf(e))).map(textOf)
      expect(held()).toEqual([HELD_LINE])
      await vi.advanceTimersByTimeAsync(LONG_WAIT_MS - 1000)
      p.rerender({ ...props, confirmed: true })
      p.rerender({ ...props, confirmed: false })
      await vi.advanceTimersByTimeAsync(LONG_WAIT_MS - 1)
      expect(held()).toEqual([HELD_LINE])
      await vi.advanceTimersByTimeAsync(1)
      expect(held()).toEqual([HELD_LONG_LINE])
    } finally { vi.useRealTimers() }
  })
  it('the held lines, in these words: the saved copy online, never the server', () => {
    expect(HELD_LINE).toBe("Paying ahead moves this bill's next due date, so it waits for the saved copy of your bills online.")
    expect(HELD_LONG_LINE).toBe('Still waiting for the saved copy online. Pay can still come on by itself. If it stays off a minute after signal is back, close every copy of the app and reopen it. That loses these ticks; all you saved stays, offline saves too.')
    for (const line of [HELD_LINE, HELD_LONG_LINE]) expect(line).not.toMatch(/server/i)
    expect(HELD_LONG_LINE).not.toMatch(/no saved copy/i)
  })
  it('the long held line has each part: still waiting, Pay can still come on by itself, what to do if not, what it costs here, and that all else stays', () => {
    for (const [what, part] of [
      ['still waiting, and a saved copy exists', /^Still waiting for the saved copy online\./],
      ['Pay can still come on by itself', /\bPay can still come on by itself\./],
      ['what to do, only if it stays off a minute after signal is back', /If it stays off a minute after signal is back, close every copy of the app and reopen it\./],
      ['what closing and reopening costs here, said as its cost', /reopen it\. That loses these ticks;/],
      ['what was saved stays, saves made with no signal included', /; all you saved stays, offline saves too\.$/],
    ]) expect([what, part.test(HELD_LONG_LINE)]).toEqual([what, true])
    // the loss is the cost of closing and reopening, never said flat; and it promises only what was saved, not "all else"
    expect(HELD_LONG_LINE).not.toMatch(/\b(is|are) lost\b/)
    expect(HELD_LONG_LINE).not.toMatch(/\b(all|everything) else\b/)
  })
  it('the long held line says Pay can still come on by itself before it says what to do if it stays off', () => {
    const byItself = HELD_LONG_LINE.indexOf('can still come on by itself'), stays = HELD_LONG_LINE.indexOf('stays off a minute after signal is back')
    expect(byItself).toBeGreaterThan(-1)
    expect(stays).toBeGreaterThan(byItself)
  })
  it('with nothing ticked there is nothing to hold, and no line', () => {
    const p = mount(PanelBody, { row: rowOf(QUART, 2027), m: 1, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn(), confirmed: false })
    expect(textOf(p.tree)).toContain(HELD_LINE)
    p.all((e) => e.props?.role === 'checkbox')[0].props.onClick()
    expect(textOf(p.button('Tick a month to pay ahead'))).toBe('Tick a month to pay ahead')
    expect(textOf(p.tree)).not.toContain(HELD_LINE)
  })
  it('a monthly bill moves no date: it is paid ahead as with signal', async () => {
    const onPayAhead = vi.fn(async () => 1)
    const p = mount(PanelBody, { row: rowOf(SONGS, 2027), m: 2, year: 2027, onTick: vi.fn(), onPayAhead, confirmed: false })
    const pay = p.button('Pay 1 month ahead · $10.99')
    expect(pay.props.disabled).toBe(false)
    expect(textOf(p.tree)).not.toContain(HELD_LINE)
    await pay.props.onClick()
    expect(onPayAhead).toHaveBeenCalledWith(expect.objectContaining({ key: 'songs' }), [{ y: 2027, m: 2 }])
  })
  it("with the server's copy, the quarterly bill goes; the open sheet takes the view from the app", () => {
    const p = mount(PanelBody, { row: rowOf(QUART, 2027), m: 1, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn() })
    expect(p.button('Pay 1 month ahead · $300').props.disabled).toBe(false)
    for (const [viewConfirmed, confirmed] of [[false, false], [true, true], [undefined, true]]) {
      ctx.current = { undoAction: null, retireUndo: vi.fn(), instances: [], viewConfirmed }
      const sheet = mount(MatrixPanel, { open: true, row: rowOf(QUART, 2027), m: 1, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn(), onClose: vi.fn() })
      expect(sheet.find((e) => e.type === PanelBody).props.confirmed).toBe(confirmed)
    }
  })
})

describe('the sheet of an income row that went back out', () => {
  it('calls it a credit, as the Month screen does; money back on a bill keeps its words', () => {
    const BACK = [...PAY, r('pay_2026-05_x1', 'pay', 'PAY', 5, 200, { type: 'Income', category: 'Income', adhoc: true, isCredit: true, dueDay: 20 })]
    const pay = matrixRows(BACK, 2026, true).find((x) => x.key === 'pay')
    const p = mount(PanelBody, { row: pay, m: 5, year: 2026, onTick: vi.fn(), onPayAhead: vi.fn() })
    expect(textOf(p.tree)).toContain('Credit · due 20')
    expect(textOf(p.tree)).not.toContain('Money back')
    const water = matrixRows(WATER, 2026, false).find((x) => x.key === 'water')
    expect(textOf(mount(PanelBody, { row: water, m: 3, year: 2026, onTick: vi.fn(), onPayAhead: vi.fn() }).tree)).toContain('Money back · due 5')
  })
})

describe('paying ahead a bill on a card', () => {
  const tune = matrixRows([], 2027, false, new Set(), NOCARD, { templates: CARDS, today: TODAY, amountOf }).find((x) => x.key === 'tune')
  it('marks the months paid, and says the charge goes on the card and is counted in its payments', () => {
    const p = mount(PanelBody, { row: tune, m: 2, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn() })
    expect(textOf(p.button('Mark 1 month paid · $11'))).toBe('Mark 1 month paid · $11')
    expect(textOf(p.tree)).toContain("The charge goes on SKYLINE VISA: its money is counted once, in SKYLINE VISA's payments.")
    for (const k of [1, 2]) p.all((e) => e.props?.role === 'checkbox')[k].props.onClick()
    expect(textOf(p.button('Mark 3 months paid · $33'))).toBe('Mark 3 months paid · $33')
    expect(textOf(p.tree)).toContain("These charges go on SKYLINE VISA: their money is counted once, in SKYLINE VISA's payments.")
    expect(textOf(p.tree)).not.toContain('Pay ')
    for (const k of [0, 1, 2]) p.all((e) => e.props?.role === 'checkbox')[k].props.onClick()
    expect(p.button('Tick a month to mark paid').props.disabled).toBe(true)
  })
  it('the months on a card, when only some are', () => {
    const LATER = { ...TUNE, paidWith: { card: 'visa', since: { year: 2027, month: 4 } } }
    const row = matrixRows([], 2027, false, new Set(), NOCARD, { templates: [VISA, LATER], today: TODAY, amountOf }).find((x) => x.key === 'tune')
    expect(cardLines(row, [3, 4, 5])).toEqual(["The charge for April and May goes on SKYLINE VISA: their money is counted once, in SKYLINE VISA's payments."])
    const p = mount(PanelBody, { row, m: 3, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn() })
    expect(textOf(p.button('Pay 1 month ahead · $11'))).toBe('Pay 1 month ahead · $11')
    p.all((e) => e.props?.role === 'checkbox')[1].props.onClick()   // April, on the card, beside March from the bank
    expect(textOf(p.button('Pay 2 months ahead · $22'))).toBe('Pay 2 months ahead · $22')
    expect(textOf(p.tree)).toContain("The charge for April goes on SKYLINE VISA: its money is counted once, in SKYLINE VISA's payments.")
  })
})

describe('the rest of the sheet and the grid', () => {
  it('the Undo for what changed since the sheet opened is in it; an older one is not', () => {
    const power = matrixRows(OPENED, 2027, false, new Set(), NOCARD, AHEAD).find((x) => x.key === 'power')
    const props = { open: true, row: power, m: 2, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn(), onClose: vi.fn() }
    // The footer (Undo and Done) is handed to the sheet's body.
    const undoIn = () => [].concat(mount(MatrixPanel, props).find((e) => e.type === PanelBody).props.footer.props.children)
      .find((c) => c?.type === SheetUndo)
    ctx.current = { undoAction: { label: 'Paid ahead: POWER', at: Date.now() + 60000, undo: vi.fn() }, retireUndo: vi.fn() }
    expect(undoIn()?.props.action.label).toBe('Paid ahead: POWER')
    ctx.current = { undoAction: { label: 'Paid: GAS', at: Date.now() - 60000, undo: vi.fn() }, retireUndo: vi.fn() }
    expect(undoIn()).toBeUndefined()
  })
  it('two fast taps on Pay write the months once', () => {
    const power = matrixRows(OPENED, 2027, false, new Set(), NOCARD, AHEAD).find((x) => x.key === 'power')
    const onPayAhead = vi.fn(() => new Promise(() => {}))      // the first write is still on its way
    const p = mount(PanelBody, { row: power, m: 2, year: 2027, onTick: vi.fn(), onPayAhead })
    p.button('Pay 1 month ahead · $90').props.onClick()
    p.button('Pay 1 month ahead · $90').props.onClick()
    expect(onPayAhead).toHaveBeenCalledTimes(1)
  })
  it('a sheet whose month has gone still has Done in the footer that reaches the bottom', () => {
    const power = matrixRows(OPENED, 2027, false, new Set(), NOCARD, AHEAD).find((x) => x.key === 'power')
    ctx.current = { undoAction: null, retireUndo: vi.fn() }
    const onClose = vi.fn()
    const p = mount(MatrixPanel, { open: true, row: { ...power, cells: {} }, m: 2, year: 2027, onTick: vi.fn(), onPayAhead: vi.fn(), onClose })
    expect(p.all((e) => e.type === PanelBody)).toHaveLength(0)
    const footer = p.find((e) => e.type === SheetFooter)
    expect(textOf(footer)).toBe('Done')
    p.button('Done').props.onClick()
    expect(onClose).toHaveBeenCalledOnce()
  })
  it('a month not opened yet takes the figure the bill would take now, not its stored amount', () => {
    const fromHistory = (t) => (t.key === 'power' ? -97.25 : t.amount)
    const power = matrixRows([], 2027, false, new Set(), NOCARD, { templates: [POWER], today: TODAY, amountOf: fromHistory }).find((x) => x.key === 'power')
    expect(power.cells[3].ahead[0].bill.amount).toBe(-97.25)
  })
  it('a month not opened yet is never coloured as paid', () => {
    ctx.current = { instances: OPENED, templates: TEMPLATES, effectiveAmount: amountOf, setPaid: vi.fn(), contributionKeys: new Set(['save']) }
    const html = renderToString(<Matrix />).replace(/<!-- -->/g, '')
    const dec = html.split('<tr ').find((l) => l.includes('>MONTHLY SAVE<')).split('<td').at(-2)
    expect(dec).toContain('border-dashed')
    expect(dec).not.toContain('text-emerald-400')
  })
})
