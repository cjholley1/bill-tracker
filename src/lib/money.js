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

// A figure as typed: optional $, thousands commas only in real groups of three.
const NUMBER = /\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\$?\.\d+/y

// Parse user input: "$1,234.56", "(50)", "100+20", or "=1200/12+5" style math
// (x and ÷ work too). The whole text has to be read: anything it cannot read
// ("12abc", "1.2.3", "=50%", "1200 12") gives null, never a shortened number.
export function parseAmount(raw) {
  if (raw == null) return null
  let s = String(raw).trim().replace(/−/g, '-')
  if (s.startsWith('=')) s = s.slice(1).trim()
  if (s === '') return null
  // Accounting negative: "(50)" is -50. "=(50)" is plain arithmetic, 50.
  const acct = String(raw).trim().match(/^\(\s*([$\d,.]+)\s*\)$/)
  if (acct) s = `-${acct[1]}`

  let pos = 0
  const skip = () => { while (s[pos] === ' ') pos++ }
  const peek = () => { skip(); return s[pos] }
  const OPS = { '+': '+', '-': '-', '*': '*', x: '*', X: '*', '×': '*', '/': '/', '÷': '/' }
  const op = (want) => {
    const c = peek()
    if (OPS[c] && want.includes(OPS[c])) { pos++; return OPS[c] }
    return null
  }
  // expr := term (+|- term)* ; term := unary (*|/ unary)* ; unary := -unary | (expr) | number
  const unary = () => {
    const sign = op('+-')
    if (sign) return sign === '-' ? -unary() : unary()
    if (peek() === '(') {
      pos++
      const v = expr()
      if (peek() !== ')') throw new Error('unclosed')
      pos++
      return v
    }
    NUMBER.lastIndex = pos
    const m = NUMBER.exec(s)
    if (!m) throw new Error('not a number')
    pos = NUMBER.lastIndex
    return Number(m[0].replace(/[$,]/g, ''))
  }
  const term = () => {
    let v = unary()
    for (let o; (o = op('*/'));) v = o === '*' ? v * unary() : v / unary()
    return v
  }
  const expr = () => {
    let v = term()
    for (let o; (o = op('+-'));) v = o === '+' ? v + term() : v - term()
    return v
  }
  try {
    const val = expr()
    skip()
    if (pos !== s.length || !Number.isFinite(val)) return null
    return Math.round(val * 100) / 100 || 0
  } catch { return null }
}

// Text the parser has read as one figure, not a sum: whatever stands before and
// after the number is only an =, signs and brackets ("-4.005", "(4.005)",
// "=4.005"). Called on text parseAmount has read in full, so anything else
// between them is an operator and the text is a sum.
const isPlainFigure = (raw) => {
  const s = String(raw).trim().replace(/^=/, '').replace(/^[\s(+\-−]+/, '').replace(/[\s)]+$/, '')
  return /^\$?[\d,]*\.?\d*$/.test(s)
}

// What is wrong with typed amount text, for the field to say so: 'unreadable'
// when there is text the parser cannot read, 'cents' when a plain figure is
// typed with more than two places after the point (it would be stored rounded,
// so not as typed), 'negative' when a minus is typed where the form stores the
// size and the type decides the sign. A sum's operands may carry any number of
// places (a price times a tax rate); its answer is worked out to the cent,
// shown under the field, and is what is stored. Blank is not a problem (callers
// treat blank as "nothing entered").
export function amountProblem(raw, { allowNegative = false } = {}) {
  if (raw == null || String(raw).trim() === '') return null
  const v = parseAmount(raw)
  if (v == null) return 'unreadable'
  if (isPlainFigure(raw) && /\.\d{3}/.test(String(raw))) return 'cents'
  if (!allowNegative && v < 0) return 'negative'
  return null
}

// What a sum typed in a money field comes to, to the cent: the figure Save
// stores, for the field to show under itself before it is kept. A sum is text
// that starts with = or has an operator after its first character (the rule the
// AmountEditor fields have always used). Null for a plain figure, a blank, or
// text with a problem (unreadable, flagged, or a minus where none is allowed):
// the field says what is wrong instead, and there is no answer to show.
export function sumAnswer(raw, { allowNegative = false } = {}) {
  const t = String(raw ?? '')
  if (amountProblem(t, { allowNegative })) return null
  return /^\s*=|.[-+*/x\u00d7\u00f7]/.test(t.trim()) ? parseAmount(t) : null
}

// A stored amount as the text a field starts with: its size to the cent, with
// no float noise ("4312.57", "2048.30", "1200", "10.50"). Where a figure is
// stored exactly as typed (a balance, a transfer) the field shows its sign too,
// so what is on screen is what is stored.
export function amountText(n, { signed = false } = {}) {
  if (n == null || n === '') return ''
  const c = Math.round(Math.abs(Number(n)) * 100)
  if (!Number.isFinite(c)) return ''
  const s = c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2)
  return signed && Number(n) < 0 && c !== 0 ? `-${s}` : s
}

// A stored figure as the text a money field opens with, when it may have been
// stored with more than two places after the point (written outside the app's
// own fields): to the cent, which is what a Save stores, so the field never
// flags a figure nobody typed. Nothing stored is blank; stored text that is not
// a figure is shown as it is, for the field to flag, never blanked.
export function storedText(v, { signed = false } = {}) {
  if (v == null || v === '') return ''
  return Number.isFinite(Number(v)) ? amountText(Number(v), { signed }) : String(v)
}

// A plain figure for a field that is not money to the cent (a rate, a price):
// digits with an optional minus, $, thousands commas and %, nothing worked out and
// nothing rounded. Blank is null (not set); text it cannot fully read is
// undefined, so a caller can refuse it and never store some other number.
export function plainNumber(raw) {
  const s = String(raw ?? '').trim()
  if (s === '') return null
  const m = /^(-)?\s*\$?\s*(?:(\d{1,3}(?:,\d{3})+|\d+)(\.\d*)?|(\.\d+))\s*%?$/.exec(s)
  if (!m) return undefined
  return Number((m[1] || '') + (m[2] || '0').replace(/,/g, '') + (m[3] || m[4] || '')) || 0   // never -0
}
