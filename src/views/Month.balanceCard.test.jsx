// Month's balance card (Grouped view) points to Balances on the 1st for ticking,
// and the sheet's own note says how Save works. With nothing carried forward
// there is nothing to point to. Made-up household.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToString } from 'react-dom/server'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))

const { Month } = await import('./Month.jsx')

const VIEW = 'bt.monthView'   // Month.jsx's VIEW_KEY
const store = new Map()
beforeEach(() => {
  store.clear()
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  globalThis.document = { body: { style: {} }, activeElement: null }
})

const chk = { key: 'cedar', name: 'CEDAR BANK CHECKING BALANCE', type: 'Balance', category: 'Balance', accountKind: 'checking', active: true, frequency: 'monthly', amount: 0 }
const row = (estimated) => ({ id: 'cedar_2026-12', templateKey: 'cedar', year: 2026, month: 12, name: chk.name, category: 'Balance', type: 'Balance',
  amount: 4638, paid: false, dueDay: null, autopay: false, estimated, userOverride: false })
const draw = (view, estimated) => {
  store.set(VIEW, view)
  const templates = [chk]
  ctx.current = {
    templates, instances: [row(estimated)],
    setPaid: () => {}, updateInstance: () => {}, deleteInstance: () => {}, addAdhoc: () => {}, addOneOff: () => {},
    saveBalances: () => {}, needsReview: [], missions: [], undoAction: null, retireUndo: () => {},
    templateFor: (k) => templates.find((t) => t.key === k), effectiveAmount: (t) => t.amount, contributionKeys: new Set(),
  }
  return renderToString(<Month ym={{ y: 2026, m: 12 }} setYm={() => {}} onEditTemplate={() => {}} onNeedsReview={() => {}} />).replace(/<!-- -->/g, '')
}

describe("Month's balance card", () => {
  it('with a carried-forward balance, says to tick the matching ones in the balances sheet and offers to open it', () => {
    const html = draw('grouped', true)
    expect(html).toContain('Type the real figure here, or tick the ones that match the bank in the balances sheet.')
    expect(html).toContain('Open Balances on the 1st ›')
    expect(html).not.toContain('Check each against the bank, then Save.')
  })
  it('with every balance recorded, says nothing about ticking', () => {
    const html = draw('grouped', false)
    expect(html).not.toContain('tick the ones')
    expect(html).not.toContain('Open Balances on the 1st')
  })
})

describe("Month's balance card, more", () => {
  const pine = { ...chk, key: 'pine', name: 'PINE CREDIT UNION CHECKING BALANCE' }
  it('one balance carried forward among recorded ones is enough for the note and the way to the sheet', () => {
    store.set(VIEW, 'grouped')
    const templates = [chk, pine]
    ctx.current = { templates, instances: [row(true), { ...row(false), id: 'pine_2026-12', templateKey: 'pine', name: pine.name }],
      setPaid: () => {}, updateInstance: () => {}, deleteInstance: () => {}, addAdhoc: () => {}, addOneOff: () => {},
      saveBalances: () => {}, needsReview: [], missions: [], undoAction: null, retireUndo: () => {},
      templateFor: (k) => templates.find((t) => t.key === k), effectiveAmount: (t) => t.amount, contributionKeys: new Set() }
    const html = renderToString(<Month ym={{ y: 2026, m: 12 }} setYm={() => {}} onEditTemplate={() => {}} onNeedsReview={() => {}} />)
    expect(html).toContain('tick the ones that match the bank in the balances sheet')
    expect(html).toContain('Open Balances on the 1st')
    expect(html).not.toMatch(/>=(?! ?\$)/)
  })
  it('"Open Balances on the 1st" opens the sheet, whose note says to tick or type, then Save', async () => {
    const { mount } = await import('../testing/mountForm.js')
    const { BalancesSheet } = await import('../components/Balances.jsx')
    draw('grouped', true)
    const s = mount(Month, { ym: { y: 2026, m: 12 }, setYm: () => {}, onEditTemplate: () => {}, onNeedsReview: () => {} })
    const sheet = () => s.find((e) => e.type === BalancesSheet)
    expect(sheet().props.open).toBe(false)
    s.find((e) => typeof e.props?.onBalances === 'function').props.onBalances()
    expect(sheet().props.open).toBe(true)
    expect(sheet().props.note.props.fix).toBe('Check each against the bank: tick the ones that match, type the ones that differ, then Save.')
  })
})
