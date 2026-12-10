// lib/txLimit: the app's time limit on a Past months transaction, and what a try of one it stopped
// waiting for may still do. Fake timers stand in for the clock.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { runWithin, TX_LIMIT_MS, TOO_SLOW, STOPPED } from './txLimit'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

// A promise and the functions that settle it.
const gate = () => { let open, fail; const p = new Promise((res, rej) => { open = res; fail = rej }); return { p, open, fail } }
// A stand-in transaction that records what was staged.
const txOf = () => { const staged = []; return { staged, tx: { get: async (r) => `read ${r}`, set: (...a) => { staged.push(['set', ...a]) }, update: (...a) => { staged.push(['update', ...a]) }, delete: (...a) => { staged.push(['delete', ...a]) } } } }

describe('the time limit', () => {
  it('is 30 s', () => { expect(TX_LIMIT_MS).toBe(30_000) })
  it('an answer in time is handed on as it is, and nothing is called late', async () => {
    const late = vi.fn()
    const p = runWithin(1000, async () => 'done', late)
    await expect(p).resolves.toBe('done')
    await vi.advanceTimersByTimeAsync(5000)
    expect(late).not.toHaveBeenCalled()
  })
  it('an error in time is handed on as it is', async () => {
    const e = Object.assign(new Error('x'), { code: 'unavailable' })
    await expect(runWithin(1000, async () => { throw e })).rejects.toBe(e)
  })
  it('no answer: fails with TOO_SLOW at the limit, not a moment before', async () => {
    const g = gate()
    let out = null
    runWithin(1000, () => g.p).catch((e) => { out = e })
    await vi.advanceTimersByTimeAsync(999)
    expect(out).toBe(null)
    await vi.advanceTimersByTimeAsync(1)
    expect(out.code).toBe(TOO_SLOW)
  })
  it('the run ending after the limit is heard by late, value or error, once', async () => {
    for (const ending of ['value', 'error']) {
      const g = gate()
      const late = vi.fn()
      runWithin(1000, () => g.p, late).catch(() => {})
      await vi.advanceTimersByTimeAsync(1000)
      expect(late).not.toHaveBeenCalled()
      const err = new Error('late')
      if (ending === 'value') g.open('landed'); else g.fail(err)
      await vi.advanceTimersByTimeAsync(0)
      expect(late.mock.calls).toEqual([ending === 'value' ? ['landed', null] : [null, err]])
    }
  })
})

describe('a try of a call the app stopped waiting for', () => {
  it('may still read, but its set, update and delete throw STOPPED and stage nothing', async () => {
    const reads = gate()
    const { tx, staged } = txOf()
    let thrown = null
    runWithin(1000, async ({ guard }) => {
      const t = guard(tx)
      await reads.p
      expect(await t.get('a')).toBe('read a')
      for (const op of ['set', 'update', 'delete']) {
        try { t[op]('a', { x: 1 }) } catch (e) { thrown = e }
        expect(thrown?.code).toBe(STOPPED)
        thrown = null
      }
      return 'end'
    }).catch(() => {})
    await vi.advanceTimersByTimeAsync(1000)
    reads.open()
    await vi.advanceTimersByTimeAsync(0)
    expect(staged).toEqual([])
  })
  it('while the app still waits, they stage as asked', async () => {
    const { tx, staged } = txOf()
    await runWithin(1000, async ({ guard }) => { const t = guard(tx); t.set('a', 1); t.update('b', 2); t.delete('c'); return null })
    expect(staged).toEqual([['set', 'a', 1], ['update', 'b', 2], ['delete', 'c']])
  })
  it('stop() throws only once the app has stopped waiting (a transaction still waiting to start never starts)', async () => {
    const restart = gate()
    let started = false
    runWithin(1000, async ({ stop }) => { stop(); await restart.p; stop(); started = true }).catch(() => {})
    await vi.advanceTimersByTimeAsync(1000)
    restart.open()
    await vi.advanceTimersByTimeAsync(0)
    expect(started).toBe(false)
  })
})

describe('a read turned down for the usage limit before the time limit ends the wait', () => {
  // The SDK runs the function again after such a read (it retries resource-exhausted); here the
  // first try's read is turned down and the second try's read never answers.
  const limitThenHang = (code) => async ({ guard }) => {
    const hang = gate()
    const tries = [
      { get: async () => { throw Object.assign(new Error('Quota exceeded.'), { code }) } },
      { get: () => hang.p },
    ]
    for (const tx of tries) {
      try { return await guard(tx).get('a') } catch (e) { if (e.code !== code) throw e }
    }
    return null
  }
  it('the TOO_SLOW failure says so (limit: true)', async () => {
    let out = null
    runWithin(1000, limitThenHang('resource-exhausted')).catch((e) => { out = e })
    await vi.advanceTimersByTimeAsync(1000)
    expect(out.code).toBe(TOO_SLOW)
    expect(out.limit).toBe(true)
  })
  it('a read turned down for another reason does not', async () => {
    let out = null
    runWithin(1000, limitThenHang('unavailable')).catch((e) => { out = e })
    await vi.advanceTimersByTimeAsync(1000)
    expect(out.code).toBe(TOO_SLOW)
    expect(out.limit).toBeUndefined()
  })
  it('the read error itself is handed to the function as it is', async () => {
    const e = Object.assign(new Error('Quota exceeded.'), { code: 'resource-exhausted' })
    await expect(runWithin(1000, async ({ guard }) => guard({ get: async () => { throw e } }).get('a'))).rejects.toBe(e)
  })
})
