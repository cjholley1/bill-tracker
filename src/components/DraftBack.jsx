// Said at the top of a sheet about what was typed into it last time and not
// saved (lib/drafts.js). `show`:
//   'back'  the sheet opened on it; "Start over" puts the sheet back to what is saved.
//   'stale' it was not put back, because what is saved changed since it was typed.
//   false   nothing to say.
export function DraftBack({ show, onStartOver }) {
  if (show === 'stale') {
    return (
      <p role="status" className="mb-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-2 text-sm text-amber-100">
        What you typed here last time was not kept: this was changed since. The saved figures are shown.
      </p>
    )
  }
  if (!show) return null
  return (
    <div role="status" className="mb-4 flex items-center gap-3 rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 py-2">
      <p className="flex-1 text-sm text-sky-100">What you typed here last time is back. It is not saved yet.</p>
      <button type="button" onClick={onStartOver} className="min-h-11 shrink-0 rounded-lg px-2 text-sm font-bold text-sky-300">
        Start over
      </button>
    </div>
  )
}
