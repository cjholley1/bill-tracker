// Pure keystroke handling for a hidden (no-echo) prompt such as a password.
// The terminal side lives in tools/prompt.mjs; this part has no I/O so it can
// be tested. State is never mutated: feed a chunk, get the next state.

export const newHiddenInput = () => ({ buffer: '', done: false, aborted: false, esc: 0 })

// esc: 0 normal, 1 just saw ESC, 2 inside a CSI sequence (ESC [ ... final byte)
export function feedHiddenInput(state, chunk) {
  let { buffer, esc } = state
  let done = state.done, aborted = state.aborted
  for (const ch of String(chunk)) {
    if (done || aborted) break
    if (esc === 1) { esc = ch === '[' || ch === 'O' ? 2 : 0; continue }
    if (esc === 2) { if (ch >= '@' && ch <= '~') esc = 0; continue }
    if (ch === '\u001b') { esc = 1; continue }
    if (ch === '\r' || ch === '\n') { done = true; continue }
    if (ch === '\u0003') { aborted = true; continue }                       // Ctrl-C
    if (ch === '\u0004') { if (buffer === '') aborted = true; continue }    // Ctrl-D on an empty line
    if (ch === '\u007f' || ch === '\b') { buffer = Array.from(buffer).slice(0, -1).join(''); continue }
    if (ch === '\u0015') { buffer = ''; continue }                          // Ctrl-U
    if (ch < ' ') continue                                                  // other control keys
    buffer += ch
  }
  return { buffer, done, aborted, esc }
}
