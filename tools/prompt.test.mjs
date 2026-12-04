import { describe, it, expect } from 'vitest'
import { EventEmitter } from 'node:events'
import { askHidden, Cancelled } from './prompt.mjs'

// A fake terminal: records raw-mode changes, lets the test type and send signals.
function fakeTerm() {
  const stdin = new EventEmitter()
  stdin.isTTY = true
  stdin.raw = []
  stdin.setRawMode = (v) => { stdin.raw.push(v) }
  stdin.setEncoding = () => {}
  stdin.resume = () => { stdin.paused = false }
  stdin.pause = () => { stdin.paused = true }
  const written = []
  const stderr = { write: (s) => written.push(s) }
  const proc = new EventEmitter()
  proc.exits = []
  proc.exit = (c) => proc.exits.push(c)
  return { stdin, stderr, proc, written }
}
const listeners = (t) => [t.stdin.listenerCount('data'), t.stdin.listenerCount('end'),
  ...['exit', 'SIGHUP', 'SIGINT', 'SIGTERM'].map((s) => t.proc.listenerCount(s))]

describe('askHidden', () => {
  it('turns raw mode on, echoes nothing for keystrokes, resolves with the text and restores everything', async () => {
    const t = fakeTerm()
    const p = askHidden('Password: ', t)
    expect(t.stdin.raw).toEqual([true])
    t.stdin.emit('data', 'pa55')
    t.stdin.emit('data', 'word\r')
    expect(await p).toBe('pa55word')
    expect(t.written.join('')).toBe('Password: \n')   // the prompt and a newline, never the characters
    expect(t.stdin.raw).toEqual([true, false])
    expect(listeners(t)).toEqual([0, 0, 0, 0, 0, 0])
  })

  it('Ctrl-C restores the terminal and rejects with Cancelled', async () => {
    const t = fakeTerm()
    const p = askHidden('Password: ', t)
    t.stdin.emit('data', 'ab\u0003')
    await expect(p).rejects.toBeInstanceOf(Cancelled)
    expect(t.stdin.raw).toEqual([true, false])
    expect(listeners(t)).toEqual([0, 0, 0, 0, 0, 0])
  })

  it('end of input restores the terminal and rejects', async () => {
    const t = fakeTerm()
    const p = askHidden('Password: ', t)
    t.stdin.emit('end')
    await expect(p).rejects.toBeInstanceOf(Cancelled)
    expect(t.stdin.raw).toEqual([true, false])
  })

  it('hang-up, interrupt and terminate each restore the terminal, then exit with their own code', () => {
    for (const [sig, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) {
      const t = fakeTerm()
      askHidden('Password: ', t).catch(() => {})
      t.proc.emit(sig)
      expect(t.stdin.raw).toEqual([true, false])
      expect(t.proc.exits).toEqual([code])
      expect(listeners(t)).toEqual([0, 0, 0, 0, 0, 0])
    }
  })

  it('a hang-up where the terminal is already gone does not throw', () => {
    const t = fakeTerm()
    t.stdin.setRawMode = (v) => { if (!v) throw new Error('EIO'); }
    askHidden('Password: ', t).catch(() => {})
    expect(() => t.proc.emit('SIGHUP')).not.toThrow()
    expect(t.proc.exits).toEqual([129])
  })

  it('normal process exit also restores raw mode', () => {
    const t = fakeTerm()
    askHidden('Password: ', t).catch(() => {})
    t.proc.emit('exit')
    expect(t.stdin.raw).toEqual([true, false])
  })
})
