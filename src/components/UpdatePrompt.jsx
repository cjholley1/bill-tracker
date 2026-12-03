import { useState, useSyncExternalStore } from 'react'
import { applyUpdate, subscribeUpdate, updateWaiting } from './updateStore'

// Offered when a newer build is installed and waiting. Reloading is the
// user's call, so it never wipes a half-typed edit.
export function UpdatePrompt() {
  const waiting = useSyncExternalStore(subscribeUpdate, updateWaiting)
  const [later, setLater] = useState(false)
  if (!waiting || later) return null
  return (
    <div role="status" className="fixed inset-x-0 top-0 z-40 px-3 pt-[calc(8px+env(safe-area-inset-top))]">
      <div className="mx-auto flex max-w-xl items-center gap-2 rounded-2xl border border-sky-400/40 bg-slate-900 py-2 pl-4 pr-2 shadow-lg shadow-black/50">
        <div className="min-w-0 flex-1 text-sm font-semibold text-slate-200">Update available</div>
        <button onClick={() => setLater(true)}
          className="h-11 shrink-0 rounded-xl px-3 text-sm font-bold text-slate-400 active:text-slate-200">
          Later
        </button>
        <button onClick={applyUpdate}
          className="h-11 shrink-0 rounded-xl bg-sky-400 px-5 text-sm font-extrabold text-slate-950 active:bg-sky-300">
          Reload
        </button>
      </div>
    </div>
  )
}
