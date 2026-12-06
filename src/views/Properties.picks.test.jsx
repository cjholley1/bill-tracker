// B1, B2 and B3 on the Properties screen: what the card shows from the sheet's
// own figures, the + Add sheet, and a sold property. Pressed through the
// screen's own handlers (testing/mountForm.js) and drawn with renderToString.
// Made-up household.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToString } from 'react-dom/server'

const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
const TODAY = new Date(2026, 11, 6, 12)

const { Properties, SoldCard } = await import('./Properties.jsx')

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(TODAY)
  globalThis.document = { body: { style: {} }, activeElement: null }
})

const ELM = { id: 'elm-street', name: 'Elm Street', isRental: true, rentAmount: 1800, maintenanceReserve: 150, purchasePrice: 240000, estValue: 285000, mortgageBalance: 198000 }
const HARBOR = { id: 'harbor-flat', name: 'Harbor Flat', isRental: true, rentAmount: 1450, estValue: 205000, mortgageBalance: 152000 }
const HOME = { id: 'home', name: 'Home', isRental: false, purchasePrice: 360000, estValue: 410000, mortgageBalance: 305000 }
const rent = (cat, y, m, amount) => ({ id: `${cat}_${y}-${m}`, templateKey: `${cat}-rent`, year: y, month: m, category: cat, type: 'Income', paid: true, amount, name: `${cat} Rent` })
const rows = []
for (let m = 1; m <= 12; m++) {
  const [y, mm] = m === 12 ? [2025, 12] : [2026, m]
  rows.push(rent('Elm Street', y, mm, 1800), rent('Harbor Flat', y, mm, 1450))
}
rows.push(rent('Elm Street', 2026, 12, 1800), rent('Harbor Flat', 2026, 12, 1450))
const bills = [
  { key: 'harbor-flat-rent', name: 'Harbor Flat Rent', category: 'Harbor Flat', active: true },
  { key: 'harbor-flat-hoa', name: 'Harbor Flat HOA', category: 'Harbor Flat', active: true },
  { key: 'harbor-old', name: 'Harbor Flat Old', category: 'Harbor Flat', active: false },
]
const data = (properties, extra = {}) => ({ properties, instances: rows, templates: bills, setDormant: vi.fn(), saveProperty: vi.fn(),
  markPropertySold: vi.fn(), addProperty: vi.fn(() => null), ...extra })
const draw = (properties) => { ctx.current = data(properties); return renderToString(<Properties />).replace(/<!-- -->/g, '') }

describe('B1: the card shows what the figures come to', () => {
  it('planned and came-in lines, and the since-bought tile', () => {
    const html = draw([ELM])
    expect(html).toContain('Planned: $1,800 rent − $150 reserve = $1,650 a month before the mortgage.')
    expect(html).toContain('Came in: $1,800 a month (last 12).')
    expect(html).toContain('+$45,000')
    expect(html).toContain('Since bought (+19%)')
  })
  it('a line only when its figures are there: no price, no tile; no rent, no planned line', () => {
    const html = draw([{ ...HARBOR, rentAmount: null }, HOME])
    expect(html).not.toContain('Planned:')
    expect(html).not.toContain('Came in:')
    expect(html.match(/Since bought/g)).toHaveLength(1)      // Home's only
    expect(html).toContain('+$50,000')
  })
  it('a property that is not a rental shows its planned line but no came-in line', () => {
    const html = draw([{ ...HOME, rentAmount: 900 }])
    expect(html).toContain('Planned: $900 rent a month before the mortgage.')
    expect(html).toContain('<p>Planned: $900 rent a month before the mortgage.</p>')   // its own line, the words exactly
    expect(html).not.toContain('Came in:')
  })
  it('a rent of 0: no planned line, the came-in line stays', () => {
    const html = draw([{ ...ELM, rentAmount: 0 }])
    expect(html).not.toContain('Planned:')
    expect(html).toContain('Came in: $1,800 a month (last 12).')
  })
  it('a negative fee stored before is never shown as an addition', () => {
    const html = draw([{ ...ELM, managementFee: -50 }])
    expect(html).toContain('Planned: $1,800 rent − $150 reserve = $1,650 a month before the mortgage.')
    expect(html).not.toContain('+ $50')
  })
  it('long unbroken names stay inside the card: the title breaks anywhere, the rent-not-in chip is cut to one line', () => {
    const long = 'L'.repeat(200)
    // its rent is in this month's rows but not ticked received, so its chip shows
    ctx.current = data([{ ...ELM, name: long }], { instances: [{ ...rent(long, 2026, 12, 1800), paid: false }] })
    const html = renderToString(<Properties />).replace(/<!-- -->/g, '')
    const title = html.match(/<div class="([^"]*)">L{200}/)
    expect(title[1]).toContain('[overflow-wrap:anywhere]')
    const chip = html.match(/<span class="([^"]*)"><span class="([^"]*)">⏳ L{200}/)
    expect(chip[1]).toContain('max-w-full')
    expect(chip[2]).toBe('min-w-0 truncate')
    expect(html).toMatch(/<span class="min-w-0 truncate">⏳ L{200}<\/span><\/span>/)   // the chip holds the name and nothing after it
  })
  it('every Edit button is at least 44 px tall', () => {
    const html = draw([ELM, { ...HARBOR, soldAt: { year: 2026, month: 12 } }])
    const edits = html.match(/<button[^>]*>✏️ Edit<\/button>/g)
    expect(edits).toHaveLength(2)
    for (const b of edits) expect(b).toContain('min-h-11')
  })
})

