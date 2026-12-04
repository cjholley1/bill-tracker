import { describe, it, expect } from 'vitest'
import { saveTap, exportView, LABELS } from './exportFlow.js'

const built = { text: '{"a":1}', fileName: 'bill-tracker-export-2026-12-04.json' }
const info = { summary: '2 bills and 2 rows.', warnings: ['one warning', 'two warning'] }

describe('tap 2 hands the file over inside the tap', () => {
  it('calls the hand-off before it returns and before anything is awaited, with the finished text', () => {
    const calls = []
    saveTap({ built, deliver: (a) => { calls.push(a); return Promise.resolve({ outcome: 'download-started' }) } })
    expect(calls).toEqual([{ text: '{"a":1}', fileName: 'bill-tracker-export-2026-12-04.json' }])   // no await has happened yet
  })
  it('shows "saving" only after the hand-off has started', () => {
    const order = []
    saveTap({ built, deliver: () => { order.push('deliver'); return Promise.resolve({ outcome: 'shared' }) }, onSaving: () => order.push('saving') })
    expect(order).toEqual(['deliver', 'saving'])
  })
  it('passes the phone\'s own report on, worded as the report and never as "Done"', async () => {
    let got
    const d = await saveTap({ built, deliver: () => Promise.resolve({ outcome: 'download-started' }), onDone: (x) => { got = x } })
    expect(got).toBe(d)
    expect(d.text).toBe('The phone was asked to download bill-tracker-export-2026-12-04.json. It does not tell the app whether the download finished, so look in your Downloads folder.')
    expect(d.text).not.toMatch(/^Done|\bsaved\b/)
  })
  it('still reports when the hand-off throws a refusal result', async () => {
    const d = await saveTap({ built, deliver: () => Promise.resolve({ outcome: 'refused', reason: 'blocked' }) })
    expect(d.tone).toBe('bad')
    expect(d.text).toMatch(/Nothing was saved/)
  })
})

describe('what is on screen, top to bottom', () => {
  const ready = { phase: 'ready', built, info }
  const done = { phase: 'done', built, info, delivery: { tone: 'info', text: 'REPORT' } }

  it('before anything: just the start button', () => {
    expect(exportView({ phase: 'idle' })).toEqual({ lines: [], button: { label: 'Export everything', action: 'prepare' } })
  })
  it('after tap 1: the file and its warnings first, the save button last, nothing handed over', () => {
    const v = exportView(ready)
    expect(v.lines.map((l) => l.kind)).toEqual(['file', 'warning', 'warning'])
    expect(v.button).toEqual({ label: LABELS.save, action: 'save' })
  })
  it('the in-step note sits under the file line, before any warning', () => {
    const v = exportView({ ...ready, info: { ...info, note: 'NOTE' } })
    expect(v.lines.map((l) => l.kind)).toEqual(['file', 'note', 'warning', 'warning'])
  })
  it('after tap 2: the phone\'s report is the FIRST line, then the file, then warnings', () => {
    const v = exportView(done)
    expect(v.lines.map((l) => l.kind)).toEqual(['status', 'file', 'warning', 'warning'])
    expect(v.lines[0].text).toBe('REPORT')
  })
  it('the button that repeats the export does not claim the first one worked', () => {
    const b = exportView(done).button
    expect(b).toEqual({ label: 'Make the file again', action: 'prepare' })
    expect(b.label).not.toMatch(/again\b.*export|export again|saved|done/i)
  })
  it('while handing over there is no button to press twice', () => {
    const v = exportView({ ...ready, phase: 'saving' })
    expect(v.button).toBeNull()
    expect(v.lines[0]).toMatchObject({ kind: 'progress' })
  })
  it('a failure says nothing was exported and offers the start again', () => {
    const v = exportView({ phase: 'failed', message: 'Why.' })
    expect(v.lines[0].text).toBe('The file could not be made, so nothing was exported. Why.')
    expect(v.button.action).toBe('prepare')
  })
})
