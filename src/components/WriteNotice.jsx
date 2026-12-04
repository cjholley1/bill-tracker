import { useData } from '../lib/DataContext'

// Says on screen, in words, that the server refused a change (see
// lib/offerWrite.js). It sits above everything, sheets included, and stays
// until it is dismissed: a refusal must not slip by unread.
export function WriteNotice() {
  const { notice, dismissNotice } = useData()
  if (!notice) return null
  return (
    <div className="fixed inset-x-0 top-[calc(12px+env(safe-area-inset-top))] z-[60] px-3">
      <div role="alert"
        className="mx-auto flex max-w-xl items-center gap-2 rounded-2xl border border-red-500/40 bg-slate-900 py-2 pl-4 pr-2 shadow-lg shadow-black/50">
        <p className="min-w-0 flex-1 text-sm font-semibold text-red-400">{notice.text}</p>
        <button onClick={dismissNotice}
          className="h-11 shrink-0 rounded-xl bg-slate-800 px-4 text-sm font-extrabold uppercase tracking-wide text-slate-200 active:bg-slate-700">
          OK
        </button>
      </div>
    </div>
  )
}
