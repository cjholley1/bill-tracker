import { useEffect, useState } from 'react'

// Where the phone keyboard is, as far as the browser says.
//
// The page asks Chrome to shrink itself above the keyboard (index.html,
// interactive-widget=resizes-content). When it does, nothing here is needed:
// the visible part of the page and the page are the same height and the inset
// below is 0. When a browser ignores that setting, the keyboard is laid over
// the bottom of the page and the visible part (visualViewport) ends at its top
// edge: the inset is how much of the page's bottom it covers, and a sheet lifts
// itself by that much so its Save stays above the keyboard. With no
// visualViewport, or a reading that makes no sense, the inset is 0 and the page
// behaves as it did before any of this.

// Below this a difference is a browser bar, not a keyboard.
const MIN_KEYBOARD = 100

export function keyboardInset(win = typeof window === 'undefined' ? undefined : window) {
  const vv = win?.visualViewport
  if (!vv) return 0
  const h = Number(vv.height), top = Number(vv.offsetTop) || 0, full = Number(win.innerHeight)
  if (!(h > 0) || !(full > 0)) return 0
  // Zoomed in with two fingers, the visible part is smaller for another reason.
  if (typeof vv.scale === 'number' && Math.abs(vv.scale - 1) > 0.01) return 0
  const inset = Math.round(full - h - top)
  return inset >= MIN_KEYBOARD && inset < full ? inset : 0
}

// The inset, kept up to date while `active`.
export function useKeyboardInset(active) {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    if (!active || typeof window === 'undefined') { setInset(0); return undefined }
    const follow = () => setInset(keyboardInset(window))
    follow()
    const vv = window.visualViewport
    vv?.addEventListener?.('resize', follow)
    vv?.addEventListener?.('scroll', follow)
    window.addEventListener('resize', follow)
    return () => {
      vv?.removeEventListener?.('resize', follow)
      vv?.removeEventListener?.('scroll', follow)
      window.removeEventListener('resize', follow)
    }
  }, [active])
  return inset
}

// The + − × ÷ row (SumKeys) says how tall it is while it shows, so an open
// sheet can sit above it rather than under it. A CSS variable, read by the
// sheet's own style: 0 when the row is not showing.
export const SUM_ROW_VAR = '--sum-keys'
export function setSumRowHeight(px) {
  if (typeof document === 'undefined') return
  const root = document.documentElement?.style
  if (!root) return
  if (px > 0) root.setProperty(SUM_ROW_VAR, `${Math.round(px)}px`)
  else root.removeProperty(SUM_ROW_VAR)
}
