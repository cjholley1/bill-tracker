// "$1,234" -- absolute value, for bill cards where sign is implied by context
export const fmt = (n) => '$' + Math.round(Math.abs(n || 0)).toLocaleString()

// "-$1,234" / "$1,234" -- signed, for cash-flow numbers
export const fmtSigned = (n) => (n < 0 ? '-' : '') + fmt(n)

export const fmtCents = (n) =>
  '$' + Math.abs(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// Parse user input: "$1,234.56", "(50)", or "=1200/12+5" style math.
// Returns a number or null if unparseable.
export function parseAmount(raw) {
  if (raw == null) return null
  let s = String(raw).trim()
  if (s === '') return null
  if (s.startsWith('=')) {
    const expr = s.slice(1).replace(/[^0-9+\-*/().]/g, '')
    if (!expr) return null
    try {
      const val = Function(`"use strict"; return (${expr})`)()
      return Number.isFinite(val) ? Math.round(val * 100) / 100 : null
    } catch { return null }
  }
  let neg = false
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1) }
  s = s.replace(/[$,\s]/g, '')
  const val = parseFloat(s)
  if (!Number.isFinite(val)) return null
  return Math.round((neg ? -val : val) * 100) / 100
}
