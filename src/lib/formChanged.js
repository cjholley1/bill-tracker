// Whether a sheet's form differs from what it opened with, for the sheet to
// know it holds a change (a switch, a choice button, a chip: typing the sheet
// sees by itself). Blank, null and missing read alike, so a field that was never
// touched is not a change. `ignore` names keys that are not part of what would
// be saved (a problem said on screen, a panel opened).
export function formChanged(seed, form, ignore = []) {
  if (!seed || !form) return false
  const keys = new Set([...Object.keys(seed), ...Object.keys(form)])
  for (const k of keys) {
    if (ignore.includes(k)) continue
    if (JSON.stringify(seed[k] ?? '') !== JSON.stringify(form[k] ?? '')) return true
  }
  return false
}
