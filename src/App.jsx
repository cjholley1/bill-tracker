import { useEffect, useState } from 'react'
import { isConfigured } from './firebase'
import { useData } from './lib/DataContext'
import { useToday } from './lib/useToday'
import { NavBar } from './components/NavBar'
import { UndoToast } from './components/UndoToast'
import { Login } from './views/Login'
import { Month } from './views/Month'
import { Plan } from './views/Plan'
import { Projections } from './views/Projections'
import { Trends } from './views/Trends'
import { More } from './views/More'
import { Matrix } from './views/Matrix'
import { Templates } from './views/Templates'
import { Properties } from './views/Properties'
import { Subscriptions } from './views/Subscriptions'

export default function App() {
  const { user, ready, error, materializeMonth, templates, categorySignature } = useData()
  const today = useToday()
  const [tab, setTab] = useState('month')
  const [subPage, setSubPage] = useState(null)
  const [editTemplateKey, setEditTemplateKey] = useState(null)
  const [ym, setYm] = useState({ y: today.y, m: today.m })
  const [pinned, setPinned] = useState(false) // user navigated away from "now"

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

  const openTemplate = (key) => { setEditTemplateKey(key); setTab('more'); setSubPage('templates') }
  const changeTab = (id) => { setTab(id); setSubPage(null) }
  const changeMonth = (next) => {
    setPinned(!(next.y === today.y && next.m === today.m))
    setYm(next)
  }

  let view
  if (tab === 'month') view = (
    <Month ym={ym} setYm={changeMonth} onEditTemplate={openTemplate}
      onNeedsReview={() => { setTab('more'); setSubPage('templates') }} />
  )
  else if (tab === 'plan') view = <Plan />
  else if (tab === 'projections') view = (
    <Projections onNavigate={(page) => { setTab('more'); setSubPage(page) }} />
  )
  else if (tab === 'trends') view = <Trends />
  else if (subPage === 'matrix') view = <Matrix />
  else if (subPage === 'templates') view = <Templates editKey={editTemplateKey} onClearEditKey={() => setEditTemplateKey(null)} />
  else if (subPage === 'properties') view = <Properties />
  else if (subPage === 'subscriptions') view = <Subscriptions />
  else view = <More onNavigate={setSubPage} />

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {tab === 'more' && subPage && (
        <div className="mx-auto max-w-xl px-4 pt-3">
          <button onClick={() => setSubPage(null)} className="text-sm font-bold text-sky-400">‹ Back to More</button>
        </div>
      )}
      {error && <SyncWarning error={error} />}
      {/* Keyed on the stored category groups: if they change, the views start
          over rather than keep lists they worked out from the old ones. */}
      <div key={categorySignature}>{view}</div>
      <UndoToast />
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
