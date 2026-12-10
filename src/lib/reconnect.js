// Getting the app's view confirmed again once the network is back.
//
// Writes that judge "is this row there, is it untouched" wait until the rows and
// bills on screen are the server's (DataContext viewConfirmed). Seen on the local
// emulator with the real SDK, in repeated cycles (past4-build NOTE.md): after a
// change this phone made was held through a network that refused connections, the
// SDK often kept the view unconfirmed for minutes after the network was back,
// until the app was restarted. Restarting the SDK's network (disableNetwork, then
// enableNetwork) gets it confirmed within seconds, every change still unsent kept
// and sent again.
//
// So while the view waits, and only once this session's view has been the
// server's, the way to the server is tried with a request that carries nothing
// (probeServer): often at first, then less and less often (probeGap), never while
// the app is out of sight. The network is restarted only when a try gets through
// after one did not, or when the app is shown again after being out of sight, and
// then only if the view is still waiting GRACE_MS later: a network that is slow
// but working, whose tries keep getting through or keep timing out, is never
// restarted, so no answer on its way is cut off. Nothing is ever restarted while a
// transaction is under way, and no transaction starts while a restart is.

export const RECONNECT = {
  PROBE_TIMEOUT_MS: 2500,  // a try with no answer by then counts as no way through
  FIRST_MS: 4000,          // a wait shorter than this is a change on its way: not even tried
  GRACE_MS: 2000,          // the way back: left to the SDK this long before a restart
  GAP_MS: 2000,            // never two restarts closer than this
  // How long after the wait began each gap between tries applies: [until, gap].
  // Every 3 s for a minute, every 4 s to three minutes, then 15 s, 30 s, and from
  // ten minutes on one try a minute.
  PROBE_STEPS: [[60_000, 3000], [180_000, 4000], [300_000, 15_000], [600_000, 30_000], [Infinity, 60_000]],
  // A restart whose enableNetwork failed is tried again after these gaps, the last
  // one repeated until the network is on: the network is never left switched off.
  ENABLE_RETRY_MS: [0, 1000, 5000, 30_000],
  // The longest a restart waits on one switch (restartSafely). A switch waits in the SDK's
  // queue behind a transaction's commit, which the browser ends at 20 s (lib/rpcTimeout); a
  // little more than that, so a restart never waits for good and a working one is not cut short.
  STEP_MS: 25_000,
}

/** The gap before the next try of the way to the server, `waited` ms into a wait. */
export function probeGap(waited) {
  for (const [until, gap] of RECONNECT.PROBE_STEPS) if (waited < until) return gap
  return RECONNECT.PROBE_STEPS.at(-1)[1]
}

/**
 * Whether to restart the network now.
 *   now, since     the time, and when the view stopped being confirmed
 *   owedAt         when the way was seen back after it was not (or the app was shown
 *                  again); null when nothing is owed
 *   lastKick       when the network was last restarted (or the browser said it was
 *                  online again, which restarts it in the SDK); 0 when never
 *   visible        the app is on screen
 *   busy           a transaction is under way
 */
export function shouldKick({ now, since, owedAt, lastKick = 0, visible, busy }) {
  if (owedAt == null || !visible || busy) return false
  return now - since >= RECONNECT.FIRST_MS && now - owedAt >= RECONNECT.GRACE_MS && now - lastKick >= RECONNECT.GAP_MS
}

/** The soonest a restart owed since `owedAt` may be made (see shouldKick). */
export function kickDueAt({ since, owedAt, lastKick = 0 }) {
  return Math.max(since + RECONNECT.FIRST_MS, owedAt + RECONNECT.GRACE_MS, lastKick + RECONNECT.GAP_MS)
}

/**
 * The address the SDK sends to, from the Firestore instance's own description of
 * its settings (Firestore.toJSON): https://firestore.googleapis.com for the app, the
 * emulator's for a test bed. Null when it cannot be read.
 */
export function serverOrigin(db) {
  try {
    const s = db?.toJSON?.()?.settings
    if (!s || typeof s.host !== 'string' || !s.host) return null
    return `${s.ssl === false ? 'http' : 'https'}://${s.host}`
  } catch {
    return null
  }
}

/**
 * One try of the way to `origin`: a GET of its root that carries no data and no
 * sign-in (mode no-cors, so the answer is never read). Any answer at all is true;
 * a failure, or nothing by `timeoutMs`, is false; null when it cannot be tried.
 */
export async function probeServer(origin, { timeoutMs = RECONNECT.PROBE_TIMEOUT_MS, fetchFn = globalThis.fetch } = {}) {
  if (!origin || typeof fetchFn !== 'function') return null
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    await fetchFn(`${origin}/`, { mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: ctl.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

// What a switch that did not answer within RECONNECT.STEP_MS resolves to (see restartSafely).
const NO_ANSWER = Symbol('no answer')

// Runs `run` and answers with its result, or NO_ANSWER at `ms` if it has not answered by then
// (it is not stopped: the SDK still runs it in its turn). A throw at once is a rejection.
function within(run, ms) {
  let timer
  const late = new Promise((done) => { timer = setTimeout(() => done(NO_ANSWER), ms) })
  return Promise.race([Promise.resolve().then(run), late]).finally(() => clearTimeout(timer))
}
const noAnswer = (ms) => Object.assign(new Error(`no answer within ${ms} ms`), { code: 'app/too-slow' })

/**
 * Switches the network off and on again (disableNetwork, then enableNetwork), and
 * makes sure it ends switched on whatever throws: when switching it on fails, it is
 * tried again after each gap in ENABLE_RETRY_MS (the last repeated) until it works,
 * with no limit, since the SDK is shared by every later session. Resolves true when the
 * network was switched off and on again, false when switching off failed (it was
 * then only switched on, which does nothing to a network already on). `wait(ms)`
 * is the pause between tries; `report(label, e)` hears every failure.
 *
 * Never waits more than `stepMs` on one switch. The SDK runs both in one queue, in the
 * order asked, and a step before them (a transaction's commit whose answer is lost) can hold
 * that queue up (lib/rpcTimeout). So a switch-off with no answer by then is followed by the
 * switch-on all the same: it runs after it, and the network still ends on. A switch-on with no
 * answer by then is left to run in its turn, and the restart ends there. Both resolve false:
 * whether a restart happened is not known.
 */
export async function restartSafely({ disable, enable, wait, report = () => {}, stepMs = RECONNECT.STEP_MS }) {
  let off = true
  try {
    if (await within(disable, stepMs) === NO_ANSWER) {
      off = false
      report('switching the network off', noAnswer(stepMs))
    }
  } catch (e) {
    off = false
    report('switching the network off', e)
  }
  for (let i = 0; ; i++) {
    const gap = RECONNECT.ENABLE_RETRY_MS[Math.min(i, RECONNECT.ENABLE_RETRY_MS.length - 1)]
    if (gap > 0) await wait(gap)
    try {
      if (await within(enable, stepMs) === NO_ANSWER) {
        report('switching the network on', noAnswer(stepMs))
        return false
      }
      return off
    } catch (e) {
      report('switching the network on', e)
    }
  }
}
