// A page opened from the Missions tab (a link out of it to Bills & Income)
// carries a back link that names the tab it goes back to: "Back to Missions".
// Made-up household; nothing is written.
import { describe, it, expect, vi, beforeAll } from 'vitest'

vi.mock('react', async (orig) => {
  const shim = (await import('./testing/mountForm.js')).shimReact(await orig())
  // App lays out its scroll in the layout phase; under mount() that is an ordinary effect.
  return { ...shim, useLayoutEffect: shim.useEffect }
})
vi.mock('./firebase', () => ({ isConfigured: true }))
vi.mock('./lib/DataContext', () => ({
  useData: () => ({ user: { uid: 'made-up' }, ready: true, error: null, materializeMonth: () => {}, categorySignature: 'x' }),
}))
vi.mock('./lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 8, day: 4 }) }))
vi.mock('./components/useBackLayer', () => ({ useBackLayer: () => {} }))

const { mount, textOf } = await import('./testing/mountForm.js')
const { default: App } = await import('./App.jsx')
const { BackLink } = await import('./components/BackLink')
const { NavBar } = await import('./components/NavBar')

beforeAll(() => {
  globalThis.window = { scrollY: 0, scrollTo: () => {} }
})

describe('the back link of a page opened from the Missions tab', () => {
  it('says "Back to Missions", and takes you back there', () => {
    const app = mount(App, {})
    app.find((e) => e.type === NavBar).props.onChange('projections')
    // the Missions screen is the view; its link out opens Bills & Income
    const missions = app.find((e) => typeof e.props?.onNavigate === 'function')
    missions.props.onNavigate('templates')
    const back = app.find((e) => e.type === BackLink)
    expect(back.props.to).toBe('Missions')
    const link = BackLink(back.props)
    expect(textOf(link)).toContain('Back to Missions')
    expect(textOf(link)).not.toContain('Projections')
    back.props.onClick()
    expect(app.all((e) => e.type === BackLink)).toHaveLength(0)
    expect(app.find((e) => e.type === NavBar).props.tab).toBe('projections')
  })
  it('from More, says "Back to More"', () => {
    const app = mount(App, {})
    app.find((e) => e.type === NavBar).props.onChange('more')
    app.find((e) => typeof e.props?.onNavigate === 'function').props.onNavigate('templates')
    expect(app.find((e) => e.type === BackLink).props.to).toBe('More')
  })
})
