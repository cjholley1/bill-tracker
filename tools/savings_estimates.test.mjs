import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readCollection, report } from './savings_estimates.mjs'
import { estimateDrift } from '../src/lib/savingsEstimates.js'

const script = fileURLToPath(new URL('./savings_estimates.mjs', import.meta.url))
let dir
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sav-est-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

// Made-up names and figures; money into savings is stored negative.
const templates = [
  { id: 'sav', data: { key: 'sav', name: 'RAINY DAY SAVINGS', type: 'Balance', accountKind: 'savings', active: true } },
  { id: 'line', data: { key: 'line', name: 'OLD LINE', type: 'Transfer', active: true, amount: 0 } },
]
const instances = [
  { id: 'sav_2026-10', data: { templateKey: 'sav', year: 2026, month: 10, amount: 20000 } },
  { id: 'line_2026-10', data: { templateKey: 'line', year: 2026, month: 10, amount: 1234, paid: true } },
  { id: 'sav_2026-11', data: { templateKey: 'sav', year: 2026, month: 11, amount: 21234, estimated: true } },
]
const write = (t, i) => {
  writeFileSync(join(dir, 'templates.json'), JSON.stringify(t))
  writeFileSync(join(dir, 'instances.json'), JSON.stringify(i))
}

describe('savings_estimates', () => {
  it('reads { id, data } documents and flat ones alike', () => {
    write(templates, instances)
    const a = readCollection(dir, 'instances')
    write(templates.map((d) => ({ id: d.id, ...d.data })), instances.map((d) => ({ id: d.id, ...d.data })))
    expect(readCollection(dir, 'instances')).toEqual(a)
    expect(a[2]).toMatchObject({ id: 'sav_2026-11', templateKey: 'sav', estimated: true })
  })

  it('prints counts and month labels, never an amount or a name', () => {
    write(templates, instances)
    const text = report(estimateDrift(readCollection(dir, 'templates'), readCollection(dir, 'instances')))
    expect(text).toContain('because of the rule change: 1: NOV 26')
    for (const secret of ['1234', '1,234', '20000', '21234', '$', 'RAINY', 'OLD LINE']) expect(text).not.toContain(secret)
  })

  it('runs from the command line, and says how when the folder is missing', () => {
    write(templates, instances)
    const ok = spawnSync('bun', [script, dir], { encoding: 'utf8' })
    expect(ok.status).toBe(0)
    expect(ok.stdout).toContain('savings account 1: 1 estimated balance stored')
    const bad = spawnSync('bun', [script], { encoding: 'utf8' })
    expect(bad.status).toBe(2)
    expect(bad.stderr).toContain('Usage')
    const broken = spawnSync('bun', [script, join(dir, 'nowhere')], { encoding: 'utf8' })
    expect(broken.status).toBe(1)
  })
})
