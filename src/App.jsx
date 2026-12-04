import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isConfigured } from './firebase'
import { useData } from './lib/DataContext'
import { useToday } from './lib/useToday'
import { NavBar } from './components/NavBar'
import { UndoToast } from './components/UndoToast'
import { WriteNotice } from './components/WriteNotice'
import { ErrorBoundary } from './components/ErrorBoundary'
import { useBackLayer } from './components/useBackLayer'
import { Login } from './views/Login'
import { Month } from './views/Month'
import { More } from './views/More'

// Everything but the first screens loads on demand, so the first load carries
// neither the charts library nor views that may never be opened. The service
// worker precaches every chunk, so they still open offline.
const Plan = lazy(() => import('./views/Plan').then((m) => ({ default: m.Plan })))
const Projections = lazy(() => import('./views/Projections').then((m) => ({ default: m.Projections })))
const Trends = lazy(() => import('./views/Trends').then((m) => ({ default: m.Trends })))
const Matrix = lazy(() => import('./views/Matrix').then((m) => ({ default: m.Matrix })))
const Templates = lazy(() => import('./views/Templates').then((m) => ({ default: m.Templates })))
const Properties = lazy(() => import('./views/Properties').then((m) => ({ default: m.Properties })))
const Subscriptions = lazy(() => import('./views/Subscriptions').then((m) => ({ default: m.Subscriptions })))

const TAB_LABEL = { month: 'Month', plan: 'Plan', projections: 'Projections', trends: 'Trends', more: 'More' }

export default function App() {
  const { user, ready, error, materializeMonth, templates, categorySignature } = useData()
  const today = useToday()
  const [tab, setTab] = useState('month')
  const [subPage, setSubPage] = useState(null)
  const [editTemplateKey, setEditTemplateKey] = useState(null)
  const [ym, setYm] = useState({ y: today.y, m: today.m })
  const [pinned, setPinned] = useState(false) // user navigated away from "now"
  // Where a sub-page was opened from, so closing it goes back there (Month for
  // "Edit recurring bill", Projections for a link out of it) instead of the More menu.
  const [returnTo, setReturnTo] = useState('more')

  // One place that changes screen. It remembers where each screen was scrolled
  // so a way back lands where the user left, and starts anything new at the top.
  const here = useRef({ tab, subPage })
  here.current = { tab, subPage }
  const scrolls = useRef({})
  const scrollTo = useRef(0)
  const keyOf = (t, p) => (p ? `more/${p}` : t)
  const go = (next, { back = false } = {}) => {
    scrolls.current[keyOf(here.current.tab, here.current.subPage)] = window.scrollY
    scrollTo.current = back ? scrolls.current[keyOf(next.tab, next.subPage)] || 0 : 0
    setTab(next.tab)
    setSubPage(next.subPage)
  }
  useLayoutEffect(() => {
    window.scrollTo(0, scrollTo.current)
    scrollTo.current = 0
  }, [tab, subPage])

  // Android back: a page that is not the first screen is one history entry, a
  // sub-page another. Back closes the top one; back from Month leaves the app.
  const goBackFromSub = () => go({ tab: returnTo, subPage: null }, { back: true })
  useBackLayer(tab !== 'month', () => go({ tab: 'month', subPage: null }, { back: true }), { early: true })
  useBackLayer(!!subPage, goBackFromSub, { early: true })

  // Follow the calendar into a new month unless the user has deliberately
  // stepped to another one. A PWA resumed weeks later used to sit on the month
  // it was opened in.
  useEffect(() => {
    if (!pinned) setYm({ y: today.y, m: today.m })
  }, [today.y, today.m, pinned])

  // Keep the viewed month materialized. Depends on `templates` too, so a newly
  // added or reactivated bill appears immediately instead of after a restart.
  useEffect(() => {
    if (ready) materializeMonth(ym.y, ym.m).catch((e) => console.error('materialize failed', e))
  }, [ready, ym.y, ym.m, templates, materializeMonth])

  if (!isConfigured) return <SetupNotice />
  if (user === undefined) return <Splash label="Waking up…" />
  if (!user) return <Login />
  if (error && !ready) return <ErrorNotice error={error} />
  if (!ready) return <Splash label="Loading your data…" />

  const openSub = (page, from) => { setReturnTo(from); go({ tab: 'more', subPage: page }) }
  const openTemplate = (key) => { setEditTemplateKey(key); openSub('templates', tab) }
  const changeTab = (id) => { setReturnTo('more'); go({ tab: id, subPage: null }) }
  const changeMonth = (next) => {
    setPinned(!(next.y === today.y && next.m === today.m))
    setYm(next)
  }

  let view
  if (tab === 'month') view = (
    <Month ym={ym} setYm={changeMonth} onEditTemplate={openTemplate}
      onNeedsReview={() => openSub('templates', 'month')} />
  )
  else if (tab === 'plan') view = <Plan />
  else if (tab === 'projections') view = (
    <Projections onNavigate={(page) => openSub(page, 'projections')} />
  )
  else if (tab === 'trends') view = <Trends />
  else if (subPage === 'matrix') view = <Matrix />
  else if (subPage === 'templates') view = <Templates editKey={editTemplateKey} onClearEditKey={() => {
      setEditTemplateKey(null)
      // Opened from a bill on another screen: closing the sheet goes back there.
      if (editTemplateKey && returnTo !== 'more') goBackFromSub()
    }} />
  else if (subPage === 'properties') view = <Properties />
  else if (subPage === 'subscriptions') view = <Subscriptions />
  else view = <More onNavigate={(page) => openSub(page, 'more')} />

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {tab === 'more' && subPage && (
        <div className="mx-auto max-w-xl px-4 pt-3">
          <button onClick={goBackFromSub} className="text-sm font-bold text-sky-400">‹ Back to {TAB_LABEL[returnTo]}</button>
        </div>
      )}
      {error && <SyncWarning error={error} />}
      {/* Keyed on the stored category groups: if they change, the views start
          over rather than keep lists they worked out from the old ones. */}
      <div key={categorySignature}>
        <ErrorBoundary key={`${tab}/${subPage}`} onHome={() => changeTab('month')}>
          <Suspense fallback={<div className="px-4 pt-8 text-center text-sm font-bold text-slate-500">Loading…</div>}>
            {view}
          </Suspense>
        </ErrorBoundary>
      </div>
      <UndoToast />
      <WriteNotice />
      <NavBar tab={tab} onChange={changeTab} />
    </div>
  )
}

