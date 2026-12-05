import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { onAuthStateChanged, signOut as fbSignOut } from 'firebase/auth'
import { collection, doc, onSnapshot, setDoc, updateDoc, writeBatch, deleteDoc, deleteField, getDocs, query, where } from 'firebase/firestore'
import { auth, db } from '../firebase'
import { monthKey, todayParts, cmpMonth, addMonths } from './dates'
import { occurrencesIn, planMonth, keptIds, withReadDays, advanceNextDue, instanceId, adhocInstanceId, isAdhoc, isIntervalFreq } from './frequency'
import { accountKindOf, midx } from './projections'
import { addOneOffWith } from './oneOff'
import { contributionKeys as contributionKeysOf, savingsCarry } from './savings'
import { configureCategories } from './status'
import { withCards } from './paidWith'
import { needsAmountList, gapMonths, serverMonthUnopened } from './calc'
import { writeSlots } from './offerWrite'
import { newRow, AHEAD_MONTHS, payAheadPlan } from './payAhead'
import { saveBalancesWith } from './balances'
import { signed, storedAmount, templateChanges, billRowPatch, dormantRemovable, amountFollowsTemplate, earlierFigures, autopayDue, oneOffRow, staleScheduleRows, scheduleChanged, planInstanceEdit, withoutId, missionSettlement, missionEditUndo } from './writeGuards'

const Ctx = createContext(null)
export const useData = () => useContext(Ctx)

export const DEFAULT_ENVELOPES = [
  { id: 'groceries', name: 'Groceries', pct: 30 },
  { id: 'gasoline', name: 'Gasoline', pct: 10 },
  { id: 'eating-out', name: 'Eating Out', pct: 10 },
  { id: 'entertainment', name: 'Entertainment', pct: 8 },
  { id: 'household', name: 'Household', pct: 7 },
  { id: 'personal', name: 'Personal Care', pct: 5 },
  { id: 'buffer', name: 'Buffer / Misc', pct: 10 },
]

// Firestore caps a batch at 500 writes.
const BATCH_LIMIT = 400
async function commitAll(ops) {
  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db)
    for (const op of ops.slice(i, i + BATCH_LIMIT)) op(batch)
    await batch.commit()
  }
}

export { signed }

// What to write to put fields back as they were. A field the document never
// had is removed again rather than stored as null.
const restoreOf = (obj, keys) =>
  Object.fromEntries(keys.map((k) => [k, obj[k] === undefined ? deleteField() : obj[k]]))

// The month rows as the Month screen's new writes see them (lib/offerWrite.js):
// one batch of row updates, one new row, one row deleted, and the marker that
// removes a field.
const rowStore = {
  update: (list) => commitAll(list.map(({ id, patch }) => (b) => b.update(doc(db, 'instances', id), patch))),
  set: (id, data) => setDoc(doc(db, 'instances', id), data),
  remove: (id) => deleteDoc(doc(db, 'instances', id)),
  deleted: () => deleteField(),
}

const sameMonth = (a, b) => !!a && !!b && a.year === b.year && a.month === b.month


