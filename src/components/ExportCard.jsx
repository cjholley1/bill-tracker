import { useEffect, useRef, useState } from 'react'
import { collection, doc, onSnapshot, waitForPendingWrites } from 'firebase/firestore'
import { db } from '../firebase'
import { useData } from '../lib/DataContext'
import { watchLedger } from '../lib/heldLedger'
import { Card, Btn } from './ui'
import { BUILD_ID } from './buildInfo'
import { buildExport, describeExport } from '../lib/exportFile'
import { deliverFile } from '../lib/deliverFile'
import { saveTap, exportView } from '../lib/exportFlow'

const TONE = { ok: 'text-emerald-400', info: 'text-slate-200', warn: 'text-amber-300', bad: 'text-red-400' }

/**
 * "Export everything", the same two taps everywhere.
 *   Tap 1 makes the file from what the app holds (no network, no writes) and shows what
 *   is in it and anything not quite exact. Nothing has left the app yet.
 *   Tap 2 ("Save the file") hands the finished file to the phone from inside the tap:
 *   a download on Android and computers, the share sheet on iPhone.
 * What the phone reports is shown first and as it is; nothing says the file is saved
 * unless the phone took it.
 *
 * The card's own listeners (heldLedger.js) run only while it is on screen, that is while
 * More is open: they start when it appears and stop, dropping what they held, when it goes.
 */
export function ExportCard() {
  const { user, ready } = useData()
  const ledger = useRef(null)
  const uid = user?.uid
  useEffect(() => {
    if (!uid || !db) return
    const l = watchLedger({ db, uid, api: { collection, doc, onSnapshot, waitForPendingWrites } })
    ledger.current = l
    return () => { l.stop(); if (ledger.current === l) ledger.current = null }
  }, [uid])
  const [state, setState] = useState({ phase: 'idle' })
  const busy = useRef(false)
  const region = useRef(null)

  // The Undo bar floats over the lower part of the screen for a few seconds after a
  // tick, and the page may be scrolled anywhere. Put the result at the top of the screen,
  // where it is read first and the bar never reaches.
  useEffect(() => {
    if (state.phase === 'ready' || state.phase === 'done') region.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [state.phase])

  const prepare = async () => {
    if (busy.current) return
    busy.current = true
    setState({ phase: 'preparing' })
    try {
      if (!ledger.current) throw new Error('Not signed in.')
      const snap = await ledger.current.snapshot(uid)
      const built = buildExport({ ...snap, now: new Date(), build: BUILD_ID })
      setState({ phase: 'ready', built, info: describeExport(built) })
    } catch (e) {
      setState({ phase: 'failed', message: e?.message || 'Unknown problem.' })
    } finally {
      busy.current = false
    }
  }

  // Straight from the tap: nothing is awaited before the hand-off starts.
  const save = () => {
    if (busy.current || state.phase !== 'ready') return
    busy.current = true
    const { built, info } = state
    saveTap({
      built, deliver: deliverFile,
      onSaving: () => setState({ phase: 'saving', built, info }),
      onDone: (delivery) => { busy.current = false; setState({ phase: 'done', built, info, delivery }) },
    })
  }

  const view = exportView(state)
  const act = { prepare, save }
  return (
    <Card className="mt-4 p-4">
      <div className="mb-2 text-xs font-black uppercase tracking-widest text-slate-500">Back up</div>
      <p className="text-xs text-slate-400">
        One file with every bill, row, property and mission, and the three settings documents this app uses (plan,
        prefs, categories), made from what this phone already holds. It works without a signal and changes nothing in your data.
      </p>

      <div ref={region} className="mt-3 space-y-2 text-sm scroll-mt-4" data-testid="export-result">
        {view.lines.map((l, i) => {
          if (l.kind === 'status') return <p key={i} className={`font-bold ${TONE[l.tone]}`} role="status">{l.text}</p>
          if (l.kind === 'progress') return <p key={i} className="font-bold text-slate-300" role="status">{l.text}</p>
          if (l.kind === 'failure') return <p key={i} className="font-bold text-red-400" role="alert">{l.text}</p>
          if (l.kind === 'file') return <p key={i} className="text-slate-200"><span className="font-bold">{l.fileName}</span> holds {l.text}</p>
          if (l.kind === 'note') return <p key={i} className="text-xs text-slate-400">{l.text}</p>
          return <p key={i} className="rounded-lg bg-amber-400/10 px-3 py-2 text-xs font-bold text-amber-300" role="alert">⚠️ {l.text}</p>
        })}
        {view.button && (
          <Btn tone={view.button.action === 'save' ? 'primary' : 'dark'} className="w-full" disabled={view.button.action === 'prepare' && !ready} onClick={act[view.button.action]}>
            {view.button.label}
          </Btn>
        )}
      </div>
    </Card>
  )
}
