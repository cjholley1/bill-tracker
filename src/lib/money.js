// "$1,234" -- absolute value, for bill cards where sign is implied by context
export const fmt = (n) => '$' + Math.round(Math.abs(n || 0)).toLocaleString()

// "-$1,234" / "$1,234" -- signed, for cash-flow numbers. The sign follows the
// ROUNDED figure, so -$0.40 reads "$0", not a red "-$0".
export const isNegative = (n) => n < 0 && Math.round(Math.abs(n)) > 0
export const fmtSigned = (n) => (isNegative(n) ? '-' : '') + fmt(n)

// The whole-dollar figure fmt and fmtSigned print, as a number. A verdict about
// figures on screen ("short", "covered", "more than") is worked out from these,
// so it can never contradict the figures printed beside it.
export const dollars = (n) => Math.sign(n || 0) * Math.round(Math.abs(n || 0)) || 0

export const fmtCents = (n) =>
  '$' + Math.abs(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// Whole dollars when the amount is whole, cents when it is not ("$100", "$10.40"),
// so a row and a total built from rows always agree.
export const fmtExact = (n) => (Number.isInteger(Math.round(Math.abs(n || 0) * 100) / 100) ? fmt(n) : fmtCents(n))

// Sum in integer cents so repeated float additions cannot drift.
export const sumCents = (xs) => xs.reduce((s, x) => s + Math.round((x || 0) * 100), 0) / 100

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
