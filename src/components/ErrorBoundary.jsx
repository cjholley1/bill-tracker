import { Component } from 'react'
import { applyUpdate } from './updateStore'

// Catches a crash while drawing a screen so the nav bar and a way out stay up,
// instead of the whole app turning into an empty dark page.
export class ErrorBoundary extends Component {
  state = { error: null }
  static getDerivedStateFromError(error) { return { error } }
  componentDidCatch(error, info) { console.error('view crashed', error, info?.componentStack) }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    const { onHome, fallback } = this.props
    if (fallback) return fallback
    return (
      <div role="alert" className="mx-auto max-w-xl px-4 pt-6 pb-nav">
        <div className="rounded-2xl border border-red-500/40 bg-slate-900 p-5">
          <div className="text-2xl">⚠️</div>
          <h1 className="mt-2 text-lg font-black text-slate-100">This screen hit a problem</h1>
          <p className="mt-2 text-sm text-slate-400">
            Go back to Month, or reload the app.
          </p>
          <p className="mt-3 break-words font-mono text-xs text-slate-500">{String(error?.message || error)}</p>
          <div className="mt-4 flex gap-2">
            {onHome && (
              <button onClick={() => { this.setState({ error: null }); onHome() }}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-800 py-3 font-bold text-slate-200 active:bg-slate-700">
                Back to Month
              </button>
            )}
            <button onClick={applyUpdate}
              className="flex-1 rounded-xl bg-emerald-500 py-3 font-bold text-slate-950 active:bg-emerald-400">
              Reload
            </button>
          </div>
        </div>
      </div>
    )
  }
}

// Last resort around everything (a crash in App or the data provider).
export function RootFallback() {
  return (
    <div role="alert" className="flex min-h-screen items-center justify-center bg-slate-950 px-6">
      <div className="max-w-md rounded-2xl border border-red-500/40 bg-slate-900 p-6">
        <h1 className="text-lg font-black text-slate-100">Something went wrong</h1>
        <p className="mt-2 text-sm text-slate-400">Reload the app to try again.</p>
        <button onClick={applyUpdate} className="mt-4 w-full rounded-xl bg-emerald-500 py-3 font-bold text-slate-950">Reload</button>
      </div>
    </div>
  )
}
