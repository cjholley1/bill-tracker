// B5 in the month row sheet: the bill's history under the amount field, and
// the warning while a figure is typed, before saving. Made-up household.
import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { EditInstanceSheet } = await import('./EditInstanceSheet.jsx')
const { BillHistory, AmountWarning } = await import('./BillHistory.jsx')
const { AmountEditor, Field } = await import('./ui.jsx')
const { billHistory } = await import('../lib/billHistory.js')

const row = (y, m, amount, extra = {}) => ({ id: `power_${y}-${String(m).padStart(2, '0')}`, templateKey: 'power', year: y, month: m, seq: 1,
  name: 'POWER', category: 'Bill', type: 'Expense', amount, paid: false, dueDay: 17, ...extra })
const past = [[2025, 12, -176.8], [2026, 6, -101.1], [2026, 7, -98.2], [2026, 8, -104.9], [2026, 9, -105.48], [2026, 10, -109.7], [2026, 11, -118.3]]
  .map(([y, m, a]) => row(y, m, a, { paid: true }))
const dec = row(2026, 12, -176.38)
const power = { key: 'power', name: 'POWER', type: 'Expense', category: 'Bill', active: true }
const open = (inst = dec, instances = [...past, inst]) => {
  ctx.current = { instances, templateFor: () => power, updateInstance: vi.fn(), deleteInstance: vi.fn(), addAdhoc: vi.fn() }
  return mount(EditInstanceSheet, { inst, onClose: () => {} })
}
const editor = (s) => s.find((e) => e.type === AmountEditor)
const order = (s) => s.all((e) => e.type === Field || e.type === BillHistory || e.type === AmountWarning)
  .map((e) => (e.type === Field ? e.props.label : e.type.name))

describe('the history in the row sheet', () => {
  it('sits under the amount and day, above the notes, the amount field where it was', () => {
    const s = open()
    expect(order(s)).toEqual(['Amount', 'Day of month', 'BillHistory', 'Notes'])
    expect(s.find((e) => e.type === BillHistory).props.hist).toEqual(billHistory(dec, [...past, dec]))
  })
  it('none for a bill with nothing recorded before', () => {
    expect(open(dec, [dec]).all((e) => e.type === BillHistory)).toHaveLength(0)
  })
})

describe('the warning while typing', () => {
  it('no warning as the sheet opens, with December\'s own $176.38', () => {
    expect(open().all((e) => e.type === AmountWarning)).toHaveLength(0)
  })
  it('$340 warns as it is typed, before any save; back to the figure, it goes', () => {
    const s = open()
    editor(s).props.onType('340')
    const w = s.find((e) => e.type === AmountWarning)
    expect(w.props.warning).toEqual({ typed: 340, usual: 105.19 })
    expect(order(s)).toEqual(['Amount', 'Day of month', 'AmountWarning', 'BillHistory', 'Notes'])
    expect(ctx.current.updateInstance).not.toHaveBeenCalled()
    editor(s).props.onType('176.38')
    expect(s.all((e) => e.type === AmountWarning)).toHaveLength(0)
  })
  it('a December figure in line with last December does not warn', () => {
    const s = open(row(2026, 12, 0))
    editor(s).props.onType('176.38')
    expect(s.all((e) => e.type === AmountWarning)).toHaveLength(0)
  })
  it('it is only a warning: Save still saves the figure', () => {
    const s = open()
    editor(s).props.onType('340')
    editor(s).props.onCommit('340')
    s.button('Save').props.onClick()
    expect(ctx.current.updateInstance.mock.calls[0][1].amount).toBe(340)
  })
  it('the words', () => {
    const html = renderToString(<AmountWarning warning={{ typed: 340, usual: 105.19 }} />).replace(/<!-- -->/g, '')
    expect(html.replace(/<[^>]+>/g, ''))
      .toBe('Well above usual: $340.00 against a usual $105.19. Check the figure before you save.')
  })
})

describe('the history block', () => {
  const html = renderToString(<BillHistory hist={billHistory(dec, [...past, dec])} type="Expense" />).replace(/<!-- -->/g, '')
  it('the six figures with their months, the usual and last December', () => {
    for (const s of ['Last 6 recorded', 'Nov 2026', '$118.30', 'Jun 2026', '$101.10', 'Usual', '$105.19', 'Last Dec', '$176.80', 'Past 12 months']) {
      expect(html).toContain(s)
    }
    expect(html).toMatch(/>Usual<\/span><span class="[^"]*">\$105\.19<\/span>/)   // the figure alone, nothing before it
    expect(html).not.toContain('Dec 2025</span>')   // last December is named in the last-year line, not the list
  })
  it('twelve bars, one outlined', () => {
    expect(html.match(/rounded-sm/g)).toHaveLength(12)
    expect(html.match(/outline-amber-300/g)).toHaveLength(1)
  })
  it('a balance or transfer shows its sign; a bill shows its size', () => {
    const t = renderToString(<BillHistory hist={{ ...billHistory(dec, [...past, dec]) }} type="Transfer" />)
    expect(t).toContain('-$118.30')
    expect(html).not.toContain('-$')
  })
})

