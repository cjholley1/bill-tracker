// Service worker registration with an in-app "new version" prompt.
// Only loaded in production builds (see main.jsx); the dev server has no
// service worker and no virtual:pwa-register module.
import { registerSW } from 'virtual:pwa-register'
import { markUpdateWaiting } from './updateStore'

const CHECK_EVERY_MS = 60 * 60 * 1000

export function startUpdater() {
  const updateSW = registerSW({
    // A new build finished installing and is waiting for the old one to let go.
    onNeedRefresh() { markUpdateWaiting(() => updateSW(true)) },
    onRegisteredSW(_url, registration) {
      if (!registration) return
      const check = () => { registration.update().catch(() => {}) }
      // A phone app is resumed, not reopened: look for a new build each time it
      // comes back to the front, and hourly while it stays open.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check()
      })
      setInterval(check, CHECK_EVERY_MS)
    },
  })
}
