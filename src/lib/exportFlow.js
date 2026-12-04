// The two-tap flow of "Export everything", kept out of the component so it can be tested.
//
//   tap 1  makes the file and shows what is in it and any warnings; nothing leaves the app
//   tap 2  hands the finished file to the phone (a download link, or the share sheet on
//          an iPhone). The hand-off starts inside the tap, with no await before it:
//          a click or share made directly by a tap is the one thing every browser allows.
//
// What the owner reads afterwards is ordered here: the phone's report first, then what
// the file holds, then the warnings, then the button.
import { describeDelivery } from './exportFile.js'

export const LABELS = {
  start: 'Export everything',
  save: 'Save the file',
  again: 'Make the file again',
}

/**
 * Tap 2. deliver(text/fileName) is called synchronously, before this returns and
 * before anything is awaited. onSaving() runs right after it; onDone(delivery) when
 * the phone has answered. Returns the promise of the delivery description.
 */
export function saveTap({ built, deliver, onSaving, onDone }) {
  const pending = deliver({ text: built.text, fileName: built.fileName })
  onSaving?.()
  return Promise.resolve(pending).then((result) => {
    const delivery = describeDelivery(result, built.fileName)
    onDone?.(delivery)
    return delivery
  })
}

/**
 * What is on screen below the card's description, top to bottom, for a state.
 * state: { phase, built?, info?, delivery?, message? }
 * Returns { lines: [{ kind, tone?, text }], button: { label, action } | null }
 */
export function exportView(state) {
  const { phase, built, info, delivery, message } = state
  const lines = []
  if (phase === 'preparing') return { lines: [{ kind: 'progress', text: 'Getting the ledger ready…' }], button: null }
  if (phase === 'failed') {
    return { lines: [{ kind: 'failure', tone: 'bad', text: `The file could not be made, so nothing was exported. ${message}` }], button: { label: LABELS.start, action: 'prepare' } }
  }
  if (!built) return { lines, button: { label: LABELS.start, action: 'prepare' } }
  if (phase === 'done') lines.push({ kind: 'status', tone: delivery.tone, text: delivery.text })
  if (phase === 'saving') lines.push({ kind: 'progress', text: 'Handing the file to your phone…' })
  lines.push({ kind: 'file', fileName: built.fileName, text: info.summary })
  if (info.note) lines.push({ kind: 'note', text: info.note })
  for (const w of info.warnings) lines.push({ kind: 'warning', text: w })
  const button =
    phase === 'ready' ? { label: LABELS.save, action: 'save' } :
    phase === 'done' ? { label: LABELS.again, action: 'prepare' } : null
  return { lines, button }
}