function Splash({ label }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950">
      <div className="animate-pulse text-5xl">💸</div>
      <div className="mt-3 text-sm font-bold text-slate-500">{label}</div>
    </div>
  )
}

// A failed listener used to leave the app stuck on the splash forever.
function ErrorNotice({ error }) {
  const denied = error?.code === 'permission-denied'
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-6">
      <div className="max-w-md rounded-2xl border border-red-500/40 bg-slate-900 p-6">
        <div className="text-3xl">🚫</div>
        <h1 className="mt-2 text-lg font-black text-slate-100">
          {denied ? "This account can't read the data" : "Couldn't load your data"}
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          {denied
            ? 'Your sign-in worked, but this email is not in the Firestore rules allowlist. Add it in the Firebase console under Firestore → Rules, then reopen the app.'
            : 'Check your connection and try again.'}
        </p>
        <p className="mt-3 font-mono text-xs text-slate-600">{error?.label}: {error?.code || error?.message}</p>
      </div>
    </div>
  )
}

// Non-fatal: data already loaded, but a later sync failed.
function SyncWarning({ error }) {
  return (
    <div className="mx-auto max-w-xl px-4 pt-3">
      <div className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs font-bold text-amber-300">
        ⚠️ Sync problem ({error.code || 'unknown'}) — changes may not be saving.
      </div>
    </div>
  )
}

function SetupNotice() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-6">
      <div className="max-w-md rounded-2xl border border-amber-400/30 bg-slate-900 p-6">
        <div className="text-3xl">🔧</div>
        <h1 className="mt-2 text-lg font-black text-slate-100">Almost there — connect Firebase</h1>
        <p className="mt-2 text-sm text-slate-400">
          Paste your Firebase web config into <code className="text-amber-300">src/firebaseConfig.js</code> and
          redeploy. Full steps are in <code className="text-amber-300">FIREBASE_SETUP.md</code>.
        </p>
      </div>
    </div>
  )
}
