// Health's share axes (kept, cushion, fixed bills, growth) are measured with the labels recharts will
// draw: each width is worked from autoAxisLabels with decimals not allowed, as each YAxis is drawn
// (allowDecimals={false}). Rendered to markup with the charts drawn as their props. Made-up figures only.
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('recharts', async () => {
  const chart =(name) => ({ children }) => <><pre data-chart={name} />{children}</>
  const none = () => null
  // every y axis prints what it is drawn with
  const YAxis = ({ allowDecimals, width }) => <i data-axis={JSON.stringify({ allowDecimals: allowDecimals ?? null, width: width ?? null })} />
  return {
    ResponsiveContainer: ({ children }) => <div>{children}</div>, Tooltip: none,
    LineChart: chart('line'), BarChart: chart('bar'), ComposedChart: chart('composed'),
    ReferenceLine: none, Customized: none, Line: none, Bar: none, Cell: none, XAxis: none, YAxis, CartesianGrid: none, LabelList: none,
  }
})
// autoAxisLabels as it is, with every call Health makes recorded
vi.mock('./parts', async (importOriginal) => {
  const parts = await importOriginal()
  return { ...parts, autoAxisLabels: vi.fn(parts.autoAxisLabels) }
})
const { Health } = await import('./Health.jsx')
const { autoAxisLabels } = await import('./parts')
const { buildLedger } = await import('../../lib/advisor.js')
const { addMonths } = await import('../../lib/dates.js')

const TODAY = { y: 2027, m: 1, day: 10 }
const TEMPLATES = [
  { key: 'pay', name: 'Paycheck', type: 'Income', category: 'Income', active: true },
  { key: 'rent', name: 'Rent', type: 'Expense', category: 'Housing', active: true },
  { key: 'food', name: 'Groceries', type: 'Expense', category: 'Food', active: true },
  { key: 'chk', name: 'Checking Balance', type: 'Balance', category: 'Balance', active: true },
]
function rows() {
  const out = []
  for (let k = 26; k >= 0; k--) {
    const { y, m } = addMonths(TODAY.y, TODAY.m, -k)
    const r = (key, category, type, amount) => out.push({ id: `${key}_${y}-${m}`, templateKey: key, name: key, category, type, year: y, month: m, amount, paid: true })
    r('pay', 'Income', 'Income', 5000 + 40 * k)
    r('rent', 'Housing', 'Expense', -1800)
    r('food', 'Food', 'Expense', -900)
    r('chk', 'Balance', 'Balance', 9000 + 200 * k)
  }
  return out
}

describe('Health share axes, measured as drawn', () => {
  it('every width is worked from labels with decimals not allowed, as every share YAxis is drawn', () => {
    autoAxisLabels.mockClear()
    const L = buildLedger({ instances: rows(), templates: TEMPLATES, rentalGroups: [], today: TODAY })
    const h = renderToStaticMarkup(<Health L={L} />)
    const axes = [...h.matchAll(/data-axis="([^"]*)"/g)].map((m) => JSON.parse(m[1].replace(/&quot;/g, '"')))
    // kept, cushion, fixed bills and growth each measured once, with the same four charts drawn
    expect(autoAxisLabels.mock.calls.length).toBe(4)
    expect(autoAxisLabels.mock.calls.map((c) => c[3])).toEqual([false, false, false, false])
    expect(axes.filter((a) => a.allowDecimals === false).length).toBe(4)
  })
})
