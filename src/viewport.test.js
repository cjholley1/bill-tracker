// T4, option "page shrinks above the keyboard": the page asks Chrome on Android
// to shrink the page above the phone keyboard (interactive-widget=resizes-content)
// instead of laying the keyboard over its bottom, so a sheet's Save is never
// under the keyboard. Checked on the stand-in only; see the T4 report.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

describe('the page viewport', () => {
  it('shrinks the page above the keyboard, and keeps the rest as it was', () => {
    const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8')
    const meta = html.match(/<meta name="viewport" content="([^"]+)"/)[1].split(',').map((x) => x.trim())
    expect(meta).toEqual(['width=device-width', 'initial-scale=1.0', 'viewport-fit=cover', 'interactive-widget=resizes-content'])
  })
})
