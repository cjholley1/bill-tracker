// Which way a transfer moves money, said in words wherever a figure for one is
// typed, so a sign is never typed or remembered. lib/savings turns the choice
// into the stored figure (storedTransfer).
export function SavingsDirection({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Direction" className="mb-3 flex gap-1 rounded-xl bg-slate-800 p-1">
      {[['to', '→ To savings'], ['from', '← Back from savings']].map(([v, label]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={`flex-1 whitespace-nowrap rounded-lg py-2 text-xs font-bold ${
            value === v ? (v === 'to' ? 'bg-emerald-500 text-slate-950' : 'bg-amber-400 text-slate-950') : 'text-slate-400'}`}>
          {label}
        </button>
      ))}
    </div>
  )
}
