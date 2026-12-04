import { useData } from '../lib/DataContext'
import { Card, Toggle } from '../components/ui'
import { BUILD_ID } from '../components/buildInfo'
import { ExportCard } from '../components/ExportCard'

const ITEMS = [
  { id: 'templates', icon: '🧾', title: 'Bills & Income', sub: 'Manage the recurring list, frequency, dormant' },
  { id: 'subscriptions', icon: '📺', title: 'Subscription Audit', sub: 'What you pay monthly and yearly, and what crept up' },
  { id: 'matrix', icon: '🗓️', title: 'Yearly Matrix', sub: 'Every bill × every month, tap to pay' },
  { id: 'properties', icon: '🏘️', title: 'Properties', sub: 'Rental portfolio & KPIs' },
]

export function More({ onNavigate }) {
  const { prefs, savePrefs, signOut, user } = useData()
  return (
    <div className="mx-auto max-w-xl px-4 pt-4 pb-nav">
      <h1 className="text-xl font-extrabold text-slate-100">⚙️ More</h1>

      <Card className="mt-4 divide-y divide-slate-800">
        {ITEMS.map((it) => (
          <button key={it.id} onClick={() => onNavigate(it.id)}
            className="flex w-full items-center gap-4 px-4 py-4 text-left active:bg-slate-800/50">
            <span className="text-2xl">{it.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-bold text-slate-100">{it.title}</span>
              <span className="block text-xs text-slate-500">{it.sub}</span>
            </span>
            <span aria-hidden="true" className="text-slate-600">›</span>
          </button>
        ))}
      </Card>

      <Card className="mt-4 p-4">
        <div className="mb-2 text-xs font-black uppercase tracking-widest text-slate-500">Settings</div>
        <Toggle
          checked={!!prefs?.autoMarkAutopay}
          onChange={(v) => savePrefs({ autoMarkAutopay: v })}
          label="Auto-mark autopay bills paid after due date"
        />
        <p className="mt-1 text-xs text-slate-400">
          When on, you only ever touch the manual-pay bills. Un-marking one by hand always wins.
        </p>
      </Card>

      <ExportCard />

      <Card className="mt-4 p-4">
        <div className="text-xs text-slate-500">Signed in as</div>
        <div className="font-bold text-slate-200">{user?.email}</div>
        <button onClick={signOut} className="mt-3 w-full rounded-xl bg-red-500/15 py-3 font-bold text-red-400 active:bg-red-500/25">
          Sign out
        </button>
      </Card>

      <p className="mt-6 text-center text-xs text-slate-500">Bill Tracker v2 · built from the Old Stale Bill Tracker</p>
      <p className="mt-1 text-center text-xs text-slate-500">Build {BUILD_ID}</p>
    </div>
  )
}
