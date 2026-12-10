// lib/reconnect: the gaps between tries, when a restart is owed and due, the
// address tried, the try itself, and a restart that always ends with the network
// switched on.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { RECONNECT, probeGap, shouldKick, kickDueAt, serverOrigin, probeServer, restartSafely } from './reconnect'

// Tries made in `ms` of a wait with no way through: the first at FIRST_MS, each
// next one probeGap after the last (as DataContext schedules them).
const triesIn = (ms) => {
  let n = 0
  for (let t = RECONNECT.FIRST_MS; t < ms; t += probeGap(t)) n++
  return n
}

describe('probeGap', () => {
  it('3 s for the first minute, 4 s to three minutes, then 15 s, 30 s, and one a minute from ten minutes on', () => {
    expect([0, 59_999, 60_000, 179_999, 180_000, 299_999, 300_000, 599_999, 600_000, 3_600_000, 86_400_000].map(probeGap))
      .toEqual([3000, 3000, 4000, 4000, 15_000, 15_000, 30_000, 30_000, 60_000, 60_000, 60_000])
  })
  it('a phone left with no way through for an hour, the app open and on screen, makes 117 tries; 10 in its last ten minutes', () => {
    expect(triesIn(3_600_000)).toBe(117)
    expect(triesIn(3_600_000) - triesIn(3_000_000)).toBe(10)
    // the first three minutes, where an outage most often ends: 19 + 30
    expect(triesIn(60_000)).toBe(19)
    expect(triesIn(180_000) - triesIn(60_000)).toBe(30)
  })
})

describe('shouldKick and kickDueAt', () => {
  const base = { now: 100_000, since: 50_000, owedAt: 90_000, lastKick: 0, visible: true, busy: false }
  it('a restart owed, due, on screen and with no transaction under way: yes', () => {
    expect(shouldKick(base)).toBe(true)
  })
  it('nothing owed, out of sight, or a transaction under way: no', () => {
    expect(shouldKick({ ...base, owedAt: null })).toBe(false)
    expect(shouldKick({ ...base, owedAt: undefined })).toBe(false)
    expect(shouldKick({ ...base, visible: false })).toBe(false)
    expect(shouldKick({ ...base, busy: true })).toBe(false)
  })
  it('not before FIRST_MS into the wait, GRACE_MS after the way came back, or GAP_MS after the last restart', () => {
    expect(shouldKick({ ...base, since: base.now - RECONNECT.FIRST_MS + 1, owedAt: base.now - 10_000 })).toBe(false)
    expect(shouldKick({ ...base, since: base.now - RECONNECT.FIRST_MS, owedAt: base.now - 10_000 })).toBe(true)
    expect(shouldKick({ ...base, owedAt: base.now - RECONNECT.GRACE_MS + 1 })).toBe(false)
    expect(shouldKick({ ...base, owedAt: base.now - RECONNECT.GRACE_MS })).toBe(true)
    expect(shouldKick({ ...base, lastKick: base.now - RECONNECT.GAP_MS + 1 })).toBe(false)
    expect(shouldKick({ ...base, lastKick: base.now - RECONNECT.GAP_MS })).toBe(true)
  })
  it('kickDueAt is the soonest time shouldKick says yes', () => {
    for (const [since, owedAt, lastKick] of [[0, 1000, 0], [0, 10_000, 0], [0, 10_000, 11_000], [5000, 5000, 0]]) {
      const at = kickDueAt({ since, owedAt, lastKick })
      expect(shouldKick({ now: at, since, owedAt, lastKick, visible: true, busy: false })).toBe(true)
      expect(shouldKick({ now: at - 1, since, owedAt, lastKick, visible: true, busy: false })).toBe(false)
    }
  })
})

describe('serverOrigin', () => {
  it('reads the host the SDK sends to, https unless the settings say otherwise', () => {
    expect(serverOrigin({ toJSON: () => ({ settings: { host: 'firestore.googleapis.com', ssl: true } }) })).toBe('https://firestore.googleapis.com')
    expect(serverOrigin({ toJSON: () => ({ settings: { host: '127.0.0.1:8795', ssl: false } }) })).toBe('http://127.0.0.1:8795')
  })
  it('null when it cannot be read', () => {
    expect(serverOrigin(null)).toBe(null)
    expect(serverOrigin({})).toBe(null)
    expect(serverOrigin({ toJSON: () => ({ settings: {} }) })).toBe(null)
    expect(serverOrigin({ toJSON: () => { throw new Error('no') } })).toBe(null)
  })
})