describe('B3: a sold property', () => {
  const soldHarbor = { ...HARBOR, soldAt: { year: 2026, month: 12 } }
  it('from its month it leaves the list and the portfolio figures and sits under Sold', () => {
    const before = draw([ELM, HARBOR])
    const after = draw([ELM, soldHarbor])
    expect(before).toContain('$3,250')            // rents a month, both
    expect(after).toContain('$1,800')             // Elm Street's alone
    expect(after).toContain('✓ All 1 rents in this month')
    expect(before).toContain('✓ All 2 rents in this month')
    expect(after).toContain('>Sold<')
    expect(after).toContain('Sold December 2026')
    expect(after).toContain('The 12 months before the sale')
    expect(after).toContain('$17,400')            // 12 × $1,450 rent in before December 2026
  })
  it('a sale dated in a later month leaves it where it is', () => {
    const html = draw([ELM, { ...HARBOR, soldAt: { year: 2027, month: 1 } }])
    expect(html).not.toContain('>Sold<')
    expect(html).toContain('✓ All 2 rents in this month')
  })
  it('names the bills still live under it and offers to make each dormant', () => {
    ctx.current = data([soldHarbor])
    const html = renderToString(<SoldCard p={{ ...soldHarbor, stats: {} }} onEdit={() => {}} />).replace(/<!-- -->/g, '')
    expect(html).toContain('2 bills are still live under it')
    expect(html).toContain('Harbor Flat Rent')
    expect(html).toContain('Harbor Flat HOA')
    expect(html).not.toContain('Harbor Flat Old')
    expect(html.match(/Make dormant/g)).toHaveLength(2)
  })
  it('with none live, it says so', () => {
    ctx.current = data([soldHarbor], { templates: [] })
    expect(renderToString(<Properties />).replace(/<!-- -->/g, '')).toContain('No live bills are filed under it.')
  })
})

describe('the Undo bar does not hide the last card', () => {
  it('while an Undo is offered the page has room to scroll past it, and none otherwise', () => {
    expect(draw([ELM])).not.toContain('data-undo-room')
    ctx.current = data([ELM], { undoAction: { label: 'Marked sold: Elm Street' } })
    expect(renderToString(<Properties />)).toMatch(/<div data-undo-room="true" aria-hidden="true" class="h-20"><\/div>/)
  })
})

// S6: a sheet's title names what was typed ("Edit <property>"); a long
// unbroken name breaks inside the sheet rather than sliding it sideways.
describe('a sheet title with a long typed name', () => {
  it('breaks anywhere', async () => {
    const { Sheet } = await import('../components/ui.jsx')
    const html = renderToString(<Sheet open title={`Edit ${'P'.repeat(200)}`} onClose={() => {}}>x</Sheet>)
    expect(html.match(/<h2 class="([^"]*)">Edit P{200}/)[1]).toContain('[overflow-wrap:anywhere]')
  })
})
