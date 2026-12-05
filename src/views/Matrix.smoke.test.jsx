// The Yearly Matrix and the savings contribution: the marked transfer has a row
// like a bill, every payment into savings is in its month's cell, money coming
// back out is not, and any other transfer stays off the grid.
import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { todayParts } from '../lib/dates'

const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { Matrix, matrixRows } = await import('./Matrix.jsx')

const Y = todayParts().y
const row = (templateKey, name, type, month, amount, extra = {}) => ({
  id: `${templateKey}_${Y}-${month}`, templateKey, name, type, category: type === 'Transfer' ? 'Transfer' : 'Bill',
  year: Y, month, amount, paid: false, dueDay: 2, ...extra,
})
// Stored in the owner's convention: a negative transfer is money going into savings.
const instances = [
  row('save', 'MONTHLY SAVE', 'Transfer', 1, -500, { paid: true }),
  row('save', 'MONTHLY SAVE', 'Transfer', 2, 300),            // taken back out
  row('save', 'MONTHLY SAVE', 'Transfer', 3, -500),
  row('line', 'OLD LINE', 'Transfer', 1, -400),               // not marked
  row('line', 'OLD LINE', 'Transfer', 2, 1000),
  row('power', 'POWER', 'Expense', 1, -90),
]
const marked = new Set(['save'])

describe('the Yearly Matrix and the savings contribution', () => {
  it('gives the marked contribution a row whose cells are its payments into savings', () => {
    const rows = matrixRows(instances, Y, false, marked)
    expect(rows.map((r) => r.name).sort()).toEqual(['MONTHLY SAVE', 'POWER'])
    const save = rows.find((r) => r.name === 'MONTHLY SAVE')
    expect(Object.keys(save.cells).map(Number)).toEqual([1, 3])   // February's withdrawal is no cell
    expect(save.cells[1].rows[0].bill).toMatchObject({ type: 'Expense', amount: -500, paid: true })
    // A tap writes to the stored row, which keeps its own type and sign.
    expect(save.cells[3].rows.map((e) => e.row)).toEqual([instances[2]])
    expect(save.cells[3].rows[0].row).toMatchObject({ type: 'Transfer', amount: -500 })
  })

  it('draws one-offs with no bill on lines of their own beside the contribution, a refund as money back', () => {
    const noBill = { templateKey: null, adhoc: true, type: 'Expense', category: 'Bill', year: Y, month: 3, dueDay: 9, paid: false }
    const boots = { ...noBill, id: 'oneoff_x1', name: 'RETURNED BOOTS', amount: 40, isCredit: true }
    const vet = { ...noBill, id: 'oneoff_x2', name: 'VET', amount: -120, isCredit: false }
    const vet2 = { ...vet, id: 'oneoff_x3', amount: -60 }
    const rows = matrixRows([...instances, boots, vet, vet2], Y, false, marked)
    expect(rows.map((r) => r.key).sort()).toEqual(['oneoff_x1', 'oneoff_x2', 'oneoff_x3', 'power', 'save'])
    ctx.current = { instances: [...instances, boots, vet], setPaid: () => {}, contributionKeys: marked }
    const html = renderToString(<Matrix />).replace(/<!-- -->/g, '')
    expect(html).toContain('·+40')
    expect(html).toContain('·120')
    expect(html).toContain('✓500')
  })

  it('an extra payment into savings joins the regular one in its cell, as on any bill', () => {
    // March: the regular 500 (unticked) and an extra 75 into savings, either order.
    const extra = row('save', 'MONTHLY SAVE', 'Transfer', 3, -75, { id: 'save_x75', adhoc: true, paid: true })
    for (const list of [[...instances, extra], [extra, ...instances]]) {
      const save = matrixRows(list, Y, false, marked).find((r) => r.name === 'MONTHLY SAVE')
      expect(save.cells[3].rows.map((e) => e.row.id).sort()).toEqual([instances[2].id, 'save_x75'].sort())
      expect(save.cells[3].rows.map((e) => e.bill.amount).sort()).toEqual([-500, -75])
      ctx.current = { instances: list, setPaid: () => {}, contributionKeys: marked }
      const html = renderToString(<Matrix />).replace(/<!-- -->/g, '')
      expect(html).toMatch(/aria-label="1 of 2 paid"[^>]*><\/span>575<sup[^>]*>×2/)
    }
  })

  it('an ordinary bill with two rows in a month keeps both in its cell', () => {
    const extra = row('power', 'POWER', 'Expense', 1, -20, { id: 'power_x20', adhoc: true, dueDay: 9 })
    for (const list of [[...instances, extra], [extra, ...instances]]) {
      const cell = matrixRows(list, Y, false, marked).find((r) => r.name === 'POWER').cells[1]
      expect(cell.rows.map((e) => e.row)).toEqual([instances[5], extra])   // by day: the 2nd, then the 9th
    }
  })

  it('leaves every transfer off when none is marked, as before', () => {
    expect(matrixRows(instances, Y, false, new Set()).map((r) => r.name)).toEqual(['POWER'])
  })

  it('with nothing marked, draws exactly what it draws with no transfers at all', () => {
    const draw = (list) => { ctx.current = { instances: list, setPaid: () => {}, contributionKeys: new Set() }; return renderToString(<Matrix />) }
    expect(draw(instances)).toBe(draw(instances.filter((i) => i.type !== 'Transfer')))
  })

  it('draws the contribution row with its figures as sizes, and no row for the other transfer', () => {
    ctx.current = { instances, setPaid: () => {}, contributionKeys: marked }
    const html = renderToString(<Matrix />).replace(/<!-- -->/g, '')
    expect(html).toContain('MONTHLY SAVE')
    expect(html).toContain('✓500')
    expect(html).not.toContain('OLD LINE')
    const cells = [...html.matchAll(/>([✓·])(-?\d+)</g)].map((m) => m[1] + m[2])
    expect(cells.sort()).toEqual(['·500', '·90', '✓500'])   // March, POWER, January; no withdrawal, no minus
  })
})
