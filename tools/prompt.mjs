// Terminal prompts for the Firestore scripts, Node built-ins only.
// The password is typed at a hidden prompt and is never read from the
// environment or the command line, so it cannot end up in shell history.
//
// If a terminal is ever left not showing what you type (the process was killed
// while the prompt was open), type `stty sane` and press Enter.
import readline from 'node:readline/promises'
import { newHiddenInput, feedHiddenInput } from '../src/lib/hiddenInput.js'

// Prompts go to stderr so they still show if stdout is redirected. A terminal
// means we can both read keystrokes (stdin) and show the prompt (stderr).
export const hasTerminal = () => Boolean(process.stdin.isTTY && process.stderr.isTTY)

export class Cancelled extends Error {
  constructor() { super('Cancelled.'); this.name = 'Cancelled' }
}

// Visible one-line answer (used for the override phrase, which should be seen).
export function askLine(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true })
  return new Promise((resolve, reject) => {
    rl.on('SIGINT', () => reject(new Cancelled()))   // Ctrl-C
    rl.on('close', () => reject(new Cancelled()))    // input ended before an answer (no-op after resolve)
    rl.question(question).then(resolve, reject)
  }).finally(() => rl.close())
}

// Signals that would otherwise end the process with the terminal still in raw
// mode (no echo). SIGKILL cannot be caught; see `stty sane` above.
const SIGNALS = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 }

// Hidden answer: raw mode turns the terminal's own echo off, and nothing is
// printed for the keystrokes. Resolves with the text, rejects with Cancelled
// on Ctrl-C (or Ctrl-D on an empty line). The terminal is put back on every way
// out: Enter, Ctrl-C, end of input, normal exit, and the signals above.
// io is for tests; the defaults are the real terminal.
export function askHidden(question, io = {}) {
  const stdin = io.stdin || process.stdin
  const stderr = io.stderr || process.stderr
  const proc = io.proc || process
  return new Promise((resolve, reject) => {
    let state = newHiddenInput()
    const signalHandlers = Object.keys(SIGNALS).map((sig) => [sig, () => {
      restore()
      try { stderr.write('\n') } catch { /* terminal may be gone */ }
      proc.exit(SIGNALS[sig])
    }])
    function restore() {
      stdin.off('data', onData)
      stdin.off('end', onEnd)
      proc.off('exit', restore)
      for (const [sig, fn] of signalHandlers) proc.off(sig, fn)
      try { if (stdin.isTTY) stdin.setRawMode(false) } catch { /* terminal may be gone */ }
      stdin.pause()
    }
    const onEnd = () => { restore(); stderr.write('\n'); reject(new Cancelled()) }
    const onData = (chunk) => {
      state = feedHiddenInput(state, chunk)
      if (state.aborted) { restore(); stderr.write('\n'); reject(new Cancelled()) }
      else if (state.done) { restore(); stderr.write('\n'); resolve(state.buffer) }
    }
    stderr.write(question)
    stdin.setEncoding('utf8')
    stdin.setRawMode(true)
    stdin.on('data', onData)
    stdin.on('end', onEnd)
    proc.on('exit', restore)
    for (const [sig, fn] of signalHandlers) proc.on(sig, fn)
    stdin.resume()
  })
}

// The login for a script that signs in to the live project. The email may come
// from IMPORT_EMAIL; the password is always asked for, hidden. Every script that
// signs in goes through here, so none reads the password from the environment.
export async function getLogin() {
  const email = process.env.IMPORT_EMAIL
  if (!email) {
    console.error('Set IMPORT_EMAIL to your app login email. The password is asked for when the script runs.')
    process.exit(1)
  }
  if (process.env.IMPORT_PASSWORD !== undefined) {
    console.error(
      'IMPORT_PASSWORD is set, but it is no longer read. Passwords are only typed at the prompt now.\n' +
      'Clear it from this shell (unset IMPORT_PASSWORD) and remove the command that set it from your shell history.')
  }
  if (!hasTerminal()) {
    console.error('No terminal to ask for the password on (input or output is piped or scripted). Run this directly in a terminal.')
    process.exit(1)
  }
  let password
  try {
    password = await askHidden(`Password for ${email}: `)
  } catch (e) {
    if (e instanceof Cancelled) { console.error('Cancelled.'); process.exit(130) }
    throw e
  }
  if (!password) {
    console.error('No password entered.')
    process.exit(1)
  }
  return { email, password }
}
