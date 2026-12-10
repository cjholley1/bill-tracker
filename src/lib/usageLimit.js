// The database's usage limit, in words.
//
// Firestore answers "resource-exhausted" (HTTP 429, "Quota exceeded") when the project has used up
// a quota. Most often that is the free plan's daily limit, which starts again at midnight Pacific
// time; it can also be another limit (a spending cap, or too many requests at once), so the words
// never claim which one it was. Nothing the person asked for was applied by the try that got it.
//
// Which saves can receive it (Firestore web SDK 4.8.0, checked in its source):
//   - The four Past months transactions (Save, its Undo, Remove, its Undo): the SDK retries a
//     transaction on any code it does not count as permanent (resource-exhausted is one), up to
//     five tries, then fails the call with the last code. They say it (lib/pastMonths and
//     DataContext).
//   - Every other save goes through the SDK's write queue (writeBatch). The SDK never fails a
//     queued write with this code: it is not a permanent write error, so the write is kept and
//     sent again after its longest wait, and stays "Not sent yet" meanwhile. lib/offerWrite.js and
//     DataContext's report() still say it in these words, should it ever come.

export const LIMIT_CODE = 'resource-exhausted'
export const limitHit = (e) => e?.code === LIMIT_CODE

const PACIFIC = 'America/Los_Angeles'

// Pacific wall-clock parts, made once.
let pacificParts = null
const pacific = () => (pacificParts ??= new Intl.DateTimeFormat('en-US', { timeZone: PACIFIC, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }))

// The Pacific calendar date at `ms`: { y, m (1-12), d }.
function pacificDate(ms) {
  const parts = pacific().formatToParts(new Date(ms))
  const n = (type) => Number(parts.find((p) => p.type === type).value)
  return { y: n('year'), m: n('month'), d: n('day') }
}

// How far Pacific time is behind UTC at `ms`, in ms (8 h in winter, 7 h in summer).
function pacificBehind(ms) {
  const parts = pacific().formatToParts(new Date(ms))
  const n = (type) => Number(parts.find((p) => p.type === type).value)
  const wall = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'))
  return Math.round((Math.floor(ms / 1000) * 1000 - wall) / 60000) * 60000
}

/**
 * The first midnight in Pacific time after `now` (a Date or ms), as ms: the start of the Pacific
 * day after today's. The clocks change at 2 AM there, so a midnight is never skipped or doubled.
 */
export function nextPacificMidnight(now) {
  const { y, m, d } = pacificDate(+now)
  const wallMidnight = Date.UTC(y, m - 1, d + 1)  // tomorrow 00:00 as if Pacific were UTC
  const guess = wallMidnight + pacificBehind(wallMidnight)
  return wallMidnight + pacificBehind(guess)      // the offset that holds at that moment
}

// "today" or "tomorrow" on this phone's calendar, for an instant within a day of now.
function dayWord(at, now) {
  const a = new Date(at), b = new Date(+now)
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate() ? 'today' : 'tomorrow'
}

/**
 * When the free plan's daily limit starts again, in this phone's own time, as a sentence that
 * stays true when the limit reached was another one: "Most often that is the free plan's daily
 * limit, which starts again at midnight Pacific time: 3:00 AM tomorrow, your time."
 */
export function limitResetText(now = Date.now()) {
  const at = nextPacificMidnight(now)
  const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(at))
  return `Most often that is the free plan's daily limit, which starts again at midnight Pacific time: ${clock} ${dayWord(at, now)}, your time.`
}

/** The words for a queued change answered with the limit (see above: not expected to come). */
export const limitNotSaved = (what, now = Date.now()) =>
  `Not saved: ${what}. The database's usage limit was reached, so it is back as it was. ${limitResetText(now)} Try again after that.`
