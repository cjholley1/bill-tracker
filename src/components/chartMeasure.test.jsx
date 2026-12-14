// Item 1: Recharts leaves its hidden text-measuring span on the page body. The
// two screens with charts take it away when they go. Made-up household.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { renderToString } from 'react-dom/server'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current, DEFAULT_ENVELOPES: [] }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 6 }) }))
const spy = vi.hoisted(() => ({ calls: 0 }))
vi.mock('./chartMeasure', async (orig) => {
  const actual = await orig()
  return { ...actual, useDropChartMeasure: () => { spy.calls++; return actual.useDropChartMeasure() } }
})

const { mount } = await import('../testing/mountForm.js')
const { MEASURE_SPAN_ID, dropChartMeasure, useDropChartMeasure } = await import('./chartMeasure.js')

// A page body that holds one element per id, enough for getElementById and remove.
const page = () => {
  const els = new Map()
  const doc = {
    getElementById: (id) => els.get(id) ?? null,
    add: (id) => { const el = { id, remove: vi.fn(() => els.delete(id)) }; els.set(id, el); return el },
  }
  return doc
}

beforeAll(() => {
  const store = new Map()
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
})

describe('the charts\' measuring span', () => {
  it('is Recharts\' own id', () => {
    expect(MEASURE_SPAN_ID).toBe('recharts_measurement_span')
  })
  it('dropChartMeasure takes it off the page, and does nothing when it is not there', () => {
    const doc = page()
    expect(() => dropChartMeasure(doc)).not.toThrow()
    const span = doc.add(MEASURE_SPAN_ID)
    dropChartMeasure(doc)
    expect(span.remove).toHaveBeenCalledTimes(1)
    expect(doc.getElementById(MEASURE_SPAN_ID)).toBeNull()
  })
  it('a screen using the hook leaves it while shown and takes it away when it goes', () => {
    const doc = page()
    globalThis.document = doc
    const span = doc.add(MEASURE_SPAN_ID)
    const Screen = () => { useDropChartMeasure(); return null }
    const s = mount(Screen, {})
    expect(span.remove).not.toHaveBeenCalled()
    s.unmount()
    expect(span.remove).toHaveBeenCalledTimes(1)
    delete globalThis.document
  })
  it('Trends and Projections both use it', async () => {
    ctx.current = { templates: [], instances: [], missions: [], properties: [], plan: null, prefs: {}, savePrefs: () => {}, addTemplate: () => {} }
    const { Trends } = await import('../views/Trends.jsx')
    const { Projections } = await import('../views/Projections.jsx')
    spy.calls = 0
    renderToString(<Trends />)
    expect(spy.calls).toBe(1)
    renderToString(<Projections onNavigate={() => {}} />)
    expect(spy.calls).toBe(2)
  })
})
