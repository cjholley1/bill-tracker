// T2, option "sum keys": the + − × ÷ row that sits above the number keypad
// while a field that reads sums is in use. Made-up household.
import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'

const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { insertAt, SUM_KEYS } = await import('./SumKeys.jsx')
const { AmountEditor } = await import('./ui.jsx')
const { parseAmount } = await import('../lib/money.js')

describe('insertAt', () => {
  // A tap into a balances field selects its whole figure; a sum key then adds to it.
  it('with the whole of a non-empty text selected, the sign goes after it, cursor at the end', () => {
    expect(insertAt('4638', 0, 4, '+')).toEqual({ text: '4638+', caret: 5 })
    expect(insertAt('-25.40', 0, 6, '-')).toEqual({ text: '-25.40-', caret: 7 })
    expect(insertAt('100/3', 0, 5, '*')).toEqual({ text: '100/3*', caret: 6 })
  })
  it('a part selected is still replaced; an empty field still takes the sign', () => {
    expect(insertAt('4638', 0, 3, '+')).toEqual({ text: '+8', caret: 1 })
    expect(insertAt('4638', 1, 4, '+')).toEqual({ text: '4+', caret: 2 })
    expect(insertAt('', 0, 0, '-')).toEqual({ text: '-', caret: 1 })
    expect(insertAt('', null, null, '+')).toEqual({ text: '+', caret: 1 })
  })
  it('puts the sign at the cursor, or in place of a selection, and moves the cursor past it', () => {
    expect(insertAt('1200', 4, 4, '/')).toEqual({ text: '1200/', caret: 5 })
    expect(insertAt('100', 0, 0, '-')).toEqual({ text: '-100', caret: 1 })
    expect(insertAt('1200', 1, 3, '+')).toEqual({ text: '1+0', caret: 2 })
  })
  it('with no cursor known it adds at the end; a cursor past the end is held to it', () => {
    expect(insertAt('12', null, null, '*')).toEqual({ text: '12*', caret: 3 })
    expect(insertAt('12', 9, 9, '*')).toEqual({ text: '12*', caret: 3 })
  })
})

describe('the keys', () => {
  it('are + − × ÷, and what each puts in is read as that sum', () => {
    expect(SUM_KEYS.map(([label]) => label)).toEqual(['+', '−', '×', '÷'])
    const [plus, minus, times, div] = SUM_KEYS.map(([, ch]) => ch)
    expect(parseAmount(`1200${div}12`)).toBe(100)
    expect(parseAmount(`100${plus}20`)).toBe(120)
    expect(parseAmount(`100${minus}20`)).toBe(80)
    expect(parseAmount(`12${times}3.5`)).toBe(42)
  })
  it('show for every money field that reads sums: the amount editor carries the mark', () => {
    const html = renderToString(<AmountEditor value="210" onCommit={() => {}} />)
    expect(html).toMatch(/<input[^>]*data-sum=""/)
    expect(html).toContain('inputMode="decimal"')
  })
})
