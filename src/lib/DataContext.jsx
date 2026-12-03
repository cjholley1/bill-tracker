import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { onAuthStateChanged, signOut as fbSignOut } from 'firebase/auth'
import { collection, doc, onSnapshot, setDoc, updateDoc, writeBatch, deleteDoc } from 'firebase/firestore'
import { auth, db } from '../firebase'
import { monthKey, todayParts, cmpMonth, addMonths } from './dates'
import { occurrencesIn, advanceNextDue, instanceId, adhocInstanceId, isAdhoc, isIntervalFreq } from './frequency'
import { accountKindOf, isContribution, midx } from './projections'
import { configureCategories } from './status'
import { needsAmountList } from './calc'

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

// Expenses are stored negative, income/balances positive. Enforced at every
// write so a single bad row can never flip a month's net again.
export function signed(type, amount) {
  const n = Number(amount) || 0
  if (type === 'Expense') return -Math.abs(n)
  if (type === 'Income' || type === 'Balance') return Math.abs(n)
  return n // Transfer may legitimately be either direction
}

export function DataProvider({ children }) {
  const [user, setUser] = useState(undefined) // undefined = still resolving
  const [templates, setTemplates] = useState(null)
  const [instances, setInstances] = useState(null)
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

  const ready = !!(user && templates && instances && properties && missions && plan && prefs && categoriesLoaded)

  const byId = useMemo(() => {
    const m = new Map()
    if (instances) for (const i of instances) m.set(i.id, i)
    return m
  }, [instances])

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
      if (ym > prev.ym) { prev.ym = ym; prev.amount = Math.abs(i.amount) }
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
    if (t.amount) return Math.abs(t.amount)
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

  // What actually landed in savings in a given month: the contribution rows the
  // user ticked off. Unticked ones are not assumed to have gone through.
  const contributionKeys = useMemo(
    () => new Set((templates || []).filter(isContribution).map((t) => t.key)), [templates])

  const paidContribution = useCallback((y, m) => {
    if (!instances) return 0
    let sum = 0
    for (const i of instances) {
      if (i.year !== y || i.month !== m || !i.paid) continue
      if (!contributionKeys.has(i.templateKey)) continue
      sum += Math.abs(i.amount || 0)
    }
    return sum
  }, [instances, contributionKeys])

  // ---- materialize a month from active templates (idempotent, self-healing) ----
  const materializeMonth = useCallback(async (y, m) => {
    if (!ready) return
    const today = todayParts()
    if (cmpMonth(y, m, today.y, today.m) < 0) return          // never rewrite history
    if (y * 12 + m > today.y * 12 + today.m + 18) return       // don't run away into the future
    const k = monthKey(y, m)
    if (materializing.current.has(k)) return
    materializing.current.add(k)
    try {
      const prev = addMonths(y, m, -1)
      const ops = []
      const wanted = new Set()

      for (const t of templates) {
        if (!t.active) continue
        for (const occ of occurrencesIn(t, y, m)) {
          const id = instanceId(t.key, y, m, occ.seq)
          wanted.add(id)
          const existing = byId.get(id)

          if (!existing) {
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
                amount = Math.abs(prevInst.amount)
                estimated = true
                if (accountKindOf(t) === 'savings') amount += paidContribution(prev.y, prev.m)
              }
            }
            ops.push((b) => b.set(doc(db, 'instances', id), {
              templateKey: t.key, year: y, month: m, seq: occ.seq,
              name: t.name, category: t.category, type: t.type,
              dueDay: occ.day ?? null, dueLabel: t.dueLabel || '',
              amount: signed(t.type, amount), autopay: !!t.autopay,
              paid: false, userOverride: false, notes: '', estimated,
            }))
          } else if (
            // Heal placeholders: a row imported at $0 that the user has never
            // touched, where we now know a real amount. This is what left
            // Aug-Dec 2026 showing "no bills due".
            !existing.amount && !existing.paid && !existing.notes &&
            !existing.userOverride && effectiveAmount(t)
          ) {
            ops.push((b) => b.update(doc(db, 'instances', id), {
              amount: signed(t.type, effectiveAmount(t)),
              dueDay: occ.day ?? existing.dueDay ?? null,
              healed: true,
            }))
          }
        }
      }

      // Drop scheduled rows in FUTURE months that the schedule no longer wants
      // (e.g. a bill switched from monthly to annual). Never touches the current
      // month, anything paid, anything with notes, or a hand-added one-off.
      if (cmpMonth(y, m, today.y, today.m) > 0) {
        for (const i of instances) {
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
  }, [ready, templates, instances, byId, effectiveAmount, paidContribution])

  // ---- auto-mark autopay bills once their date passes (current month only) ----
  // Scoped to the current month on purpose: mass-marking history would erase the
  // signal that something never actually went through. Past months surface in
  // the missed-bills banner instead.
  useEffect(() => {
    if (!ready || !prefs.autoMarkAutopay) return
    const t = todayParts()
    const due = instances.filter((i) =>
      i.year === t.y && i.month === t.m && i.type === 'Expense' &&
      i.autopay && !i.paid && !i.userOverride &&      // <-- respects a manual un-pay
      i.dueDay != null && i.dueDay < t.day && i.amount)
    if (!due.length) return
    commitAll(due.map((i) => (b) => b.update(doc(db, 'instances', i.id), { paid: true })))
      .catch((e) => console.error('auto-mark failed', e))
  }, [ready, instances, prefs])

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
      sums.set(ix, (sums.get(ix) || 0) + Math.abs(i.amount))
      if (ix > bestIdx) bestIdx = ix
    }
    return bestIdx === -Infinity ? null : sums.get(bestIdx)
  }, [instances, savingsKeys])

  useEffect(() => {
    if (!ready) return
    const t = todayParts()
    const now = midx(t.y, t.m)
    const due = missions.filter((g) =>
      g.checked && g.status === 'active' && g.targetDate && midx(g.targetDate.year, g.targetDate.month) < now)
    if (!due.length) return
    const ops = []
    for (const g of due) {
      const bal = savingsAt(g.targetDate.year, g.targetDate.month)
      if (bal == null) continue
      ops.push((b) => b.update(doc(db, 'missions', g.id), {
        checked: false,
        status: bal >= g.targetAmount ? 'achieved' : 'lapsed',
        resolvedAt: Date.now(),
      }))
    }
    if (ops.length) commitAll(ops).catch((e) => console.error('mission resolve failed', e))
  }, [ready, missions, savingsAt])

  // ---------------------------------------------------------------- actions
  // userOverride records that a human made this decision, so the autopay
  // sweeper never fights the user by flipping it straight back.
  const setPaid = useCallback(async (inst, paid) => {
    await updateDoc(doc(db, 'instances', inst.id), { paid, userOverride: true })
    setUndoAction({
      label: `${paid ? 'Marked paid' : 'Marked unpaid'}: ${inst.name}`,
      at: Date.now(),
      undo: () => updateDoc(doc(db, 'instances', inst.id), { paid: !paid, userOverride: true }),
    })
    // Interval bills advance their own schedule: record this payment and the
    // next occurrence moves forward by the interval.
    const t = templateFor(inst.templateKey)
    if (paid && t && isIntervalFreq(t.frequency)) {
      const next = advanceNextDue(t, inst.year, inst.month)
      if (next) await updateDoc(doc(db, 'templates', t.id), { nextDue: next })
    }
  }, [templateFor])

  const updateInstance = useCallback(async (inst, fields) => {
    const next = { ...fields, userOverride: true }
    // A figure the user typed is recorded, not presumed -- drop the estimate mark.
    if ('amount' in fields) { next.amount = signed(inst.type, fields.amount); next.estimated = false }
    const before = Object.fromEntries(Object.keys(next).map((k) => [k, inst[k] ?? null]))
    await updateDoc(doc(db, 'instances', inst.id), next)
    setUndoAction({
      label: `Edited ${inst.name}`,
      at: Date.now(),
      undo: () => updateDoc(doc(db, 'instances', inst.id), before),
    })
  }, [])

  // A one-off entry against a bill in a specific month: an extra charge, or a
  // credit (negative expense) like an insurance refund.
  const addAdhoc = useCallback(async (t, y, m, { amount, dueDay, notes, isCredit }) => {
    const stamp = `${y}${m}${Math.floor(Math.random() * 1e6)}`
    const id = adhocInstanceId(t.key, y, m, stamp)
    const amt = isCredit ? Math.abs(amount) : signed(t.type, amount)
    await setDoc(doc(db, 'instances', id), {
      templateKey: t.key, year: y, month: m, seq: 99,
      name: t.name, category: t.category, type: t.type,
      dueDay: dueDay ?? null, dueLabel: '', amount: amt,
      autopay: false, paid: false, userOverride: true, adhoc: true,
      isCredit: !!isCredit, notes: notes || '',
    })
    setUndoAction({ label: `Added one-off: ${t.name}`, at: Date.now(), undo: () => deleteDoc(doc(db, 'instances', id)) })
    return id
  }, [])

  const saveTemplate = useCallback(async (t, fields) => {
    const today = todayParts()
    // Only submit fields that actually changed. The old code always wrote the
    // whole form, so flipping one toggle silently reset every per-month amount
    // the user had typed for the rest of the year.
    const changed = Object.fromEntries(
      Object.entries(fields).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(t[k] ?? null)))
    if (!Object.keys(changed).length) return
    if ('amount' in changed) changed.amount = signed(changed.type || t.type, changed.amount)

    await updateDoc(doc(db, 'templates', t.id), changed)

    const ops = []
    const affected = instances.filter((i) =>
      i.templateKey === t.key && !i.paid && !isAdhoc(i.id) &&
      cmpMonth(i.year, i.month, today.y, today.m) >= 0)

    if (changed.active === false) {
      // Going dormant: clear unpaid FUTURE rows, leave the current month alone.
      for (const i of affected) {
        if (cmpMonth(i.year, i.month, today.y, today.m) > 0) ops.push((b) => b.delete(doc(db, 'instances', i.id)))
      }
    } else {
      const propagate = {}
      for (const f of ['name', 'category', 'type', 'dueLabel', 'autopay']) {
        if (f in changed) propagate[f] = changed[f]
      }
      for (const i of affected) {
        const patch = { ...propagate }
        // An amount the user typed for a specific month is theirs -- a template
        // edit must never overwrite it.
        if ('amount' in changed && !i.userOverride) patch.amount = signed(changed.type || t.type, changed.amount)
        if ('dueDay' in changed && !i.userOverride) patch.dueDay = changed.dueDay
        if (Object.keys(patch).length) ops.push((b) => b.update(doc(db, 'instances', i.id), patch))
      }
    }
    if (ops.length) await commitAll(ops)
  }, [instances])

  const addTemplate = useCallback(async (fields) => {
    let key = fields.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 56)
    if (templates.some((t) => t.key === key)) key = `${key}-${Math.floor(Math.random() * 1e4)}`
    const maxSort = Math.max(0, ...templates.map((t) => t.sortOrder ?? 0))
    const type = fields.type || 'Expense'
    await setDoc(doc(db, 'templates', key), {
      key, active: true, autopay: false, notes: '', dueLabel: '', dueDay: null,
      frequency: 'monthly', nextDue: null, anchorDate: null, dueDay2: null,
      sortOrder: maxSort + 1, ...fields, amount: signed(type, fields.amount ?? 0),
    })
    return key
  }, [templates])

  const setDormant = useCallback((t, dormant) => saveTemplate(t, { active: !dormant }), [saveTemplate])

  // --------------------------------------------------------------- missions
  const addMission = useCallback(async (fields) => {
    const id = `m${Date.now()}${Math.floor(Math.random() * 1e4)}`
    await setDoc(doc(db, 'missions', id), {
      description: '', targetAmount: 0, targetDate: null, checked: true,
      status: 'active', createdAt: Date.now(), resolvedAt: null, ...fields,
    })
    setUndoAction({ label: `Added: ${fields.description || 'mission'}`, at: Date.now(),
      undo: () => deleteDoc(doc(db, 'missions', id)) })
    return id
  }, [])

  const saveMission = useCallback(async (g, fields) => {
    const before = Object.fromEntries(Object.keys(fields).map((k) => [k, g[k] ?? null]))
    await updateDoc(doc(db, 'missions', g.id), fields)
    setUndoAction({ label: `Edited ${g.description}`, at: Date.now(),
      undo: () => updateDoc(doc(db, 'missions', g.id), before) })
  }, [])

  // Delete is for mistakes. An achieved mission archives instead -- the record
  // of what actually got done is the payoff for the whole screen.
  const deleteMission = useCallback(async (g) => {
    await deleteDoc(doc(db, 'missions', g.id))
    setUndoAction({ label: `Deleted ${g.description}`, at: Date.now(),
      undo: () => setDoc(doc(db, 'missions', g.id), { ...g, id: undefined }) })
  }, [])

  const saveProperty = useCallback((id, fields) => setDoc(doc(db, 'properties', id), fields, { merge: true }), [])
  const savePlan = useCallback((fields) => setDoc(doc(db, 'settings', 'plan'), fields, { merge: true }), [])
  const savePrefs = useCallback((fields) => setDoc(doc(db, 'settings', 'prefs'), fields, { merge: true }), [])
  const deleteInstance = useCallback((inst) => deleteDoc(doc(db, 'instances', inst.id)), [])
  const signOut = () => fbSignOut(auth)
  const clearUndo = useCallback(() => setUndoAction(null), [])

  const value = useMemo(() => ({
    user, ready, error,
    templates: templates || [], instances: instances || [], properties: properties || [],
    missions: missions || [], plan, prefs, templateFor, needsReview, categorySignature,
    materializeMonth, setPaid, updateInstance, addAdhoc, saveTemplate, addTemplate,
    setDormant, saveProperty, savePlan, savePrefs, deleteInstance, signOut,
    addMission, saveMission, deleteMission,
    undoAction, clearUndo,
  }), [user, ready, error, templates, instances, properties, missions, plan, prefs, categorySignature,
    materializeMonth, setPaid, updateInstance, addAdhoc, saveTemplate, addTemplate,
    setDormant, templateFor, needsReview, addMission, saveMission, deleteMission,
    undoAction, clearUndo])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
