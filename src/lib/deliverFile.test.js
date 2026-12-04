import { describe, it, expect } from 'vitest'
import { deliverFile, isIos } from './deliverFile.js'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Phone) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36'
const DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

class FakeFile { constructor(parts, name, o) { this.parts = parts; this.name = name; this.type = o.type } }
const err = (name, message = '') => Object.assign(new Error(message), { name })

// A recording environment. `can(file)` decides canShare; `shareResult` is what share() does.
function env({ ua, can = () => true, share = () => Promise.resolve(), noShare = false, noCanShare = false, clickThrows = false } = {}) {
  const log = { shared: [], clicked: [], canShareTypes: [], revoked: [], timers: [], made: [] }
  const navigator = { userAgent: ua, platform: '', maxTouchPoints: 0 }
  if (!noShare) navigator.share = (data) => { log.shared.push(data); return share(data) }
  if (!noShare && !noCanShare) navigator.canShare = (data) => { log.canShareTypes.push(data.files[0].type); return can(data.files[0]) }
  const a = { style: {}, remove() {}, click() { if (clickThrows) throw err('SecurityError', 'blocked'); log.clicked.push({ href: this.href, download: this.download }) } }
  const document = { createElement: () => a, body: { appendChild() {} } }
  const URL = { createObjectURL: () => { log.made.push('blob:fake'); return 'blob:fake' }, revokeObjectURL: (u) => log.revoked.push(u) }
  return { log, e: { navigator, document, URL, File: FakeFile, Blob: class {}, setTimeout: (fn, ms) => { log.timers.push({ fn, ms }); return 0 } } }
}
const run = (x) => deliverFile({ text: '{}', fileName: 'bill-tracker-export-2026-12-04.json', env: x.e })

describe('platform detection', () => {
  it('knows an iPhone, an iPad that says it is a Mac, Android and a desktop', () => {
    expect(isIos({ userAgent: IPHONE })).toBe(true)
    expect(isIos({ userAgent: DESKTOP, platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true)
    expect(isIos({ userAgent: DESKTOP, platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false)
    expect(isIos({ userAgent: ANDROID })).toBe(false)
    expect(isIos({ userAgent: DESKTOP })).toBe(false)
  })
})

describe('iPhone (installed): the share sheet is the only path', () => {
  it('opens the share sheet from the tap itself, before any await, with one file and nothing else', () => {
    const x = env({ ua: IPHONE })
    const p = run(x)
    expect(x.log.shared).toHaveLength(1)           // already called when deliverFile returned
    expect(Object.keys(x.log.shared[0])).toEqual(['files'])
    expect(x.log.shared[0].files[0].name).toBe('bill-tracker-export-2026-12-04.json')
    return p
  })
  it('reports shared when the share completes, and tries no download', async () => {
    const x = env({ ua: IPHONE })
    expect(await run(x)).toEqual({ outcome: 'shared' })
    expect(x.log.clicked).toEqual([])
  })
  it('reports cancelled when the owner closes the sheet', async () => {
    const x = env({ ua: IPHONE, share: () => Promise.reject(err('AbortError', 'Abort due to cancellation of share.')) })
    expect(await run(x)).toEqual({ outcome: 'cancelled' })
    expect(x.log.clicked).toEqual([])
  })
  it('reports refused, with the reason, when the phone rejects the share; no download link (it can strand an installed app)', async () => {
    const x = env({ ua: IPHONE, share: () => Promise.reject(err('NotAllowedError', 'no fresh tap')) })
    const r = await run(x)
    expect(r.outcome).toBe('refused')
    expect(r.reason).toMatch(/NotAllowedError: no fresh tap/)
    expect(x.log.clicked).toEqual([])
  })
  it('reports refused when the phone cannot share files at all', async () => {
    for (const o of [{ noShare: true }, { noCanShare: true }, { can: () => false }]) {
      const x = env({ ua: IPHONE, ...o })
      const r = await run(x)
      expect(r.outcome).toBe('refused')
      expect(r.reason).toMatch(/iOS 15/)
      expect(x.log.clicked).toEqual([])
    }
  })
  it('tries a plain-text file of the same name when the phone will not share JSON', async () => {
    const x = env({ ua: IPHONE, can: (f) => f.type === 'text/plain' })
    expect(await run(x)).toEqual({ outcome: 'shared' })
    expect(x.log.canShareTypes).toEqual(['application/json', 'text/plain'])
    expect(x.log.shared[0].files[0]).toMatchObject({ type: 'text/plain', name: 'bill-tracker-export-2026-12-04.json' })
  })
  it('a share() that throws at once is a refusal, not a crash', async () => {
    const x = env({ ua: IPHONE, share: () => { throw err('TypeError', 'bad data') } })
    expect((await run(x)).outcome).toBe('refused')
  })
})

describe('Android (installed): a download, never the share sheet (Chrome would refuse a .json share)', () => {
  it('downloads without calling share, even when the browser offers file sharing', async () => {
    const x = env({ ua: ANDROID })
    expect(await run(x)).toEqual({ outcome: 'download-started' })
    expect(x.log.shared).toEqual([])
    expect(x.log.canShareTypes).toEqual([])
    expect(x.log.clicked).toEqual([{ href: 'blob:fake', download: 'bill-tracker-export-2026-12-04.json' }])
  })
  it('a download the page itself cannot start is a refusal with the reason', async () => {
    const x = env({ ua: ANDROID, noShare: true, clickThrows: true })
    expect(await run(x)).toEqual({ outcome: 'refused', reason: 'SecurityError: blocked' })
  })
})

describe('desktop: a download link, and no share', () => {
  it('downloads without calling share', async () => {
    const x = env({ ua: DESKTOP })
    expect(await run(x)).toEqual({ outcome: 'download-started' })
    expect(x.log.shared).toEqual([])
    expect(x.log.clicked).toHaveLength(1)
  })
})

describe('the object URL a download is made from is given back', () => {
  it('after a minute, once the phone has had time to read it', async () => {
    const x = env({ ua: DESKTOP })
    await run(x)
    expect(x.log.made).toEqual(['blob:fake'])
    expect(x.log.revoked).toEqual([])              // not yet: the download may still be reading it
    expect(x.log.timers).toHaveLength(1)
    expect(x.log.timers[0].ms).toBe(60_000)
    x.log.timers[0].fn()
    expect(x.log.revoked).toEqual(['blob:fake'])
  })
  it('at once when the download could not be started', async () => {
    const x = env({ ua: ANDROID, clickThrows: true })
    expect((await run(x)).outcome).toBe('refused')
    expect(x.log.revoked).toEqual(['blob:fake'])
  })
  it('the iPhone share path makes no object URL at all', async () => {
    const x = env({ ua: IPHONE })
    await run(x)
    expect(x.log.made).toEqual([])
  })
})

describe('the download starts inside the tap', () => {
  for (const [name, ua] of [['Android', ANDROID], ['desktop', DESKTOP]]) {
    it(`${name}: the link is clicked before deliverFile returns (no await first)`, () => {
      const x = env({ ua })
      const p = run(x)
      expect(x.log.clicked).toHaveLength(1)
      return p
    })
  }
})
