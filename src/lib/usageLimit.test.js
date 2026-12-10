// lib/usageLimit: the database's usage limit in words, with when the free plan's daily limit starts
// again (midnight Pacific time) in the phone's own time. The suite runs in New York and in
// Auckland; the words for each are checked where the suite runs.
import { describe, it, expect } from 'vitest'
import { nextPacificMidnight, limitResetText, limitHit, limitNotSaved } from './usageLimit'

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const at = (iso) => Date.parse(iso)
const iso = (ms) => new Date(ms).toISOString()
const LA = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })

describe('the next midnight in Pacific time', () => {
  it('in winter (8 h behind UTC) and in summer (7 h behind)', () => {
    expect(iso(nextPacificMidnight(at('2026-12-10T06:30:00Z')))).toBe('2026-12-10T08:00:00.000Z')
    expect(iso(nextPacificMidnight(at('2026-07-01T12:00:00Z')))).toBe('2026-07-02T07:00:00.000Z')
  })
  it('a moment before midnight is that midnight; midnight itself is the next one', () => {
    expect(iso(nextPacificMidnight(at('2026-12-10T07:59:59Z')))).toBe('2026-12-10T08:00:00.000Z')
    expect(iso(nextPacificMidnight(at('2026-12-10T08:00:00Z')))).toBe('2026-12-11T08:00:00.000Z')
  })
  it('across the clock changes (spring forward on 14 Mar 2027, fall back on 7 Nov 2027)', () => {
    expect(iso(nextPacificMidnight(at('2027-03-14T07:30:00Z')))).toBe('2027-03-14T08:00:00.000Z')
    expect(iso(nextPacificMidnight(at('2027-03-14T10:30:00Z')))).toBe('2027-03-15T07:00:00.000Z')
    expect(iso(nextPacificMidnight(at('2027-11-07T07:30:00Z')))).toBe('2027-11-08T08:00:00.000Z')
    expect(iso(nextPacificMidnight(at('2027-11-07T09:00:00Z')))).toBe('2027-11-08T08:00:00.000Z')
  })
  it('is always within a day ahead, whatever the phone\'s zone', () => {
    for (let t = at('2026-01-01T00:00:00Z'); t < at('2028-01-01T00:00:00Z'); t += 7.7 * 3600 * 1000) {
      const m = nextPacificMidnight(t)
      expect(m).toBeGreaterThan(t)
      expect(m - t).toBeLessThanOrEqual(25 * 3600 * 1000)
      expect(LA.format(new Date(m))).toBe('00:00')
    }
  })
})

describe('the reset in the phone\'s own time', () => {
  const words = (clock) => `Most often that is the free plan's daily limit, which starts again at midnight Pacific time: ${clock}, your time.`
  const cases = {
    'America/New_York': [['2026-12-10T06:30:00Z', '3:00 AM today'], ['2026-12-10T08:30:00Z', '3:00 AM tomorrow'], ['2026-07-01T12:00:00Z', '3:00 AM tomorrow']],
    'Pacific/Auckland': [['2026-12-10T06:30:00Z', '9:00 PM today'], ['2026-12-10T08:30:00Z', '9:00 PM tomorrow'], ['2026-07-01T12:00:00Z', '7:00 PM today']],
  }
  it(`says the hour and the day where the suite runs (${zone})`, () => {
    for (const [when, clock] of cases[zone] || []) expect(limitResetText(at(when))).toBe(words(clock))
    if (!cases[zone]) expect(limitResetText(at('2026-12-10T06:30:00Z'))).toMatch(/: \d{1,2}:\d\d [AP]M (today|tomorrow), your time\.$/)
  })
  it('stays true if the limit reached was not the daily one: it never says which limit it was', () => {
    expect(limitResetText(at('2026-12-10T06:30:00Z'))).toMatch(/^Most often that is the free plan's daily limit/)
  })
})

describe('which errors are the usage limit', () => {
  it('only resource-exhausted', () => {
    expect(limitHit({ code: 'resource-exhausted' })).toBe(true)
    for (const e of [{ code: 'permission-denied' }, { code: 'unavailable' }, new Error('x'), null, undefined]) expect(limitHit(e)).toBe(false)
  })
  it('a queued change answered with it says the limit, that it is back as it was, and when to try again', () => {
    const text = limitNotSaved('the balances', at('2026-12-10T06:30:00Z'))
    expect(text).toMatch(/^Not saved: the balances\. The database's usage limit was reached, so it is back as it was\. Most often .+ Try again after that\.$/)
    expect(text).not.toMatch(/refused/)
  })
})