describe('probeServer', () => {
  it('a GET of the root that carries no sign-in and reads no answer; any answer is true', async () => {
    const fetchFn = vi.fn(async () => ({ type: 'opaque' }))
    expect(await probeServer('https://h.example.test', { fetchFn })).toBe(true)
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe('https://h.example.test/')
    expect(init).toMatchObject({ mode: 'no-cors', cache: 'no-store', credentials: 'omit' })
    expect(init.method).toBeUndefined()
    expect(init.body).toBeUndefined()
  })
  it('a failure is false; nothing by the timeout is false and the request is aborted', async () => {
    expect(await probeServer('https://h.example.test', { fetchFn: async () => { throw new TypeError('Failed to fetch') } })).toBe(false)
    vi.useFakeTimers()
    try {
      let aborted = false
      const fetchFn = (_u, { signal }) => new Promise((_res, rej) => signal.addEventListener('abort', () => { aborted = true; rej(new Error('aborted')) }))
      const p = probeServer('https://h.example.test', { fetchFn })
      await vi.advanceTimersByTimeAsync(RECONNECT.PROBE_TIMEOUT_MS - 1)
      expect(aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(await p).toBe(false)
      expect(aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
  it('null with no address or no fetch', async () => {
    expect(await probeServer(null, { fetchFn: async () => ({}) })).toBe(null)
    expect(await probeServer('https://h.example.test', { fetchFn: null })).toBe(null)
  })
})

describe('restartSafely: the network always ends switched on', () => {
  const rig = ({ offFails = false, onFails = 0 } = {}) => {
    const calls = []
    let left = onFails
    return {
      calls,
      disable: async () => { calls.push('off'); if (offFails) throw new Error('off failed') },
      enable: async () => { calls.push('on'); if (left > 0) { left--; throw new Error('on failed') } },
      wait: async (ms) => { calls.push(`wait ${ms}`) },
      report: vi.fn(),
    }
  }
  it('off then on: true', async () => {
    const r = rig()
    expect(await restartSafely(r)).toBe(true)
    expect(r.calls).toEqual(['off', 'on'])
    expect(r.report).not.toHaveBeenCalled()
  })
  it('switching on fails: tried again at each gap, the last repeated, until it works', async () => {
    const r = rig({ onFails: 6 })
    expect(await restartSafely(r)).toBe(true)
    expect(r.calls).toEqual(['off', 'on', 'wait 1000', 'on', 'wait 5000', 'on', 'wait 30000', 'on', 'wait 30000', 'on', 'wait 30000', 'on', 'wait 30000', 'on'])
    expect(r.report).toHaveBeenCalledTimes(6)
    expect(r.report.mock.calls.every(([what]) => what === 'switching the network on')).toBe(true)
  })
  it('switching off fails: still switched on (which does nothing to a network already on), and false', async () => {
    const r = rig({ offFails: true })
    expect(await restartSafely(r)).toBe(false)
    expect(r.calls).toEqual(['off', 'on'])
    expect(r.report).toHaveBeenCalledWith('switching the network off', expect.any(Error))
  })
  it('both fail: switched on in the end all the same', async () => {
    const r = rig({ offFails: true, onFails: 2 })
    expect(await restartSafely(r)).toBe(false)
    expect(r.calls.filter((c) => c === 'on')).toHaveLength(3)
    expect(r.calls.at(-1)).toBe('on')
  })
  it('a switch that throws at once, not as a rejected promise, is handled the same', async () => {
    const calls = []
    let left = 1
    const out = await restartSafely({
      disable: () => { calls.push('off'); throw new Error('sync off') },
      enable: () => { calls.push('on'); if (left-- > 0) throw new Error('sync on'); return Promise.resolve() },
      wait: async () => {},
    })
    expect(out).toBe(false)
    expect(calls).toEqual(['off', 'on', 'on'])
  })
})

describe('restartSafely never waits for good on a switch (the SDK queue held up behind a commit)', () => {
  // The SDK runs the switches in one queue in the order asked: a held queue answers neither
  // until it goes on, then both, off first.
  const heldQueue = () => {
    const calls = []
    const queue = []
    const queued = (what) => () => new Promise((done) => queue.push(() => { calls.push(what); done() }))
    return { calls, release: () => queue.splice(0).forEach((f) => f()), disable: queued('off'), enable: queued('on'), wait: async () => {}, report: vi.fn() }
  }
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  it('is 25 s a switch', () => { expect(RECONNECT.STEP_MS).toBe(25_000) })
  it('off with no answer: switched on all the same at 25 s; on with no answer: the restart ends at 50 s, false, and both said', async () => {
    const q = heldQueue()
    let out = 'waiting'
    restartSafely(q).then((x) => { out = x })
    await vi.advanceTimersByTimeAsync(24_999)
    expect(out).toBe('waiting')
    await vi.advanceTimersByTimeAsync(25_001)
    expect(out).toBe(false)
    expect(q.report.mock.calls.map(([what, e]) => [what, e.code])).toEqual([['switching the network off', 'app/too-slow'], ['switching the network on', 'app/too-slow']])
    // The queue goes on: off, then on. The network ends switched on.
    q.release()
    await vi.advanceTimersByTimeAsync(0)
    expect(q.calls).toEqual(['off', 'on'])
  })
  it('off answering late but within 25 s: an ordinary restart, true', async () => {
    const q = heldQueue()
    let out = 'waiting'
    restartSafely(q).then((x) => { out = x })
    await vi.advanceTimersByTimeAsync(20_000)
    q.release()
    await vi.advanceTimersByTimeAsync(0)
    q.release()
    await vi.advanceTimersByTimeAsync(0)
    expect(out).toBe(true)
    expect(q.calls).toEqual(['off', 'on'])
    expect(q.report).not.toHaveBeenCalled()
  })
})
