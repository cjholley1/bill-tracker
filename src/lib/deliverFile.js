// Hands a finished file to the phone, and says truthfully what happened.
//
// What the platforms document (see the report that came with this change):
//  - Android Chrome, installed (the owner's phone): Chrome's Web Share API only
//    shares files whose extension is on a short list, and .json is not on it
//    (Chromium FILE_TYPES.md and the Android ShareServiceImpl.java), so a share
//    would be refused. A download link is the path: the file goes to Downloads.
//  - iPhone, installed from Safari ("Add to Home Screen"): a plain download link
//    is unreliable there (WebKit bugs 209407 and 290847), so the only path is the
//    Web Share API with a file. WebKit resolves share() only when the user
//    completed the share and rejects with AbortError when they cancelled; it
//    requires a fresh tap (transient activation), so this must be called straight
//    from the tap handler, with the file already built.
//  - Desktop: a download link.
//
// Nothing here can know that a file arrived where the owner wanted it. The results
// are worded to say what the phone reported, no more:
//   shared            the share sheet reported the share as completed (iPhone only)
//   download-started  the phone was asked to download it (no completion signal exists)
//   cancelled         the owner closed the share sheet
//   refused           the phone would not take it ({ reason })

export const isIos = (nav) =>
  /iPad|iPhone|iPod/.test(nav?.userAgent || '') || (nav?.platform === 'MacIntel' && nav?.maxTouchPoints > 1)

const reasonOf = (e) => {
  const name = e?.name && e.name !== 'Error' ? `${e.name}: ` : ''
  return `${name}${e?.message || 'no reason given'}`.slice(0, 160)
}

// A File the phone says it can share, or null. Tries the true type first, then
// plain text with the same name, in case the platform only lists text types.
function shareableFile(nav, env, text, fileName) {
  const FileCtor = env.File ?? globalThis.File
  if (typeof nav?.share !== 'function' || typeof nav?.canShare !== 'function' || typeof FileCtor !== 'function') return null
  for (const type of ['application/json', 'text/plain']) {
    try {
      const f = new FileCtor([text], fileName, { type })
      if (nav.canShare({ files: [f] })) return f
    } catch { /* try the next type */ }
  }
  return null
}

function startDownload(env, text, fileName) {
  const doc = env.document ?? globalThis.document
  const URLApi = env.URL ?? globalThis.URL
  const BlobCtor = env.Blob ?? globalThis.Blob
  let url = null
  try {
    url = URLApi.createObjectURL(new BlobCtor([text], { type: 'application/json' }))
    const a = doc.createElement('a')
    a.href = url
    a.download = fileName
    a.rel = 'noopener'
    a.style.display = 'none'
    doc.body.appendChild(a)
    a.click()
    a.remove()
    // Let the phone read it first, then give the memory back.
    ;(env.setTimeout ?? globalThis.setTimeout)(() => URLApi.revokeObjectURL(url), 60_000)
    return { outcome: 'download-started' }
  } catch (e) {
    if (url) { try { URLApi.revokeObjectURL(url) } catch { /* nothing more to do */ } }
    return { outcome: 'refused', reason: reasonOf(e) }
  }
}

/**
 * Call this directly from the tap handler (no await before it): the share sheet
 * needs the tap that is still fresh. Always resolves to { outcome, reason? }.
 */
export function deliverFile({ text, fileName, env = {} }) {
  const nav = env.navigator ?? globalThis.navigator
  const ios = isIos(nav)
  const file = ios ? shareableFile(nav, env, text, fileName) : null

  if (file) {
    let shared
    try { shared = Promise.resolve(nav.share({ files: [file] })) } catch (e) { shared = Promise.reject(e) }
    return shared.then(
      () => ({ outcome: 'shared' }),
      (e) => {
        if (e?.name === 'AbortError') return { outcome: 'cancelled' }
        // No second way: a download link can leave an installed iPhone app stuck.
        return { outcome: 'refused', reason: reasonOf(e) }
      },
    )
  }
  if (ios) {
    return Promise.resolve({ outcome: 'refused', reason: 'this iPhone cannot hand a file over from the installed app; it needs iOS 15 or later' })
  }
  return Promise.resolve(startDownload(env, text, fileName))
}