// M1 on screen: November's row was never ticked or typed (a missed bill), so
// it is a gap; with two recorded figures there is no usual and no warning.
describe('the block with a gap and too few figures', () => {
  const missedNov = row(2026, 11, -193.51)                       // paid false, no userOverride
  const two = [row(2026, 9, -105.48, { paid: true }), row(2026, 10, -109.7, { paid: true })]
  it('a missed month is not listed and its bar is flat', () => {
    const hist = billHistory(dec, [...past.slice(0, -1), missedNov, dec])
    const out = renderToString(<BillHistory hist={hist} type="Expense" />).replace(/<!-- -->/g, '')
    expect(out).not.toContain('$193.51')
    expect(out).not.toContain('Nov 2026</span>')                 // not in the list (the bars' label names the span)
    expect(out).toContain('Last 6 recorded')
    expect(out.match(/h-\[2px\] bg-slate-700/g)).toHaveLength(6)   // Jan to May and November
  })
  it('two recorded figures: listed, the usual reads "needs 3 recorded", and nothing warns', () => {
    const hist = billHistory(dec, [...two, missedNov, dec])
    const out = renderToString(<BillHistory hist={hist} type="Expense" />).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ')
    expect(out.replace(/\s+/g, ' ')).toContain('Usual needs 3 recorded')
    expect(out).toContain('Last 2 recorded')
    const s = open(dec, [...two, missedNov, dec])
    editor(s).props.onType('900')
    expect(s.all((e) => e.type === AmountWarning)).toHaveLength(0)
  })
})

describe('AmountEditor hears typing without committing it', () => {
  it('onType gets each change; onCommit only on leaving with a change', () => {
    const onType = vi.fn(), onCommit = vi.fn()
    const m = mount(AmountEditor, { value: '10', onType, onCommit })
    const input = m.find((e) => e.type === 'input')
    input.props.onChange({ target: { value: '12' } })
    expect(onType).toHaveBeenCalledWith('12')
    expect(onCommit).not.toHaveBeenCalled()
    m.find((e) => e.type === 'input').props.onBlur()
    expect(onCommit).toHaveBeenCalledWith('12')
  })
  it('without onType it is as it was', () => {
    const m = mount(AmountEditor, { value: '10', onCommit: vi.fn() })
    expect(() => m.find((e) => e.type === 'input').props.onChange({ target: { value: '12' } })).not.toThrow()
  })
})

// Item 6: the caption line names the row's category, which may be a long
// unbroken name someone typed; it wraps inside the sheet.
describe('the caption line', () => {
  it('"CATEGORY · MONTH ONLY" breaks anywhere', () => {
    const long = 'C'.repeat(200)
    const s = open({ ...dec, category: long })
    const caption = s.find((e) => e.type === 'div' && typeof e.props.className === 'string' && e.props.className.includes('uppercase') && textOf(e).startsWith(long))
    expect(caption.props.className.split(' ')).toContain('[overflow-wrap:anywhere]')
    expect(textOf(caption)).toBe(`${long} · December 2026 only`)
  })
})

// Item 7: one short line says what a flat dash is, only when a bar is one.
describe('the line about a flat dash', () => {
  const LINE = 'A flat dash: nothing recorded that month.'
  const draw = (hist) => renderToString(<BillHistory hist={hist} type="Expense" />).replace(/<!-- -->/g, '')
  it('shows when one of the twelve months is a gap', () => {
    const out = draw(billHistory(dec, [...past.slice(0, -1), row(2026, 11, -193.51), dec]))   // November not ticked
    expect(out).toContain(LINE)
    expect(out.split(LINE)).toHaveLength(2)                     // once
  })
  it('not when every month has a figure', () => {
    const full = []
    for (let k = 0; k < 12; k++) { const m = ((11 + k) % 12) + 1, y = k === 0 ? 2025 : 2026; full.push(row(y, m, -100 - k, { paid: true })) }
    const hist = billHistory(dec, [...full, dec])
    expect(hist.bars.every((b) => b.amount != null)).toBe(true)
    expect(draw(hist)).not.toContain('flat dash')
  })
})
