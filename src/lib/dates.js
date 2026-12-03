export const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
export const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December']

export const pad2 = (n) => String(n).padStart(2, '0')
export const monthKey = (y, m) => `${y}-${pad2(m)}`

export function todayParts() {
  const d = new Date()
  return { y: d.getFullYear(), m: d.getMonth() + 1, day: d.getDate() }
}

export function addMonths(y, m, delta) {
  const idx = y * 12 + (m - 1) + delta
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 }
}

// -1 past, 0 current, 1 future relative to today
export function cmpMonth(y, m, ty, tm) {
  if (y === ty && m === tm) return 0
  return y < ty || (y === ty && m < tm) ? -1 : 1
}

export function ordinalDay(d) {
  if (d == null) return ''
  const s = ['TH', 'ST', 'ND', 'RD']
  const v = d % 100
  return d + (s[(v - 20) % 10] || s[v] || s[0])
}

// last n complete months before the current one, as [{y,m}] oldest-first
export function trailingMonths(n, from = todayParts()) {
  const out = []
  for (let i = n; i >= 1; i--) out.push(addMonths(from.y, from.m, -i))
  return out
}
