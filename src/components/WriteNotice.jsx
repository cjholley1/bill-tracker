import { useEffect, useState } from 'react'
import { useData } from '../lib/DataContext'

// How long changes must sit unsent before the quiet note shows. With signal a
// change is taken in well under this, so the note never flickers on each tap.
const UNSENT_AFTER_MS = 1500

// The one place a change's fate is said on screen. A change the server refused,
// or that went wrong on this phone before it was sent, is said in words (see
// notSaved in lib/DataContext.jsx and lib/offerWrite.js); it sits above
// everything, sheets included, and stays until it is dismissed: it must not slip
// by unread. While changes are on this phone only, waiting for signal, a small
// quiet note says so.
export function WriteNotice() {
  const { notice, dismissNotice, unsent } = useData()
  const [showUnsent, setShowUnsent] = useState(false)

  useEffect(() => {
    if (!unsent) { setShowUnsent(false); return }
    const t = setTimeout(() => setShowUnsent(true), UNSENT_AFTER_MS)
    return () => clearTimeout(t)
  }, [unsent])

  return (
    <>
      {showUnsent && (
        <div role="status" aria-live="polite"
          className="pointer-events-none fixed right-2 top-[calc(4px+env(safe-area-inset-top))] z-30 rounded-full border border-slate-700 bg-slate-900/90 px-2.5 py-1 text-[11px] font-bold text-slate-400">
          Not sent yet · on this phone only
        </div>
      )}
      {notice && (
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
      )}
    </>
  )
}