export function DataProvider({ children }) {
  const [user, setUser] = useState(undefined) // undefined = still resolving
  const [templates, setTemplates] = useState(null)
  const [stored, setInstances] = useState(null) // the documents exactly as stored: every write starts from these
  const [properties, setProperties] = useState(null)
  const [missions, setMissions] = useState(null)
  const [plan, setPlan] = useState(null)
  const [prefs, setPrefs] = useState(null)
  const [categoryConfig, setCategoryConfig] = useState(undefined) // undefined = not loaded yet
  const [error, setError] = useState(null)
  const [undoAction, setUndoAction] = useState(null)
  const materializing = useRef(new Set())

  useEffect(() => {
    if (!auth) { setUser(null); return }
    return onAuthStateChanged(auth, (u) => setUser(u || null), (e) => setError(e))
  }, [])

  useEffect(() => {
    if (!user || !db) return
    setError(null)
    // Every listener gets an error handler. Without one a permission error (e.g.
    // an account missing from the Firestore rules allowlist) left the app stuck
    // on the splash screen forever with no explanation.
    const onErr = (label) => (e) => {
      console.error(`${label} listener failed`, e)
      setError({ label, code: e?.code, message: e?.message })
    }
    const subs = [
      onSnapshot(collection(db, 'templates'), (snap) => {
        setTemplates(snap.docs.map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)))
      }, onErr('templates')),
      onSnapshot(collection(db, 'instances'), (snap) => {
        setInstances(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      }, onErr('instances')),
      onSnapshot(collection(db, 'properties'), (snap) => {
        setProperties(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      }, onErr('properties')),
      onSnapshot(collection(db, 'missions'), (snap) => {
        setMissions(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      }, onErr('missions')),
      onSnapshot(doc(db, 'settings', 'plan'), (snap) => {
        setPlan(snap.exists() ? snap.data() : { envelopes: DEFAULT_ENVELOPES })
      }, onErr('plan')),
      onSnapshot(doc(db, 'settings', 'prefs'), (snap) => {
        setPrefs(snap.exists() ? snap.data() : { autoMarkAutopay: true })
      }, onErr('prefs')),
      // The household's own groups (names, icons, which are rentals). Private
      // data, so it is stored here and never written into the code.
      onSnapshot(doc(db, 'settings', 'categories'), (snap) => {
        setCategoryConfig(snap.exists() ? snap.data() : null)
      }, onErr('categories')),
    ]
    return () => subs.forEach((u) => u())
  }, [user])

  // Applied during render, before any view reads the lists. The signature
  // changes only when the stored groups do; App re-mounts its views on it.
  const categoriesLoaded = !!properties && categoryConfig !== undefined
  const categorySignature = useMemo(
    () => (categoriesLoaded ? configureCategories({ properties, config: categoryConfig }) : ''),
    [categoriesLoaded, properties, categoryConfig])

  // What the screens read. A row that only has day 1 because the engine used to
  // file day-less bills there reads as undated; the stored document is untouched.
  // A row of a bill paid with a card carries onCard (lib/paidWith.js), which is
  // never stored: every write starts from `stored`.
  const instances = useMemo(
    () => (stored && templates ? withCards(withReadDays(stored, templates), templates) : stored), [stored, templates])

  const ready = !!(user && templates && instances && properties && missions && plan && prefs && categoriesLoaded)

  const byId = useMemo(() => {
    const m = new Map()
    if (stored) for (const i of stored) m.set(i.id, i)
    return m
  }, [stored])

  const templateFor = useCallback(
    (key) => (templates || []).find((t) => t.key === key) || null, [templates])

  // Most recent real amount per bill, plus how many of the last 4 months it
  // actually appeared in -- the signal for "is this genuinely recurring?".
  const history = useMemo(() => {
    const m = new Map()
    if (!instances) return m
    const t = todayParts()
    const nowYm = t.y * 12 + t.m
    for (const i of instances) {
      if (!i.amount || i.isCredit) continue
      const ym = i.year * 12 + i.month
      if (ym > nowYm) continue // future rows are forecasts, not evidence
      const prev = m.get(i.templateKey) || { ym: 0, amount: 0, recent: new Set() }
      if (ym > prev.ym) { prev.ym = ym; prev.amount = i.amount }   // as recorded: a transfer's direction is part of it
      if (nowYm - ym <= 3) prev.recent.add(ym)
      m.set(i.templateKey, prev)
    }
    return m
  }, [instances])

  // What a new month's row should cost. Falls back to history ONLY when the bill
  // looks genuinely recurring -- many templates were imported at $0 from blank
  // future cells in the old spreadsheet (which is why Aug-Dec looked empty), but
  // reviving a one-off purchase or a stale paycheck every month would be worse
  // than leaving it blank. Anything left at 0 surfaces in "needs review".
  const effectiveAmount = useCallback((t) => {
    if (t.amount) return t.amount   // signed as stored; storedAmount() gives each row its sign
    if (t.frequency === 'oneoff' || t.frequency === 'manual') return 0
    const h = history.get(t.key)
    if (!h) return 0
    return h.recent.size >= 2 ? h.amount : 0
  }, [history])

  // Active bills the app can't fill in on its own -- shown to the user rather
  // than silently guessed at.
  // Display only: nothing writes from this list. See needsAmountList for what it skips.
  const needsReview = useMemo(() => {
    if (!templates) return []
    const t = todayParts()
    return needsAmountList(templates, {
      effectiveAmount, nowYm: t.y * 12 + t.m, lastYm: (key) => history.get(key)?.ym,
    })
  }, [templates, effectiveAmount, history])

  // What actually moved into savings in a given month: the transfer rows the
  // user ticked off, each in its direction (see lib/savings). Unticked ones are
  // not assumed to have gone through.
  const paidContribution = useMemo(() => savingsCarry(instances, templates), [instances, templates])

  // The bills you marked as your savings contribution: their payments into
  // savings are due, ticked and counted like bills.
  const contributionKeys = useMemo(() => contributionKeysOf(templates || []), [templates])

  // ---- materialize a month from active templates (idempotent, self-healing) ----
  const materializeMonth = useCallback(async (y, m) => {
    if (!ready) return
    const today = todayParts()
    if (cmpMonth(y, m, today.y, today.m) < 0) return          // never rewrite history
    if (y * 12 + m > today.y * 12 + today.m + AHEAD_MONTHS) return   // don't run away into the future
    const k = monthKey(y, m)
    if (materializing.current.has(k)) return
    materializing.current.add(k)
    try {
      const prev = addMonths(y, m, -1)
      const ops = []
      const wanted = new Set()
      const monthRows = stored.filter((i) => i.year === y && i.month === m)

      for (const t of templates) {
        if (!t.active) continue
        for (const id of keptIds(t, y, m)) wanted.add(id)
        // Which stored row is each occurrence (see planMonth): ids and days already
        // stored are kept, and an occurrence with no row gets an id nobody holds.
        for (const { occ, id, idSeq, row: existing } of planMonth(t, y, m, monthRows).slots) {
          wanted.add(id)
          wanted.add(instanceId(t.key, y, m, occ.seq))

          if (!existing) {
            if (byId.has(id)) continue // never write over a row that is there
            // Balances carry the previous month's value forward as their default,
            // and a savings account also picks up whatever was actually
            // transferred in. Both are presumptions, so they are stamped
            // `estimated` -- a presumed number and a recorded one must never
            // look identical on screen. Typing a real figure clears the stamp.
            let amount = effectiveAmount(t)
            let estimated = false
            if (t.type === 'Balance') {
              const prevInst = byId.get(instanceId(t.key, prev.y, prev.m))
              if (prevInst) {
                amount = prevInst.amount   // an overdrawn account stays overdrawn
                estimated = true
                if (accountKindOf(t) === 'savings') amount += paidContribution(prev.y, prev.m)
              } else if (amount) {
                estimated = true   // filled in from the bill's own figure: still a presumption
              }
            }
            ops.push((b) => b.set(doc(db, 'instances', id), newRow(t, y, m, occ, idSeq, amount, estimated)))
          } else if (
            // Heal placeholders: a row imported at $0 that the user has never
            // touched, where we now know a real amount. This is what left
            // Aug-Dec 2026 showing "no bills due".
            !existing.amount && !existing.paid && !existing.notes &&
            !existing.userOverride && effectiveAmount(t)
          ) {
            ops.push((b) => b.update(doc(db, 'instances', id), {
              amount: storedAmount(t.type, effectiveAmount(t)),
              dueDay: occ.day ?? existing.dueDay ?? null,
              healed: true,
              // A balance the app fills in was never recorded, so it carries the
              // estimate mark like any other presumed balance.
              ...(t.type === 'Balance' ? { estimated: true } : {}),
            }))
          } else if (
            // An every-two-weeks row that nobody has touched takes its date's day
            // (it sat a day early, had none, or the anchor moved). A paid, noted,
            // hand-set or typed-into row keeps the day it has, and so does a row
            // whose figure is no longer the bill's own.
            (t.frequency || 'monthly') === 'biweekly' && occ.day != null && existing.dueDay !== occ.day &&
            !existing.paid && !existing.notes && !existing.userOverride &&
            amountFollowsTemplate(existing, [signed(t.type, t.amount), signed(t.type, effectiveAmount(t))])
          ) {
            ops.push((b) => b.update(doc(db, 'instances', id), { dueDay: occ.day }))
          }
        }
      }

      // Drop scheduled rows in FUTURE months that the schedule no longer wants
      // (e.g. a bill switched from monthly to annual). Never touches the current
      // month, anything paid, anything with notes, or a hand-added one-off.
      if (cmpMonth(y, m, today.y, today.m) > 0) {
        for (const i of stored) {
          if (i.year !== y || i.month !== m) continue
          if (i.paid || i.notes || i.userOverride || isAdhoc(i.id)) continue
          // Never remove a row that has money in it unless this code put it
          // there. A hand-typed amount is the user's, even without an override
          // flag (rows entered before overrides were tracked don't carry one).
          if (i.amount && !i.healed) continue
          if (!wanted.has(i.id)) ops.push((b) => b.delete(doc(db, 'instances', i.id)))
        }
      }

      if (ops.length) await commitAll(ops)
    } finally {
      materializing.current.delete(k)
    }
  }, [ready, templates, stored, byId, effectiveAmount, paidContribution])

  // ---- back-fill months the app was never opened in ------------------------
  // A whole month with no rows at all, after the latest earlier month that has
  // some, gets its rows (unpaid; balances carried forward and marked estimated)
  // so history, the missed-bills banner and the forecasts see it. Only when one
  // to three months are missing, once per calendar month the app is open. Before writing, each month
  // is asked of the server: if that answer is not fresh, or any row is there, the
  // month is left alone.
  const backfillMonths = useCallback(async (months) => {
    const made = new Map() // rows written in this pass, so each month carries the one before
    const ops = []
    for (const { y, m } of months) {
      const snap = await getDocs(query(collection(db, 'instances'), where('year', '==', y), where('month', '==', m)))
      if (!serverMonthUnopened(snap)) continue
      const prev = addMonths(y, m, -1)
      for (const t of templates) {
        if (!t.active) continue
        for (const occ of occurrencesIn(t, y, m)) {
          const id = instanceId(t.key, y, m, occ.seq)
          let amount = effectiveAmount(t)
          let estimated = false
          if (t.type === 'Balance') {
            estimated = true // never recorded, so never presented as recorded
            const prevId = instanceId(t.key, prev.y, prev.m)
            const before = made.get(prevId) || byId.get(prevId)
            if (before) {
              amount = before.amount   // an overdrawn account stays overdrawn
              if (accountKindOf(t) === 'savings') amount += paidContribution(prev.y, prev.m)
            }
          }
          const data = newRow(t, y, m, occ, occ.seq, amount, estimated)
          made.set(id, data)
          ops.push((b) => b.set(doc(db, 'instances', id), data))
        }
      }
    }
    if (ops.length) await commitAll(ops)
  }, [templates, byId, effectiveAmount, paidContribution])

  const MAX_BACKFILL = 3
  const backfilledFor = useRef(null)
  useEffect(() => {
    if (!ready) return
    const t = todayParts()
    const k = `${t.y}-${t.m}`
    if (backfilledFor.current === k) return
    backfilledFor.current = k
    // A gap longer than a season is more likely a wrong clock than a break, and
    // rows written for it cannot be undone: leave it as it is.
    const months = gapMonths(stored, t)
    if (months.length && months.length <= MAX_BACKFILL) backfillMonths(months).catch((e) => console.error('back-fill failed', e))
  }, [ready, stored, backfillMonths])

  // ---- auto-mark autopay bills once their date passes ---------------------
  // This month's, and the month just ended's. Older months are left on purpose:
  // mass-marking history would erase the signal that something never actually
  // went through. They surface in the missed-bills banner instead.
  useEffect(() => {
    if (!ready || !prefs.autoMarkAutopay) return
    const t = todayParts()
    const due = autopayDue(instances, templates, contributionKeys, t)
    if (!due.length) return
    commitAll(due.map((i) => (b) => b.update(doc(db, 'instances', i.id), { paid: true })))
      .catch((e) => console.error('auto-mark failed', e))
  }, [ready, instances, prefs, templates, contributionKeys])

  // ---- resolve missions whose target month has gone by --------------------
  // A mission un-checks itself once its date passes, and settles to achieved or
  // lapsed by comparing the savings balance recorded at that date against the
  // target. Where no savings balance exists there is nothing to judge it on, so
  // it is left alone rather than guessed at.
  const savingsKeys = useMemo(
    () => new Set((templates || []).filter((t) => t.type === 'Balance' && accountKindOf(t) === 'savings')
      .map((t) => t.key)), [templates])

  const savingsAt = useCallback((y, m) => {
    if (!instances || !savingsKeys.size) return null
    const target = midx(y, m)
    let bestIdx = -Infinity, sums = new Map()
    for (const i of instances) {
      if (!savingsKeys.has(i.templateKey) || !i.amount) continue
      const ix = midx(i.year, i.month)
      if (ix > target) continue
      sums.set(ix, (sums.get(ix) || 0) + i.amount)
      if (ix > bestIdx) bestIdx = ix
    }
    return bestIdx === -Infinity ? null : sums.get(bestIdx)
  }, [instances, savingsKeys])

  useEffect(() => {
    if (!ready) return
    const t = todayParts()
    const ops = []
    for (const g of missions) {
      const settle = missionSettlement(g, t, savingsAt, Date.now())
      if (settle) ops.push((b) => b.update(doc(db, 'missions', g.id), settle))
    }
    if (ops.length) commitAll(ops).catch((e) => console.error('mission resolve failed', e))
  }, [ready, missions, savingsAt])

  // ---------------------------------------------------------------- actions
  const clearUndo = useCallback(() => setUndoAction(null), [])
  // A failed change, said on screen (components/WriteNotice) until dismissed;
  // retireUndo retires one action's Undo only; offer offers a change's Undo
  // without waiting for the server (all in lib/offerWrite.js, tested there).
  const [notice, setNotice] = useState(null)
  const { retireUndo, dismissNotice, offer } = useMemo(() => writeSlots(setUndoAction, setNotice), [])
  // userOverride records that a human decided an amount, due day or paid mark,
  // so the autopay sweeper and template edits never fight the user. Undo puts
  // back both the paid mark and the flag as they were.
  // What a paid tick did to an interval bill's nextDue, by row, for this session:
  // { after: the nextDue it wrote, back: the exact way to put the old one back }.
  // Un-ticking the same row restores from here. Nothing about it is stored.
  const tickLog = useRef(new Map())

  // The nextDue change that marking a row paid or unpaid carries, with its exact
  // inverse, or null. Ticking only moves nextDue forward. Un-ticking puts back
  // what this session's tick wrote, and only while nextDue is still that.
  const moveNextDue = useCallback((inst, paid) => {
    const t = templateFor(inst.templateKey)
    if (!t || !isIntervalFreq(t.frequency)) return null
    let patch = null
    if (paid) {
      const to = advanceNextDue(t, inst.year, inst.month)
      if (to) patch = { nextDue: to }
    } else {
      const e = tickLog.current.get(inst.id)
      if (e && sameMonth(t.nextDue, e.after)) patch = e.back
    }
    return patch ? { t, patch, back: restoreOf(t, ['nextDue']) } : null
  }, [templateFor])

  // Writes a row's change together with its bill's nextDue change in one batch,
  // and returns the undo that reverses both.
  const writeWithMove = useCallback(async (inst, rowPatch, rowBack, paid, move) => {
    await commitAll([
      (b) => b.update(doc(db, 'instances', inst.id), rowPatch),
      (b) => b.update(doc(db, 'templates', move.t.id), move.patch),
    ])
    if (paid) tickLog.current.set(inst.id, { after: move.patch.nextDue, back: move.back })
    else tickLog.current.delete(inst.id)
    return async () => {
      await commitAll([
        (b) => b.update(doc(db, 'instances', inst.id), rowBack),
        (b) => b.update(doc(db, 'templates', move.t.id), move.back),
      ])
      if (paid) tickLog.current.delete(inst.id)
      else tickLog.current.set(inst.id, { after: move.t.nextDue, back: move.patch })
    }
  }, [])

  const setPaid = useCallback(async (inst, paid) => {
    const label = `${paid ? 'Marked paid' : 'Marked unpaid'}: ${inst.name}`
    const rowBack = restoreOf(inst, ['paid', 'userOverride'])
    // Interval bills advance their own schedule: record this payment and the
    // next occurrence moves forward by the interval.
    const move = moveNextDue(inst, paid)
    if (!move) {
      await updateDoc(doc(db, 'instances', inst.id), { paid, userOverride: true })
      tickLog.current.delete(inst.id)
      setUndoAction({ label, at: Date.now(), undo: () => updateDoc(doc(db, 'instances', inst.id), rowBack) })
      return
    }
    const undo = await writeWithMove(inst, { paid, userOverride: true }, rowBack, paid, move)
    setUndoAction({ label, at: Date.now(), undo })
  }, [moveNextDue, writeWithMove])

  // Pays bill t ahead for months nobody has opened (each {y, m}): writes the
  // rows opening those months would write, ticked, in one batch with the next
  // due date the ticks move (lib/payAhead). A row already there is never
  // written over. Undo removes the rows again and puts the date back.
  const payAhead = useCallback(async (t, months) => {
    const plan = payAheadPlan(t, months, stored, effectiveAmount(t), todayParts())
    if (!plan.rows.length) return 0
    const back = restoreOf(t, ['nextDue'])
    const ops = plan.rows.map(({ id, data }) => (b) => b.set(doc(db, 'instances', id), data))
    if (plan.nextDue) ops.push((b) => b.update(doc(db, 'templates', t.id), { nextDue: plan.nextDue }))
    await commitAll(ops)
    // As a tick does, each tick that moved the date can put it back when un-ticked.
    let before = t.nextDue
    for (const r of plan.rows) {
      if (r.nextDue) tickLog.current.set(r.id, { after: r.nextDue, back: { nextDue: before ?? deleteField() } })
      if (r.nextDue) before = r.nextDue
    }
    const n = plan.rows.length
    setUndoAction({
      label: `Paid ahead: ${t.name}${n > 1 ? ` (${n})` : ''}`,
      at: Date.now(),
      undo: async () => {
        const undoOps = plan.rows.map(({ id }) => (b) => b.delete(doc(db, 'instances', id)))
        if (plan.nextDue) undoOps.push((b) => b.update(doc(db, 'templates', t.id), back))
        await commitAll(undoOps)
        for (const r of plan.rows) tickLog.current.delete(r.id)
      },
    })
    return n
  }, [stored, effectiveAmount])

  const updateInstance = useCallback(async (inst, fields) => {
    // Only what differs is written; a save with nothing different writes nothing.
    // The override flag is set only when an amount, due day or paid mark changed.
    const next = planInstanceEdit(inst, fields)
    if (!Object.keys(next).length) return
    // What a field held is what the document stores, not how the row reads.
    const before = restoreOf(byId.get(inst.id) || inst, Object.keys(next))
    // The sheet's Paid toggle moves an interval bill's nextDue like a tap does.
    const move = 'paid' in next ? moveNextDue(inst, next.paid) : null
    if (!move) {
      if ('paid' in next) tickLog.current.delete(inst.id)
      await updateDoc(doc(db, 'instances', inst.id), next)
      setUndoAction({
        label: `Edited ${inst.name}`,
        at: Date.now(),
        undo: () => updateDoc(doc(db, 'instances', inst.id), before),
      })
      return
    }
    const undo = await writeWithMove(inst, next, before, next.paid, move)
    setUndoAction({ label: `Edited ${inst.name}`, at: Date.now(), undo })
  }, [byId, moveNextDue, writeWithMove])

  // A one-off entry against a bill in a specific month: an extra charge, or a
  // credit (negative expense) like an insurance refund.
  const addAdhoc = useCallback(async (t, y, m, entry) => {
    const stamp = `${y}${m}${Math.floor(Math.random() * 1e6)}`
    const id = adhocInstanceId(t.key, y, m, stamp)
    await setDoc(doc(db, 'instances', id), oneOffRow(t, y, m, entry))
    setUndoAction({ label: `Added one-off: ${t.name}`, at: Date.now(), undo: () => deleteDoc(doc(db, 'instances', id)) })
    return id
  }, [])

  // The month's balances, saved from one sheet: every row's change in one
  // batch, with one Undo that puts each field back exactly as stored. It hands
  // the write to the database and returns its promise without waiting for the
  // server, so the sheet closes and Undo is offered at once; if the server
  // refuses it, the Undo goes and the screen says so (lib/offerWrite.js).
  // `writes` are [{ id, patch }] from planBalancesSave.
  const saveBalances = useCallback((writes) => offer(saveBalancesWith(rowStore, byId, writes),
    'The balances were not saved: the server refused them. They are as they were.',
    'The balances were not saved: it went wrong on this phone before they were sent. They are as they were.'), [byId, offer])

  const activeIntent = useRef(new Map())
  const saveTemplate = useCallback(async (t, fields) => {
    const today = todayParts()
    // Only submit fields that actually changed. The old code always wrote the
    // whole form, so flipping one toggle silently reset every per-month amount
    // the user had typed for the rest of the year. The amount is compared as it
    // would be stored (expenses are negative; the form shows it without a sign).
    const changed = templateChanges(t, fields)
    if (!Object.keys(changed).length) return
    // The newest live/dormant choice for this bill. A slower earlier call checks
    // it before deleting anything, so a quick second tap wins.
    if ('active' in changed) activeIntent.current.set(t.id, !!changed.active)
    // Whatever toast is up belongs to an earlier action; this one sets its own
    // (going dormant) or has no undo.
    clearUndo()

    // Back to the bank removes the mark, so the bill's document is exactly as it
    // was before it was marked. No month row is written for a mark: rows are read
    // through it (lib/paidWith.js), and billRowPatch passes none of it on.
    await updateDoc(doc(db, 'templates', t.id),
      'paidWith' in changed && !changed.paidWith ? { ...changed, paidWith: deleteField() } : changed)

    const ops = []
    const affected = stored.filter((i) =>
      i.templateKey === t.key && !i.paid && !isAdhoc(i.id) &&
      cmpMonth(i.year, i.month, today.y, today.m) >= 0)

    // The figures the app itself could have put in a row of this bill: the
    // template's own, its history-based one, and (only when the template has no
    // figure, so rows were filled from history) any earlier month's actual.
    const pastRows = t.amount ? [] : stored.filter((i) =>
      i.templateKey === t.key && cmpMonth(i.year, i.month, today.y, today.m) <= 0)
    const appFigures = (i) => [signed(t.type, t.amount), signed(t.type, effectiveAmount(t)), ...earlierFigures(i, pastRows)]

    if (changed.active === false) {
      if (activeIntent.current.get(t.id) !== false) return // made live again meanwhile
      // Going dormant: clear the unpaid FUTURE rows the app itself would put
      // back, leave the current month alone, and keep any row that carries
      // something the user entered. The removed rows are kept for Undo.
      const removed = []
      let kept = 0
      for (const i of affected) {
        if (cmpMonth(i.year, i.month, today.y, today.m) <= 0) continue
        if (dormantRemovable(i, 'amount' in changed ? [...appFigures(i), changed.amount] : appFigures(i))) {
          removed.push(i)
          ops.push((b) => b.delete(doc(db, 'instances', i.id)))
        } else kept++
      }
      if (ops.length) await commitAll(ops)
      if (activeIntent.current.get(t.id) !== false) {
        // Made live again while the delete was in flight: put the rows back
        // exactly, and leave no "made dormant" toast on a live bill.
        if (removed.length) await commitAll(removed.map((i) => (b) => b.set(doc(db, 'instances', i.id), withoutId(i))))
        return
      }
      setUndoAction({
        label: `Made dormant: ${t.name}${kept ? ` (kept ${kept} edited)` : ''}`,
        at: Date.now(),
        undo: () => commitAll([
          ...removed.map((i) => (b) => b.set(doc(db, 'instances', i.id), withoutId(i))),
          (b) => b.update(doc(db, 'templates', t.id), restoreOf(t, Object.keys(changed))),
        ]),
      })
      return
    } else {
      // A schedule change takes away the future rows the new schedule no longer
      // wants, but only those the app filled in itself (same rule as going
      // dormant). A row with the owner's figure, a note, a paid mark or an
      // override stays. The current month is never touched.
      const stale = scheduleChanged(t, changed)
        ? staleScheduleRows({ ...t, ...changed }, stored, today,
          (i) => ('amount' in changed ? [...appFigures(i), changed.amount] : appFigures(i)))
        : { removable: [], kept: 0 }
      const gone = new Set(stale.removable.map((i) => i.id))
      const patched = []
      for (const i of stale.removable) ops.push((b) => b.delete(doc(db, 'instances', i.id)))
      for (const i of affected) {
        if (gone.has(i.id)) continue
        const patch = billRowPatch(t, changed, i, appFigures(i))
        if (Object.keys(patch).length) {
          ops.push((b) => b.update(doc(db, 'instances', i.id), patch))
          patched.push([i, patch])
        }
      }
      if (ops.length) await commitAll(ops)
      if (stale.removable.length) {
        const n = stale.removable.length
        setUndoAction({
          label: `Saved ${t.name}: removed ${n} future ${n === 1 ? 'row' : 'rows'} it no longer applies to${stale.kept ? ` (kept ${stale.kept} edited)` : ''}`,
          at: Date.now(),
          undo: async () => {
            // Rows the new schedule made since the save (this month's extra dates)
            // go too, when the app filled them in and nobody has touched them.
            const had = new Set(stored.filter((i) => i.templateKey === t.key).map((i) => i.id))
            const now = await getDocs(query(collection(db, 'instances'), where('templateKey', '==', t.key)))
            const added = now.docs.map((d) => ({ id: d.id, ...d.data() }))
              .filter((i) => !had.has(i.id) && dormantRemovable(i, [...appFigures(i), ...('amount' in changed ? [changed.amount] : [])]))
            return commitAll([
              ...added.map((i) => (b) => b.delete(doc(db, 'instances', i.id))),
              ...stale.removable.map((i) => (b) => b.set(doc(db, 'instances', i.id), withoutId(i))),
              ...patched.map(([i, patch]) => (b) => b.update(doc(db, 'instances', i.id), restoreOf(i, Object.keys(patch)))),
              (b) => b.update(doc(db, 'templates', t.id), restoreOf(t, Object.keys(changed))),
            ])
          },
        })
      }
      return
    }
    if (ops.length) await commitAll(ops)
  }, [stored, effectiveAmount, clearUndo])

  const addTemplate = useCallback(async (fields) => {
    clearUndo()
    let key = fields.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 56)
    if (templates.some((t) => t.key === key)) key = `${key}-${Math.floor(Math.random() * 1e4)}`
    const maxSort = Math.max(0, ...templates.map((t) => t.sortOrder ?? 0))
    const type = fields.type || 'Expense'
    await setDoc(doc(db, 'templates', key), {
      key, active: true, autopay: false, notes: '', dueLabel: '', dueDay: null,
      frequency: 'monthly', nextDue: null, anchorDate: null, dueDay2: null,
      sortOrder: maxSort + 1, ...fields, amount: storedAmount(type, fields.amount ?? 0),
    })
    return key
  }, [templates, clearUndo])

  const setDormant = useCallback((t, dormant) => saveTemplate(t, { active: !dormant }), [saveTemplate])

  // --------------------------------------------------------------- missions
  // The three mission writes below hand the write to the database and return
  // its promise without waiting for the server: the sheet closes on that, so a
  // slow or offline phone does not leave it open. The Undo toast is offered at
  // once; Firestore applies an undo after the write it undoes.
  const addMission = useCallback((fields) => {
    const id = `m${Date.now()}${Math.floor(Math.random() * 1e4)}`
    const write = setDoc(doc(db, 'missions', id), {
      description: '', targetAmount: 0, targetDate: null, checked: true,
      status: 'active', createdAt: Date.now(), resolvedAt: null, ...fields,
    })
    setUndoAction({ label: `Added: ${fields.description || 'mission'}`, at: Date.now(),
      undo: () => deleteDoc(doc(db, 'missions', id)) })
    return write.then(() => id)
  }, [])

  const saveMission = useCallback((g, fields) => {
    // Putting back what was there: a field the mission never had is removed
    // again, not stored as null. When the edit leaves a ticked mission dated in
    // the past, the effect above settles it a moment later; the Undo covers what
    // it writes too (checked, status, resolvedAt), and a tick that will be
    // settled at once offers Undo because there is no tick box left to tap.
    const { offer, keys } = missionEditUndo(g, fields, todayParts(), savingsAt)
    const before = restoreOf(g, keys)
    const write = updateDoc(doc(db, 'missions', g.id), fields)
    if (offer) {
      setUndoAction({ label: `Edited ${g.description}`, at: Date.now(),
        undo: () => updateDoc(doc(db, 'missions', g.id), before) })
    } else {
      clearUndo() // a tick undoes itself; a bar left up would belong to something else
    }
    return write
  }, [clearUndo, savingsAt])

  // Delete is for mistakes. An achieved mission archives instead -- the record
  // of what actually got done is the payoff for the whole screen.
  const deleteMission = useCallback((g) => {
    const write = deleteDoc(doc(db, 'missions', g.id))
    setUndoAction({ label: `Deleted ${g.description}`, at: Date.now(),
      undo: () => setDoc(doc(db, 'missions', g.id), withoutId(g)) })
    return write
  }, [])

  // These writes have no undo of their own. They retire any toast still up so
  // its Undo cannot be mistaken for this change.
  const saveProperty = useCallback((id, fields) => {
    clearUndo()
    return setDoc(doc(db, 'properties', id), fields, { merge: true })
  }, [clearUndo])
  const savePlan = useCallback((fields) => {
    clearUndo()
    return setDoc(doc(db, 'settings', 'plan'), fields, { merge: true })
  }, [clearUndo])
  const savePrefs = useCallback((fields) => {
    clearUndo()
    return setDoc(doc(db, 'settings', 'prefs'), fields, { merge: true })
  }, [clearUndo])
  const deleteInstance = useCallback(async (inst) => {
    const doc0 = byId.get(inst.id) || inst // the stored document, so Undo puts back exactly that
    await deleteDoc(doc(db, 'instances', inst.id))
    setUndoAction({ label: `Deleted: ${inst.name}`, at: Date.now(),
      undo: () => setDoc(doc(db, 'instances', inst.id), withoutId(doc0)) })
  }, [byId])

  // A one-off row that belongs to no bill, from the Month + button. `data` is
  // planOneOff's; `id` is made once per sheet opening, so a second tap can only
  // write the same document again, never a second one. It does not wait for
  // the server: the sheet closes and Undo (which deletes the row) is offered at
  // once; if the server refuses it, the Undo goes and the screen says so
  // (lib/offerWrite.js). Returns the write's promise.
  const addOneOff = useCallback((id, data) => offer(addOneOffWith(rowStore, byId, id, data),
    `${data.name} was not added: the server refused it.`,
    `${data.name} was not added: it went wrong on this phone before it was sent.`), [byId, offer])

  const signOut = () => fbSignOut(auth)

  const value = useMemo(() => ({
    addOneOff,
    user, ready, error,
    templates: templates || [], instances: instances || [], properties: properties || [],
    missions: missions || [], plan, prefs, templateFor, needsReview, categorySignature,
    notice, dismissNotice, retireUndo,
    materializeMonth, setPaid, updateInstance, addAdhoc, saveTemplate, addTemplate,
    setDormant, saveProperty, savePlan, savePrefs, deleteInstance, signOut,
    addMission, saveMission, deleteMission, effectiveAmount, contributionKeys,
    undoAction, clearUndo,
    saveBalances, payAhead,
  }), [effectiveAmount, contributionKeys, user, ready, error, templates, instances, properties, missions, plan, prefs, categorySignature,
    notice, dismissNotice, retireUndo,
    materializeMonth, setPaid, updateInstance, addAdhoc, saveTemplate, addTemplate,
    addOneOff,
    setDormant, templateFor, needsReview, addMission, saveMission, deleteMission,
    undoAction, clearUndo,
    saveBalances, payAhead])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
