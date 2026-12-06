import { useCallback, useEffect, useRef, useState } from 'react'
import { useData } from '../lib/DataContext'

const SHOW_MS = 6000   // normal life of the bar
const ERROR_MS = 4000  // extra time granted after a failed undo
const DONE_MS = 1200   // "Undone" confirmation
const BUSY_MS = 5000   // give up waiting on a write that never acks
const EXIT_MS = 200    // slide-out, matches the transition below

export function UndoToast() {
  const { undoAction, clearUndo, notice } = useData()
  // Local mirror of the action: the bar has to outlive clearUndo() so the
  // "Undone" confirmation has something to render.
  const [item, setItem] = useState(null)
  const [phase, setPhase] = useState('idle') // idle | busy | done | error
  const [visible, setVisible] = useState(false)
  const [bar, setBar] = useState({ w: '100%', ms: 0 })
  const [ranAt, setRanAt] = useState(0) // when Undo was last tapped on this action
  const exitTimer = useRef(null)
  const gen = useRef(0)

  const dismiss = useCallback(() => {
    setVisible(false)
    clearTimeout(exitTimer.current)
    exitTimer.current = setTimeout(() => { setItem(null); setPhase('idle') }, EXIT_MS)
    clearUndo()
  }, [clearUndo])

  // A new action -- including one arriving while the bar is already up -- takes
  // over the bar and restarts everything. The generation counter lets an undo
  // that is still in flight notice it has been superseded.
  useEffect(() => {
    if (!undoAction) return
    clearTimeout(exitTimer.current)
    gen.current++
    setItem(undoAction)
    setPhase('idle')
    setRanAt(0)
  }, [undoAction])

  // Another write retired the action while the bar was up and idle (or showing
  // a failed undo): take the bar down so its Undo cannot be mistaken for the
  // newer change. A finished or in-flight undo clears the action itself.
  useEffect(() => {
    if (!undoAction && item && (phase === 'idle' || phase === 'error')) dismiss()
  }, [undoAction, item, phase, dismiss])

  useEffect(() => {
    if (!item) { setVisible(false); return }
    const raf = requestAnimationFrame(() => setVisible(true))
    return () => cancelAnimationFrame(raf)
  }, [item])

  // Countdown + the draining bar. The width is a plain CSS transition so this
  // costs two renders per action instead of one per frame.
  useEffect(() => {
    if (!item) return
    if (phase === 'busy') {
      setBar({ w: '100%', ms: 200 })
      // An undo is handed over without waiting for the server, so this phase
      // lasts a moment; the limit only keeps a stuck one from camping out.
      const t = setTimeout(dismiss, BUSY_MS)
      return () => clearTimeout(t)
    }
    if (phase === 'done') {
      setBar({ w: '100%', ms: 150 })
      const t = setTimeout(dismiss, DONE_MS)
      return () => clearTimeout(t)
    }
    const total = phase === 'error' ? ERROR_MS : SHOW_MS
    setBar({ w: '100%', ms: 0 })
    let raf2
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setBar({ w: '0%', ms: total }))
    })
    const t = setTimeout(dismiss, total)
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
      clearTimeout(t)
    }
  }, [item, phase, dismiss])

  // A notice put up since Undo was tapped says what really happened: the Undo
  // was blocked (nothing removed), or its write failed or was refused. The bar
  // then says neither "Undoing…" nor "✓ Undone"; it goes at once, no slide-out.
  const overruled = !!item && ranAt > 0 && (phase === 'busy' || phase === 'done') && notice != null && notice.at >= ranAt
  useEffect(() => { if (overruled) dismiss() }, [overruled, dismiss])

  useEffect(() => () => clearTimeout(exitTimer.current), [])

  const run = async () => {
    if (!item || phase === 'busy' || phase === 'done') return
    const target = item
    const myGen = gen.current
    setRanAt(Date.now())
    setPhase('busy')
    try {
      await target.undo()
      if (gen.current !== myGen) return // a newer action already owns the bar
      clearUndo()
      setPhase('done')
    } catch (e) {
      console.error('undo failed', e)
      if (gen.current !== myGen) return
      setPhase('error')
    }
  }

  if (!item || overruled) return null

  const message =
    phase === 'busy' ? 'Undoing…' :
    phase === 'done' ? '✓ Undone' :
    phase === 'error' ? "Couldn't undo — tap to retry" :
    (item.label || 'Change saved')

  const msgCls =
    phase === 'error' ? 'text-red-400' :
    phase === 'done' ? 'text-emerald-400' : 'text-slate-200'

  const fillCls =
    phase === 'error' ? 'bg-red-500' :
    phase === 'busy' ? 'bg-sky-400' : 'bg-emerald-500'

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-40 px-3">
      <div
        role="status"
        aria-live="polite"
        className={`mx-auto max-w-xl overflow-hidden rounded-2xl border bg-slate-900 shadow-lg shadow-black/50 transition-all duration-200 ease-out ${
          visible ? 'pointer-events-auto translate-y-0 opacity-100' : 'pointer-events-none translate-y-8 opacity-0'
        } ${phase === 'error' ? 'border-red-500/40' : 'border-slate-800'}`}
      >
        <div className="flex items-center gap-2 py-2 pl-4 pr-2">
          <div className={`min-w-0 flex-1 truncate text-sm font-semibold ${msgCls}`}>{message}</div>
          {phase !== 'done' && (
            <button
              onClick={run}
              disabled={phase === 'busy'}
              className={`h-11 shrink-0 rounded-xl px-5 text-sm font-extrabold uppercase tracking-wide transition active:scale-95 ${
                phase === 'error'
                  ? 'bg-red-500/15 text-red-400 border border-red-500/30 active:bg-red-500/25'
                  : 'bg-emerald-500 text-slate-950 active:bg-emerald-400'
              } ${phase === 'busy' ? 'opacity-60' : ''}`}
            >
              {phase === 'error' ? 'Retry' : 'Undo'}
            </button>
          )}
        </div>
        <div className="h-1 bg-slate-800">
          <div
            style={{ width: bar.w, transitionDuration: `${bar.ms}ms` }}
            className={`h-full transition-[width] ease-linear ${fillCls}`}
          />
        </div>
      </div>
    </div>
  )
}
