const TABS = [
  { id: 'month', label: 'Month', icon: '📋' },
  { id: 'plan', label: 'Plan', icon: '🧮' },
  { id: 'projections', label: 'Projections', icon: '🎯' },
  { id: 'trends', label: 'Trends', icon: '📈' },
  { id: 'more', label: 'More', icon: '⚙️' },
]

export function NavBar({ tab, onChange }) {
  return (
    <nav aria-label="Main" className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-800 bg-slate-950/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex max-w-xl">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => onChange(t.id)}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 py-3 text-[11px] font-bold transition ${
              tab === t.id ? 'text-emerald-400' : 'text-slate-400'}`}
          >
            <span aria-hidden="true" className={`text-2xl leading-none ${tab === t.id ? '' : 'grayscale opacity-70'}`}>{t.icon}</span>
            <span className="max-w-full truncate">{t.label}</span>
          </button>
        ))}
      </div>
    </nav>
  )
}
