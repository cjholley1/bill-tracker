import { useEffect, useLayoutEffect, useRef } from 'react'
import { pushLayer } from './backStack'

// While `active`, the back gesture calls onBack instead of leaving the app.
// `early` opens the layer in the layout phase, ahead of every ordinary effect
// in the same commit, so page layers sit under the sheets that open with them.
export function useBackLayer(active, onBack, { early = false } = {}) {
  const ref = useRef(onBack)
  ref.current = onBack
  const useEff = early ? useLayoutEffect : useEffect
  useEff(() => {
    if (!active) return
    return pushLayer(() => ref.current())
  }, [active])
}
