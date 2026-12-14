// The pieces of a chart that need no charting library: colours, text measuring, a legend key, the tip's
// frame. The Trends views take them through views/trends/parts; the Month screen's Checking card takes
// them from here, so the home screen never loads the charting library.
// The app's own good and bad; neither is ever the only signal (a sign, mark or word goes with it).
export const GOOD = '#34d399'
export const BAD = '#f87171'
export const LINE = '#38bdf8'
export const MUTED = '#64748b'
export const GRID = '#1e293b'

/**
 * How wide a line of axis text draws at `px`: measured with the page's own font where a canvas can,
 * else estimated on the wide side, so a label is taken for too wide whenever it might be.
 */
let measureCtx, measureFamily
export function textWidth(s, px = 11) {
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null
      if (measureCtx) measureFamily = getComputedStyle(document.body).fontFamily
    } catch { measureCtx = null }
  }
  if (measureCtx) {
    measureCtx.font = `${px}px ${measureFamily}`
    return measureCtx.measureText(s).width
  }
  let em = 0
  for (const ch of s) em += /[iljtfrI.,;:!|' ()]/.test(ch) ? 0.32 : /[mwMW@%]/.test(ch) ? 0.9 : /[A-Z]/.test(ch) ? 0.7 : /[0-9]/.test(ch) ? 0.58 : 0.56
  return em * px
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** A swatch and a name, for a chart's legend. `hollow` draws a dashed outline. */
export function Key({ color, children, hollow = false, line = false }) {
  const swatch = line
    ? <span className="inline-block h-0.5 w-4" style={{ background: color }} />
    : <span className="inline-block h-3 w-3 rounded-sm" style={hollow ? { border: `2px dashed ${color}` } : { background: color }} />
  return <span className="inline-flex items-center gap-1.5 text-xs text-slate-300">{swatch}{children}</span>
}

export const tipBox = { background: '#0f172a', border: '1px solid #334155', borderRadius: 12, padding: '8px 10px', fontSize: 12 }

/** A short line of what the card lacks, in place of a chart or figure. */
export function Lacks({ children }) {
  return <p className="mt-2 rounded-xl bg-slate-800/60 px-3 py-2 text-xs text-slate-400">{children}</p>
}
