// A bill's Past months sheet (components/PastMonthsSheet) and its entry on the
// bill's sheet: what is listed, what can be typed, and that nothing is handed
// to the data layer before Save. Made-up household; today is 4 December 2026.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2026, m: 12, day: 4 }) }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { Sheet, Btn } = await import('./ui.jsx')
const { DraftBack } = await import('./DraftBack.jsx')
const { PastMonthsSheet } = await import('./PastMonthsSheet.jsx')
const { TemplateSheet } = await import('../views/Templates.jsx')
const { _clearDrafts } = await import('../lib/drafts.js')
const { _clearPastUnsure, SHEET_LONG_WAIT } = await import('./PastMonthsSheet.jsx')
const { LONG_WAIT_MS } = await import('./useLongWait.js')

const phone = { key: 'phone', name: 'Comet Mobile', category: 'Bill', type: 'Expense', active: true, amount: -61,
  frequency: 'monthly', dueDay: 12, dueLabel: '12th', autopay: true }
const water = { key: 'water', name: 'Brookside Water', category: 'Bill', type: 'Expense', active: true, amount: -92,
  frequency: 'quarterly', nextDue: { year: 2027, month: 2 }, dueDay: 2 }
const pay = { key: 'pay', name: 'Lantern Works Pay', category: 'Income', type: 'Income', active: true, amount: 1450,
  frequency: 'biweekly', anchorDate: '2026-10-02' }
const oct = { id: 'phone_2026-10', templateKey: 'phone', year: 2026, month: 10, name: 'Comet Mobile', type: 'Expense', amount: -64.5, paid: true }

beforeEach(() => {
  globalThis.document = { body: { style: {} }, activeElement: null }
  _clearDrafts()
  _clearPastUnsure()
  ctx.current = { instances: [oct], effectiveAmount: (t) => t.amount, addPastMonths: vi.fn(async (t, rows) => ({ status: 'saved', written: rows.map((r) => r.id), left: [] })), viewConfirmed: true,
    templates: [phone, water, pay], saveTemplate: vi.fn(), addTemplate: vi.fn() }
})
const open = (t = phone) => { const onClose = vi.fn(); return { s: mount(PastMonthsSheet, { t, onClose }), onClose } }
const startSelect = (s) => s.find((e) => e.type === 'select')
const choose = (s, v) => startSelect(s).props.onChange({ target: { value: v } })
const amounts = (s) => s.all((e) => e.type === 'input' && /^Amount for /.test(e.props['aria-label'] || ''))
const amountFor = (s, label) => s.find((e) => e.type === 'input' && e.props['aria-label'] === `Amount for ${label}`)
const boxFor = (s, label) => s.find((e) => e.props?.role === 'checkbox' && textOf(e).includes(label))
const save = (s) => s.find((e) => e.type === Btn && /^Sav/.test(textOf(e)))
const sheet = (s) => s.find((e) => e.type === Sheet)
const setAllInput = (s) => s.find((e) => e.type === 'input' && e.props.enterKeyHint === 'done' && !e.props['aria-label'])

describe('opened', () => {
  it('asks for the month it started, 36 months back, and lists nothing yet; nothing is changed', () => {
    const { s } = open()
    const opts = startSelect(s).props.children[1]
    expect(opts).toHaveLength(36)
    expect(textOf(opts[0])).toBe('Nov 2026')
    expect(textOf(opts.at(-1))).toBe('Dec 2023')
    expect(textOf(s.tree)).toContain('You can start as far back as Dec 2023 (3 years ago) and fill in up to Nov 2026, last month.')
    expect(amounts(s)).toEqual([])
    expect(save(s).props.disabled).toBe(true)
    expect(sheet(s).props.dirty).toBe(false)
    expect(sheet(s).props.title).toBe('Past months: Comet Mobile')
    expect(ctx.current.addPastMonths).not.toHaveBeenCalled()
  })
})

describe('a start chosen', () => {
  it('lists each month to last month with the usual figure, and a month with an entry as it is', () => {
    const { s } = open()
    choose(s, '2026-09')
    expect(amounts(s).map((e) => [e.props['aria-label'], e.props.value])).toEqual([['Amount for Sep 2026', '61'], ['Amount for Nov 2026', '61']])
    expect(textOf(s.tree)).toContain('Oct 2026Already has an entry: $64.50, paid. Left as it is.')
    expect(textOf(save(s))).toBe('Save 2')
    expect(sheet(s).props.dirty).toBe(true)
    expect(textOf(s.tree)).toContain('2 of 2 kept')
    expect(ctx.current.addPastMonths).not.toHaveBeenCalled()
  })

  it('takes typed figures, leaves a month out, and Save hands over exactly the kept rows once', async () => {
    const { s, onClose } = open()
    choose(s, '2026-08')
    amountFor(s, 'Sep 2026').props.onChange({ target: { value: '58.20' } })
    boxFor(s, 'Nov 2026').props.onClick()
    expect(boxFor(s, 'Nov 2026').props['aria-checked']).toBe(false)
    expect(textOf(boxFor(s, 'Nov 2026'))).toContain('Left out')
    expect(amountFor(s, 'Nov 2026').props.disabled).toBe(true)
    expect(textOf(save(s))).toBe('Save 2')
    expect(ctx.current.addPastMonths).not.toHaveBeenCalled()
    await save(s).props.onClick()
    expect(ctx.current.addPastMonths).toHaveBeenCalledTimes(1)
    const [t, rows] = ctx.current.addPastMonths.mock.calls[0]
    expect(t).toBe(phone)
    expect(rows.map((r) => [r.id, r.data.amount, r.data.paid, r.data.userOverride])).toEqual([['phone_2026-08', -61, true, true], ['phone_2026-09', -58.2, true, true]])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('sets every line at once, and keeps or leaves out all', () => {
    const { s } = open()
    choose(s, '2026-08')
    setAllInput(s).props.onChange({ target: { value: '70' } })
    s.button('Set all').props.onClick()
    expect(amounts(s).map((e) => e.props.value)).toEqual(['70', '70', '70'])
    s.button('Leave all out').props.onClick()
    expect(save(s).props.disabled).toBe(true)
    expect(textOf(s.tree)).toContain('0 of 3 kept')
    s.button('Keep all').props.onClick()
    expect(amounts(s).map((e) => e.props.value)).toEqual(['70', '70', '70'])
    boxFor(s, 'Sep 2026').props.onClick()
    setAllInput(s).props.onChange({ target: { value: '72' } })
    s.button('Set all').props.onClick()
    expect(boxFor(s, 'Sep 2026').props['aria-checked']).toBe(false)
    expect(textOf(save(s))).toBe('Save 2')
    boxFor(s, 'Sep 2026').props.onClick()
    expect(textOf(save(s))).toBe('Save 3')
  })

  it('does not set all to a figure it cannot read', () => {
    const { s } = open()
    choose(s, '2026-09')
    setAllInput(s).props.onChange({ target: { value: '7x' } })
    expect(s.button('Set all').props.disabled).toBe(true)
    expect(textOf(s.tree)).toContain('Not understood. Check the figure.')
    s.button('Set all').props.onClick()
    expect(amounts(s).map((e) => e.props.value)).toEqual(['61', '61'])
  })

  it('will not save a kept month with no figure or one it cannot read, and says why', () => {
    const { s } = open()
    choose(s, '2026-11')
    amountFor(s, 'Nov 2026').props.onChange({ target: { value: '' } })
    expect(textOf(s.tree)).toContain('Type an amount, or leave this one out.')
    expect(save(s).props.disabled).toBe(true)
    save(s).props.onClick()
    expect(ctx.current.addPastMonths).not.toHaveBeenCalled()
    boxFor(s, 'Nov 2026').props.onClick()
    expect(textOf(s.tree)).not.toContain('Type an amount')
  })

  it('says so when no month since the start is on the bill\'s schedule', () => {
    const { s } = open({ ...water, key: 'tag', frequency: 'annual', nextDue: { year: 2027, month: 3 } })
    choose(s, '2026-09')
    expect(textOf(s.tree)).toContain('No month from Sep 2026 to Nov 2026 is on this bill\'s schedule.')
    expect(textOf(s.tree)).toContain('Only the months it is due in are listed.')
  })

  it('lists every date of an every-two-weeks income, said as received', () => {
    const { s } = open(pay)
    choose(s, '2026-11')
    expect(amounts(s).map((e) => [e.props['aria-label'], e.props.value])).toEqual([['Amount for Nov 2026 · 13th', '1450'], ['Amount for Nov 2026 · 27th', '1450']])
    expect(textOf(s.tree)).toContain('Each month you keep is saved as received')
  })

  it('moves on from each amount to the next one that is kept with Enter', () => {
    const { s } = open()
    choose(s, '2026-08')
    const els = [{ disabled: false, focus: vi.fn() }, { disabled: true, focus: vi.fn() }, { disabled: false, focus: vi.fn() }]
    amounts(s).forEach((e, i) => (e.ref ?? e.props.ref)(els[i]))
    const ev = (target) => ({ key: 'Enter', preventDefault: vi.fn(), target })
    amounts(s)[0].props.onKeyDown(ev({}))
    expect(els[2].focus).toHaveBeenCalled()
    expect(els[1].focus).not.toHaveBeenCalled()
    const last = { blur: vi.fn() }
    amounts(s)[2].props.onKeyDown(ev(last))
    expect(last.blur).toHaveBeenCalled()
    amounts(s)[0].props.onKeyDown({ key: 'a', preventDefault: vi.fn(), target: {} })
    expect(els[2].focus).toHaveBeenCalledTimes(1)
  })
})

describe('leaving without saving', () => {
  it('Cancel hands nothing over and keeps nothing aside', () => {
    const { s, onClose } = open()
    choose(s, '2026-09')
    s.button('Cancel').props.onClick()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(ctx.current.addPastMonths).not.toHaveBeenCalled()
    const again = open().s
    expect(startSelect(again).props.value).toBe('')
    expect(again.find((e) => e.type === DraftBack).props.show).toBe(false)
  })

  it('going back hands nothing over and gives what was typed back next time, unless the bill changed', () => {
    const { s } = open()
    choose(s, '2026-09')
    amountFor(s, 'Sep 2026').props.onChange({ target: { value: '59' } })
    sheet(s).props.onClose()
    s.rerender({ t: null, onClose: vi.fn() })
    expect(ctx.current.addPastMonths).not.toHaveBeenCalled()
    const again = open().s
    expect(again.find((e) => e.type === DraftBack).props.show).toBe('back')
    expect(amountFor(again, 'Sep 2026').props.value).toBe('59')
    again.rerender({ t: null, onClose: vi.fn() })
    const later = open({ ...phone, amount: -65 }).s
    expect(later.find((e) => e.type === DraftBack).props.show).toBe('stale')
    expect(startSelect(later).props.value).toBe('')
  })
})

describe('what it says about the bill and the connection', () => {
  it('asks for the next due month or the anchor date first, and offers no months', () => {
    expect(textOf(open({ ...water, nextDue: null }).s.tree)).toContain('Set its next due month first')
    expect(textOf(open({ ...pay, anchorDate: null }).s.tree)).toContain('Set a recent pay or charge date first')
    expect(open({ ...pay, anchorDate: null }).s.all((e) => e.type === 'select')).toEqual([])
  })
  it('says a dormant bill can still be filled in', () => {
    expect(textOf(open({ ...phone, active: false }).s.tree)).toContain('It is dormant: its past can still be filled in.')
  })
  it('without the server\'s confirmed copy, says it is waiting and why; the list can be typed in but Save writes nothing', () => {
    ctx.current.viewConfirmed = false
    const { s } = open()
    expect(textOf(s.tree)).toContain('Waiting for the saved copy online, so another phone\'s months are never written over. Your typing is kept; Save comes on by itself.')
    choose(s, '2026-09')
    amountFor(s, 'Sep 2026').props.onChange({ target: { value: '58.20' } })
    expect(amountFor(s, 'Sep 2026').props.value).toBe('58.20')
    expect(amountFor(s, 'Sep 2026').props.disabled).toBe(false)
    expect(textOf(save(s))).toBe('Save 2')
    expect(save(s).props.disabled).toBe(true)
    save(s).props.onClick()
    expect(ctx.current.addPastMonths).not.toHaveBeenCalled()
  })
  it('when the confirmed copy arrives, keeps what was typed, shows a month another phone filled in as held, and Save comes on by itself', async () => {
    ctx.current.viewConfirmed = false
    const { s, onClose } = open()
    choose(s, '2026-08')
    amountFor(s, 'Sep 2026').props.onChange({ target: { value: '58.20' } })
    boxFor(s, 'Aug 2026').props.onClick()
    expect(save(s).props.disabled).toBe(true)
    // The server's copy: another phone has filled in November meanwhile.
    const nov = { id: 'phone_2026-11', templateKey: 'phone', year: 2026, month: 11, name: 'Comet Mobile', type: 'Expense', amount: -70, paid: true }
    ctx.current = { ...ctx.current, viewConfirmed: true, instances: [oct, nov] }
    s.rerender()
    expect(textOf(s.tree)).not.toContain('Waiting for the saved copy online')
    expect(amountFor(s, 'Sep 2026').props.value).toBe('58.20')
    expect(boxFor(s, 'Aug 2026').props['aria-checked']).toBe(false)
    expect(textOf(s.tree)).toContain('Nov 2026Already has an entry: $70, paid. Left as it is.')
    expect(save(s).props.disabled).toBe(false)
    expect(textOf(save(s))).toBe('Save 1')
    await save(s).props.onClick()
    const [, planned] = ctx.current.addPastMonths.mock.calls[0]
    expect(planned.map((r) => [r.id, r.data.amount])).toEqual([['phone_2026-09', -58.2]])
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('if the copy is lost again while open, Save goes off and says so', () => {
    const { s } = open()
    choose(s, '2026-11')
    expect(save(s).props.disabled).toBe(false)
    ctx.current = { ...ctx.current, viewConfirmed: false }
    s.rerender()
    expect(save(s).props.disabled).toBe(true)
    expect(textOf(s.tree)).toContain('Waiting for the saved copy online')
  })
  it('is closed when there is no bill', () => {
    expect(mount(PastMonthsSheet, { t: null, onClose: vi.fn() }).tree).toBeNull()
  })
})

// The waiting line through a wait: as on 3b9abe4 while young; after LONG_WAIT_MS, one line
// in its place that no longer says Save comes on by itself; gone once confirmed; a later
// wait starts young again. Typed figures stay throughout; nothing is handed over. The
// wait is counted while the sheet is closed too (it stays mounted under Bills & Income).
describe('a wait that goes on', () => {
  const YOUNG = 'Waiting for the saved copy online, so another phone\'s months are never written over. Your typing is kept; Save comes on by itself.'
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  it('young, long, confirmed, young again; one line at a time; what was typed stays', async () => {
    ctx.current.viewConfirmed = false
    const { s } = open()
    choose(s, '2026-09')
    amountFor(s, 'Sep 2026').props.onChange({ target: { value: '58.20' } })
    const lines = () => s.all((e) => e.type === 'p' && e.props.role === 'status').map((e) => textOf(e).replace(/\s+/g, ' ').trim())
    expect(lines()).toEqual([YOUNG])
    await vi.advanceTimersByTimeAsync(LONG_WAIT_MS - 1)
    expect(lines()).toEqual([YOUNG])
    await vi.advanceTimersByTimeAsync(1)
    expect(lines()).toEqual([SHEET_LONG_WAIT])
    expect(textOf(s.tree)).not.toContain('Save comes on by itself')
    expect(save(s).props.disabled).toBe(true)
    expect(amountFor(s, 'Sep 2026').props.value).toBe('58.20')
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(lines()).toEqual([SHEET_LONG_WAIT])
    ctx.current = { ...ctx.current, viewConfirmed: true }
    s.rerender()
    expect(lines()).toEqual([])
    expect(save(s).props.disabled).toBe(false)
    expect(amountFor(s, 'Sep 2026').props.value).toBe('58.20')
    ctx.current = { ...ctx.current, viewConfirmed: false }
    s.rerender()
    expect(lines()).toEqual([YOUNG])
    await vi.advanceTimersByTimeAsync(LONG_WAIT_MS)
    expect(lines()).toEqual([SHEET_LONG_WAIT])
    expect(ctx.current.addPastMonths).not.toHaveBeenCalled()
  })
  it('the long line, in these words: never the server', () => {
    expect(SHEET_LONG_WAIT).toBe('Still waiting for the saved copy online. Save can still come on by itself. If it stays off a minute after signal is back, close every copy of the app and reopen it. That loses what you set here; all you saved stays, offline saves too.')
    expect(SHEET_LONG_WAIT).not.toMatch(/server/i)
    expect(SHEET_LONG_WAIT).not.toMatch(/no saved copy/i)
  })
  it('the long line has each part: still waiting, Save can still come on by itself, what to do if not, what it costs here, and that all else stays', () => {
    for (const [what, part] of [
      ['still waiting, and a saved copy exists', /^Still waiting for the saved copy online\./],
      ['Save can still come on by itself', /\bSave can still come on by itself\./],
      ['what to do, only if it stays off a minute after signal is back', /If it stays off a minute after signal is back, close every copy of the app and reopen it\./],
      ['what closing and reopening costs here, said as its cost', /reopen it\. That loses what you set here;/],
      ['what was saved stays, saves made with no signal included', /; all you saved stays, offline saves too\.$/],
    ]) expect([what, part.test(SHEET_LONG_WAIT)]).toEqual([what, true])
    // the loss is the cost of closing and reopening, never said flat; and it promises only what was saved, not "all else"
    expect(SHEET_LONG_WAIT).not.toMatch(/\b(is|are) lost\b/)
    expect(SHEET_LONG_WAIT).not.toMatch(/\b(all|everything) else\b/)
  })
  it('the long line says Save can still come on by itself before it says what to do if it stays off', () => {
    const byItself = SHEET_LONG_WAIT.indexOf('can still come on by itself'), stays = SHEET_LONG_WAIT.indexOf('stays off a minute after signal is back')
    expect(byItself).toBeGreaterThan(-1)
    expect(stays).toBeGreaterThan(byItself)
  })
  it('a short wait, then another: the timer starts again, so the long line never comes early', async () => {
    ctx.current.viewConfirmed = false
    const { s } = open()
    choose(s, '2026-09')
    const lines = () => s.all((e) => e.type === 'p' && e.props.role === 'status').map((e) => textOf(e).replace(/\s+/g, ' ').trim())
    await vi.advanceTimersByTimeAsync(LONG_WAIT_MS - 1000)
    ctx.current = { ...ctx.current, viewConfirmed: true }
    s.rerender()
    ctx.current = { ...ctx.current, viewConfirmed: false }
    s.rerender()
    await vi.advanceTimersByTimeAsync(LONG_WAIT_MS - 1)
    expect(lines()).toEqual([YOUNG])
    await vi.advanceTimersByTimeAsync(1)
    expect(lines()).toEqual([SHEET_LONG_WAIT])
  })
  it('counted while the sheet is closed: opened 30 s into a wait, it shows the long line at once', async () => {
    ctx.current.viewConfirmed = false
    const onClose = vi.fn()
    const s = mount(PastMonthsSheet, { t: null, onClose })
    expect(s.tree).toBeNull()
    await vi.advanceTimersByTimeAsync(30_000)
    s.rerender({ t: phone, onClose })
    choose(s, '2026-09')
    expect(s.all((e) => e.type === 'p' && e.props.role === 'status').map((e) => textOf(e))).toEqual([SHEET_LONG_WAIT])
  })
  it('no waiting line, young or long, on a sheet that lists no months (next due month not set)', async () => {
    ctx.current.viewConfirmed = false
    // Only the waiting lines: the sheet has other status lines of its own.
    const waitLines = (s) => s.all((e) => e.type === 'p' && e.props.role === 'status' && /^(Waiting for the saved copy online|Still waiting for the saved copy online)/.test(textOf(e).trim())).map((e) => textOf(e).replace(/\s+/g, ' ').trim())
    const unlisted = open({ ...water, nextDue: null }).s
    const listed = open().s
    choose(listed, '2026-09')
    expect(textOf(unlisted.tree)).toContain('Set its next due month first')
    expect(waitLines(unlisted)).toEqual([])
    expect(waitLines(listed)).toEqual([YOUNG])
    await vi.advanceTimersByTimeAsync(LONG_WAIT_MS)
    expect(waitLines(unlisted)).toEqual([])
    expect(waitLines(listed)).toEqual([SHEET_LONG_WAIT])
  })
  it('confirmed all along: no line at any time', async () => {
    const { s } = open()
    choose(s, '2026-09')
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(s.all((e) => e.type === 'p' && e.props.role === 'status')).toEqual([])
    expect(save(s).props.disabled).toBe(false)
  })
})

describe('the entry on the bill\'s sheet', () => {
  const entry = (s) => s.all((e) => e.type === Btn && textOf(e) === 'Past months›')[0]
  it('opens Past months for the bill as saved', () => {
    const onPastMonths = vi.fn()
    const s = mount(TemplateSheet, { t: phone, onClose: vi.fn(), onPastMonths })
    expect(textOf(s.tree)).toContain('Fill in the months before the app had it, as paid.')
    entry(s).props.onClick()
    expect(onPastMonths).toHaveBeenCalledWith(phone)
  })
  it('waits while the bill\'s sheet holds a change', () => {
    const s = mount(TemplateSheet, { t: phone, onClose: vi.fn(), onPastMonths: vi.fn() })
    s.find((e) => e.type === 'select' && e.props.value === 'monthly').props.onChange({ target: { value: 'quarterly' } })
    expect(entry(s).props.disabled).toBe(true)
    expect(textOf(s.tree)).toContain('Save or cancel your changes first')
  })
  it('says "received" for income, and for a kind it is not offered for, says in one sentence that it cannot be filled in and why', () => {
    expect(textOf(mount(TemplateSheet, { t: pay, onClose: vi.fn(), onPastMonths: vi.fn() }).tree)).toContain('as received.')
    const kinds = [
      [{ ...phone, type: 'Balance', category: 'Balance' }, 'Past months cannot be filled in for an account: its figures are balances, typed in Balances.'],
      [{ ...phone, frequency: 'oneoff' }, 'Past months cannot be filled in for a one-off bill: it has no schedule to list months from.'],
      [{ ...phone, frequency: 'manual', nextDue: { year: 2027, month: 1 } }, 'Past months cannot be filled in for a "When I say" bill: it has no schedule to list months from.'],
    ]
    for (const [t, words] of kinds) {
      const sh = mount(TemplateSheet, { t, onClose: vi.fn(), onPastMonths: vi.fn() })
      expect(entry(sh)).toBeUndefined()
      expect(textOf(sh.tree)).toContain(words)
    }
    // A bill it is offered for has no such sentence.
    expect(textOf(mount(TemplateSheet, { t: phone, onClose: vi.fn(), onPastMonths: vi.fn() }).tree)).not.toContain('cannot be filled in')
  })
  it('on the New sheet, says it comes once the bill is created', () => {
    const s = mount(TemplateSheet, { isNew: true, open: true, onClose: vi.fn() })
    expect(textOf(s.tree)).toContain('Past months: once it is created, open it again')
    expect(entry(s)).toBeUndefined()
  })
  it('on the New sheet, a one-off or "When I say" bill is told in one sentence why it never gets it', () => {
    const words = { oneoff: 'Past months cannot be filled in for a one-off bill: it has no schedule to list months from.',
      manual: 'Past months cannot be filled in for a "When I say" bill: it has no schedule to list months from.' }
    for (const f of ['oneoff', 'manual']) {
      const s = mount(TemplateSheet, { isNew: true, open: true, onClose: vi.fn() })
      // The second mount gets the first one's draft back (lib/drafts), so the schedule is found by its options.
      s.find((e) => e.type === 'select' && ['monthly', 'oneoff', 'manual'].includes(e.props.value)).props.onChange({ target: { value: f } })
      expect(textOf(s.tree)).toContain(words[f])
      expect(textOf(s.tree)).not.toContain('once it is created')
    }
  })
})

describe('Bills & Income', () => {
  it('closes the bill\'s sheet and opens Past months for that bill, read as saved; closing it opens nothing else', async () => {
    const { Templates } = await import('../views/Templates.jsx')
    const onClearEditKey = vi.fn()
    const s = mount(Templates, { editKey: null, onClearEditKey })
    const past = () => s.find((e) => e.type === PastMonthsSheet)
    expect(past().props.t).toBeNull()
    s.all((e) => typeof e.props?.onOpen === 'function' && e.props.t === phone)[0].props.onOpen(phone)
    expect(s.all((e) => e.type === TemplateSheet && !e.props.isNew)[0].props.t).toBe(phone)
    const billSheet = s.all((e) => e.type === TemplateSheet && !e.props.isNew)[0]
    billSheet.props.onPastMonths({ ...phone, name: 'stale copy' })
    expect(past().props.t).toBe(phone)
    expect(s.all((e) => e.type === TemplateSheet && !e.props.isNew)[0].props.t).toBeNull()
    expect(onClearEditKey).toHaveBeenCalledTimes(1)
    past().props.onClose()
    expect(past().props.t).toBeNull()
  })
})

describe('a $0 line is never saved without his saying so', () => {
  const gym = { key: 'gym', name: 'Ridge Climbing Gym', category: 'Bill', type: 'Expense', active: true, amount: 0, frequency: 'monthly', dueDay: 3 }
  it('a bill with no usual amount opens with its lines empty, each saying to type an amount or leave the month out, and Save off', () => {
    const { s } = open(gym)
    choose(s, '2026-09')
    expect(amounts(s).map((e) => e.props.value)).toEqual(['', '', ''])
    expect(setAllInput(s).props.placeholder).not.toBe('0')
    expect(s.all((e) => e.props?.role === 'alert').map(textOf)).toEqual(Array(3).fill('Type an amount, or leave this one out.'))
    expect(save(s).props.disabled).toBe(true)
    amountFor(s, 'Sep 2026').props.onChange({ target: { value: '45' } })
    boxFor(s, 'Oct 2026').props.onClick()
    boxFor(s, 'Nov 2026').props.onClick()
    expect(save(s).props.disabled).toBe(false)
    expect(textOf(save(s))).toBe('Save 1')
  })
  it('a kept line typed as 0 says a $0 entry is not saved, and Save stays off while any kept line is so', () => {
    const { s } = open()
    choose(s, '2026-09')
    for (const v of ['0', '0.00', '00']) {
      amountFor(s, 'Sep 2026').props.onChange({ target: { value: v } })
      expect(textOf(s.tree)).toContain('A $0 entry is not saved. Type the amount, or leave this month out.')
      expect(save(s).props.disabled).toBe(true)
    }
    boxFor(s, 'Sep 2026').props.onClick()
    expect(textOf(s.tree)).not.toContain('A $0 entry')
    expect(textOf(save(s))).toBe('Save 1')
    expect(save(s).props.disabled).toBe(false)
  })
  it('will not set every line to 0', () => {
    const { s } = open()
    choose(s, '2026-09')
    setAllInput(s).props.onChange({ target: { value: '0' } })
    expect(s.button('Set all').props.disabled).toBe(true)
    expect(textOf(s.tree)).toContain('A $0 entry is not saved.')
  })
})

describe('a transfer says which way its rows go, from the bill', () => {
  const save2 = { key: 'save2', name: 'Rainy Day Fund', category: 'Savings', type: 'Transfer', active: true, amount: -200, frequency: 'monthly', dueDay: 1 }
  it('into savings', () => {
    const { s } = open(save2)
    choose(s, '2026-10')
    expect(textOf(s.tree)).toContain('Each month you keep is saved as money moved into savings, as the bill is set.')
    s.find((e) => e.type === Btn && /^Save/.test(textOf(e))).props.onClick()
    const [, rows] = ctx.current.addPastMonths.mock.calls[0]
    expect(rows.map((r) => r.data.amount)).toEqual([-200, -200])
  })
  it('back out of savings', () => {
    const { s } = open({ ...save2, key: 'back', amount: 150 })
    choose(s, '2026-10')
    expect(textOf(s.tree)).toContain('Each month you keep is saved as money taken back out of savings, as the bill is set.')
    save(s).props.onClick()
    const [, rows] = ctx.current.addPastMonths.mock.calls[0]
    expect(rows.map((r) => r.data.amount)).toEqual([150, 150])
  })
  it('with no figure of its own, the way its new rows go (their history) is used', () => {
    ctx.current.effectiveAmount = (t) => (t.key === 'hist' ? 80 : t.amount)
    const { s } = open({ ...save2, key: 'hist', amount: 0 })
    choose(s, '2026-11')
    expect(textOf(s.tree)).toContain('money taken back out of savings')
    save(s).props.onClick()
    expect(ctx.current.addPastMonths.mock.calls[0][1].map((r) => r.data.amount)).toEqual([80])
  })
  it('with no figure at all, it is not guessed: it asks for an amount and a way first, lists nothing and writes nothing', () => {
    const { s } = open({ ...save2, key: 'none', amount: 0 })
    expect(textOf(s.tree)).toContain('Give it a usual amount first (Edit), with To savings or Back from savings. A transfer with no amount does not say which way it goes, and the app never guesses it.')
    expect(s.all((e) => e.type === 'select')).toEqual([])
    expect(amounts(s)).toEqual([])
    expect(save(s).props.disabled).toBe(true)
    save(s).props.onClick()
    expect(ctx.current.addPastMonths).not.toHaveBeenCalled()
  })
})

describe('Save waits for the server\'s answer', () => {
  it('while it is on its way, Save says so and a second tap hands nothing over', async () => {
    let answer
    ctx.current.addPastMonths = vi.fn(() => new Promise((r) => { answer = r }))
    const { s, onClose } = open()
    choose(s, '2026-10')
    const going = save(s).props.onClick()
    expect(textOf(save(s))).toBe('Saving…')
    expect(save(s).props.disabled).toBe(true)
    save(s).props.onClick()
    expect(ctx.current.addPastMonths).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
    answer({ status: 'saved', written: ['phone_2026-11'], left: [] })
    await going
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('with no connection: says "Not saved" and why, stays open, and keeps every line as typed; Save works again', async () => {
    ctx.current.addPastMonths = vi.fn(async () => ({ status: 'offline', written: [], left: [] }))
    const { s, onClose } = open()
    choose(s, '2026-08')
    amountFor(s, 'Sep 2026').props.onChange({ target: { value: '58.20' } })
    boxFor(s, 'Nov 2026').props.onClick()
    await save(s).props.onClick()
    expect(onClose).not.toHaveBeenCalled()
    expect(textOf(s.tree)).toContain('Not saved: there is no connection to the server. A past month is written only while the server can check that no other phone filled it in first, so it is not kept to send later. What you typed is kept; tap Save again once you have signal.')
    expect(amountFor(s, 'Sep 2026').props.value).toBe('58.20')
    expect(boxFor(s, 'Nov 2026').props['aria-checked']).toBe(false)
    expect(save(s).props.disabled).toBe(false)
    ctx.current.addPastMonths = vi.fn(async (t, rows) => ({ status: 'saved', written: rows.map((r) => r.id), left: [] }))
    s.rerender()
    await save(s).props.onClick()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('a refusal or a failure on this phone says so and keeps what was typed', async () => {
    for (const [status, words] of [['refused', 'Not saved: the server refused it, so nothing was changed. What you typed is kept.'],
      ['failed', 'Not saved: it went wrong on this phone before it was sent, so nothing was changed. What you typed is kept.']]) {
      ctx.current.addPastMonths = vi.fn(async () => ({ status, written: [], left: [] }))
      const { s, onClose } = open()
      choose(s, '2026-10')
      await save(s).props.onClick()
      expect(textOf(s.tree)).toContain(words)
      expect(onClose).not.toHaveBeenCalled()
    }
  })
  it('a month filled in on another phone first is left and named; the rest are saved, and the sheet says how many', async () => {
    ctx.current.addPastMonths = vi.fn(async () => ({ status: 'saved', written: ['phone_2026-08', 'phone_2026-11'], left: ['phone_2026-09'] }))
    const { s, onClose } = open()
    choose(s, '2026-08')
    await save(s).props.onClick()
    expect(onClose).not.toHaveBeenCalled()
    expect(textOf(s.tree)).toContain('Saved 2 entries. Left as it was: Sep 2026, filled in on another phone first.')
    expect(s.button('Done')).toBeTruthy()
    ctx.current.addPastMonths = vi.fn(async () => ({ status: 'saved', written: [], left: ['phone_2026-08', 'phone_2026-09'] }))
    s.rerender()
    await save(s).props.onClick()
    expect(textOf(s.tree)).toContain('Nothing saved: Aug 2026 and Sep 2026 were filled in on another phone first, and are left as they were.')
  })
  it('tells the provider whether it is still open to say the outcome itself (closed or on another bill, it is not)', async () => {
    let answer
    ctx.current.addPastMonths = vi.fn(() => new Promise((r) => { answer = r }))
    const { s, onClose } = open()
    choose(s, '2026-10')
    const going = save(s).props.onClick()
    const shown = ctx.current.addPastMonths.mock.calls[0][2]
    expect(shown()).toBe(true)
    s.rerender({ t: null, onClose })
    expect(shown()).toBe(false)
    s.rerender({ t: { ...phone, key: 'other', name: 'Other Bill' }, onClose })
    expect(shown()).toBe(false)
    s.rerender({ t: phone, onClose })
    expect(shown()).toBe(true)
    s.unmount()
    expect(shown()).toBe(false)
    answer({ status: 'offline', written: [], left: [] })
    await going
  })
  it('an answer that comes once the sheet shows another bill, or is closed, does not close it or speak on it', async () => {
    for (const answerWith of [{ status: 'saved', written: ['phone_2026-10', 'phone_2026-11'], left: [] }, { status: 'offline', written: [], left: [] }]) {
      let answer
      ctx.current.addPastMonths = vi.fn(() => new Promise((r) => { answer = r }))
      const { s, onClose } = open()
      choose(s, '2026-10')
      const going = save(s).props.onClick()
      const gym = { key: 'gym', name: 'Ridge Climbing Gym', category: 'Bill', type: 'Expense', active: true, amount: -45, frequency: 'monthly', dueDay: 3 }
      s.rerender({ t: gym, onClose })
      choose(s, '2026-11')
      answer(answerWith)
      await going
      expect(onClose).not.toHaveBeenCalled()
      expect(textOf(s.tree)).not.toContain('Not saved')
      expect(textOf(save(s))).toBe('Save 1')
    }
  })
  it('offers the Undo in its own footer while it stays open', async () => {
    ctx.current.addPastMonths = vi.fn(async () => {
      ctx.current = { ...ctx.current, undoAction: { label: 'Added 1 past entry: Comet Mobile', at: Date.now() + 5, token: 1, undo: vi.fn() }, retireUndo: vi.fn() }
      return { status: 'saved', written: ['phone_2026-11'], left: ['phone_2026-09'] }
    })
    const { s } = open()
    choose(s, '2026-09')
    await save(s).props.onClick()
    s.rerender()
    const { SheetUndo } = await import('./MissedSheet.jsx')
    expect(s.all((e) => e.type === SheetUndo).map((e) => e.props.action.label)).toEqual(['Added 1 past entry: Comet Mobile'])
  })
})

describe('what the sheet says a Save came to', () => {
  it('counts one entry and several in words, and names what was left', async () => {
    const { outcomeText } = await import('./PastMonthsSheet.jsx')
    const label = (id) => ({ a: 'Aug 2026', b: 'Sep 2026', c: 'Oct 2026' })[id]
    expect(outcomeText({ status: 'saved', written: ['a'], left: ['b'] }, label)).toBe('Saved 1 entry. Left as it was: Sep 2026, filled in on another phone first.')
    expect(outcomeText({ status: 'saved', written: ['a', 'c'], left: ['b'] }, label)).toBe('Saved 2 entries. Left as it was: Sep 2026, filled in on another phone first.')
    expect(outcomeText({ status: 'saved', written: ['a'], left: [] }, label)).toBe(null)
    expect(outcomeText({ status: 'busy', written: [], left: [] }, label)).toBe("Not sent: a Save of this bill made before is still waiting for the server's answer, for at most 30 seconds more, so this one sent nothing. What you typed is kept; what that Save came to is said once it is in.")
  })
})

describe('a month holding an entry of the bill off its schedule (lib/offSchedule)', () => {
  // Brookside Water is due Feb, May, Aug and Nov. Rows in other months are off its schedule.
  const aside = { id: 'water_2026-10', templateKey: 'water', year: 2026, month: 10, name: 'Brookside Water', type: 'Expense',
    amount: -92, paid: false, offSchedule: { next: { year: 2026, month: 11 } } }

  it('a set-aside entry (kept out of the lists) is not listed, is said in a sentence, and Save hands over none for its month', async () => {
    ctx.current.offSchedule = [aside]
    const { s } = open(water)
    choose(s, '2026-08')
    expect(amounts(s).map((e) => e.props['aria-label'])).toEqual(['Amount for Aug 2026', 'Amount for Nov 2026'])
    expect(textOf(s.tree)).toContain('Oct 2026 has an entry of this bill in a month its schedule does not name. That month is not listed, and nothing is added to it.')
    expect(textOf(s.tree)).not.toContain('Already has')
    save(s).props.onClick()
    await Promise.resolve()
    expect(ctx.current.addPastMonths.mock.calls[0][1].map((r) => [r.data.year, r.data.month])).toEqual([[2026, 8], [2026, 11]])
  })

  it('an off-schedule entry someone typed into (still counted) is said the same way; several months in one sentence', () => {
    ctx.current.instances = [oct, { ...aside, id: 'water_2026-06', month: 6, userOverride: true, offSchedule: { next: { year: 2026, month: 8 } } }]
    ctx.current.offSchedule = [aside]
    const { s } = open(water)
    choose(s, '2026-01')
    expect(amounts(s).map((e) => e.props['aria-label'])).toEqual(['Amount for Feb 2026', 'Amount for May 2026', 'Amount for Aug 2026', 'Amount for Nov 2026'])
    expect(textOf(s.tree)).toContain('Jun 2026 and Oct 2026 have entries of this bill in months its schedule does not name. Those months are not listed, and nothing is added to them.')
  })

  it('says nothing of it before a start is chosen, from a start after it, or for another bill', () => {
    ctx.current.offSchedule = [aside]
    const w = open(water).s
    expect(textOf(w.tree)).not.toContain('schedule does not name')
    choose(w, '2026-11')
    expect(textOf(w.tree)).not.toContain('schedule does not name')
    const p = open(phone).s
    choose(p, '2026-09')
    expect(textOf(p.tree)).not.toContain('schedule does not name')
  })
})

describe('a Save whose answer was lost (DataContext addPastMonths "same" and "unsure")', () => {
  const asked = (rows) => Object.fromEntries(rows.map((r) => [r.id, r.data]))
  it('months found already as asked: the sheet stays open, says they are in with no Undo and where Remove is; never "another phone"', async () => {
    let sent
    ctx.current.instances = []
    ctx.current.addPastMonths = vi.fn(async (t, rows) => { sent = asked(rows); return { status: 'saved', written: [], same: rows.map((r) => r.id), left: [] } })
    const { s, onClose } = open()
    choose(s, '2026-10')
    await save(s).props.onClick()
    expect(onClose).not.toHaveBeenCalled()
    const said = textOf(s.tree)
    expect(said).toContain('Oct 2026 and Nov 2026 already have exactly the entries you asked for, so they are in. This phone cannot tell this Save wrote them, so there is no Undo for them: Remove is beside each in the list.')
    expect(said).not.toMatch(/another phone|Nothing saved|Not saved/)
    expect(s.button('Done')).toBeTruthy()
    // The rows reach this phone: each month reads as asked, with Remove.
    const nov = { id: 'phone_2026-11', templateKey: 'phone', year: 2026, month: 11, name: 'Comet Mobile', type: 'Expense', ...sent['phone_2026-11'] }
    const octRow = { id: 'phone_2026-10', templateKey: 'phone', year: 2026, month: 10, name: 'Comet Mobile', type: 'Expense', ...sent['phone_2026-10'] }
    ctx.current = { ...ctx.current, instances: [octRow, nov], pastAsAsked: (id, data) => JSON.stringify(data) === JSON.stringify(sent[id]), removePastEntry: vi.fn(async () => ({ status: 'removed' })) }
    s.rerender()
    expect(textOf(s.tree)).toContain('Nov 2026Has the entry you asked for: $61, paid. No Undo: this phone cannot tell your Save wrote it.Remove')
    await s.find((e) => e.type === 'button' && e.props['aria-label'] === 'Remove the entry for Nov 2026: $61, paid').props.onClick()
    expect(ctx.current.removePastEntry.mock.calls[0].slice(0, 3)).toEqual([expect.objectContaining({ key: 'phone' }), 'phone_2026-11', sent['phone_2026-11']])
    // The words no longer count the month taken out.
    s.rerender()
    expect(textOf(s.tree)).toContain('Oct 2026 already has exactly the entry you asked for, so it is in.')
    expect(textOf(s.tree)).not.toContain('Oct 2026 and Nov 2026 already')
  })

  it('a month another phone filled in differently still reads exactly as before, with no Remove', async () => {
    ctx.current.addPastMonths = vi.fn(async () => ({ status: 'saved', written: [], same: [], left: ['phone_2026-11'] }))
    const { s } = open()
    choose(s, '2026-11')
    await save(s).props.onClick()
    expect(textOf(s.tree)).toContain('Nothing saved: Nov 2026 was filled in on another phone first, and is left as it was.')
    ctx.current = { ...ctx.current, instances: [oct, { id: 'phone_2026-11', templateKey: 'phone', year: 2026, month: 11, name: 'Comet Mobile', type: 'Expense', amount: -70, paid: true }], pastAsAsked: () => false }
    s.rerender()
    expect(textOf(s.tree)).toContain('Nov 2026Already has an entry: $70, paid. Left as it is.')
    expect(s.all((e) => e.type === 'button' && /^Remove/.test(e.props['aria-label'] || ''))).toEqual([])
  })

  it('not known whether it landed: says so, keeps what was typed, never "Not saved" or "nothing was changed"; a retry that fails says the same', async () => {
    ctx.current.instances = []
    ctx.current.addPastMonths = vi.fn(async () => ({ status: 'unsure', written: [], same: [], left: [] }))
    const { s, onClose } = open()
    choose(s, '2026-10')
    amountFor(s, 'Oct 2026').props.onChange({ target: { value: '58.20' } })
    await save(s).props.onClick()
    expect(onClose).not.toHaveBeenCalled()
    const unsure = 'Not sure it was saved: the connection was lost after Save was sent, so this phone cannot tell whether the server took it. Once there is signal, the list shows what is there: a month that holds it reads "Has the entry you asked for", with Remove beside it. Save again adds only the months still missing. What you typed is kept.'
    expect(textOf(s.tree)).toContain(unsure)
    expect(textOf(s.tree)).not.toMatch(/Not saved|nothing was changed/)
    expect(amountFor(s, 'Oct 2026').props.value).toBe('58.20')
    expect(s.button('Done')).toBeTruthy()
    ctx.current.addPastMonths = vi.fn(async () => ({ status: 'offline', written: [], same: [], left: [] }))
    s.rerender()
    await save(s).props.onClick()
    expect(textOf(s.tree)).toContain(unsure)
    expect(textOf(s.tree)).not.toContain('Not saved')
  })

  it('outcomeText: every mix of written, as asked and left, and the old words where nothing was as asked', async () => {
    const { outcomeText } = await import('./PastMonthsSheet.jsx')
    const label = (id) => ({ a: 'Aug 2026', b: 'Sep 2026', c: 'Oct 2026' })[id]
    expect(outcomeText({ status: 'saved', written: ['a'], same: ['b'], left: ['c'] }, label)).toBe('Saved 1 entry. Sep 2026 already has exactly the entry you asked for, so it is in. This phone cannot tell this Save wrote it, so there is no Undo for it: Remove is beside it in the list. Left as it was: Oct 2026, filled in on another phone first.')
    expect(outcomeText({ status: 'saved', written: [], same: ['b'], left: ['c'] }, label)).toBe('Sep 2026 already has exactly the entry you asked for, so it is in. This phone cannot tell this Save wrote it, so there is no Undo for it: Remove is beside it in the list. Left as it was: Oct 2026, filled in on another phone first.')
    expect(outcomeText({ status: 'saved', written: ['a'], same: [], left: [] }, label)).toBe(null)
    expect(outcomeText({ status: 'offline', written: [], left: [], unsure: true }, label)).toMatch(/^Not sure it was saved/)
    expect(outcomeText({ status: 'refused', written: [], left: [], unsure: false }, label)).toBe('Not saved: the server refused it, so nothing was changed. What you typed is kept.')
  })
})

describe('the sheet\'s own Undo and outcome belong to this opening and this bill', () => {
  it('an Undo offered before the sheet opened is not shown in its footer', async () => {
    const { SheetUndo } = await import('./MissedSheet.jsx')
    ctx.current = { ...ctx.current, undoAction: { label: 'Paid: Comet Mobile', at: Date.now() - 60000, token: 1, undo: vi.fn() }, retireUndo: vi.fn() }
    const { s } = open()
    expect(s.all((e) => e.type === SheetUndo)).toEqual([])
  })

  it('the outcome of a Save is gone when another bill\'s sheet opens', async () => {
    ctx.current.addPastMonths = vi.fn(async () => ({ status: 'offline', written: [], same: [], left: [] }))
    const { s, onClose } = open()
    choose(s, '2026-10')
    await save(s).props.onClick()
    expect(textOf(s.tree)).toContain('Not saved: there is no connection')
    s.rerender({ t: water, onClose })
    expect(textOf(s.tree)).not.toContain('Not saved')
  })
})

describe('Remove on a line goes through the server check and says what it came to (lead 19:22 M1, S1)', () => {
  // After a Save whose rows were found already as asked: the rows on this phone, as asked.
  async function afterSame(extra = []) {
    let sent
    ctx.current.instances = []
    ctx.current.addPastMonths = vi.fn(async (t, rows) => { sent = Object.fromEntries(rows.map((r) => [r.id, r.data])); return { status: 'saved', written: [], same: rows.map((r) => r.id), left: [] } })
    const { s } = open()
    choose(s, '2026-10')
    await save(s).props.onClick()
    const row = (id, m) => ({ id, templateKey: 'phone', year: 2026, month: m, name: 'Comet Mobile', type: 'Expense', ...sent[id] })
    ctx.current = { ...ctx.current, instances: [row('phone_2026-10', 10), row('phone_2026-11', 11), ...extra], pastAsAsked: (id, data) => JSON.stringify(data) === JSON.stringify(sent[id]), deleteInstance: vi.fn() }
    s.rerender()
    return { s, sent }
  }
  const removeBtn = (s, label) => s.find((e) => e.type === 'button' && e.props['aria-label'] === label)
  const NOV = 'Remove the entry for Nov 2026: $61, paid'

  it('a tap with no connection deletes nothing through the queue and says on the line it was not removed and why; Remove stays', async () => {
    const { s } = await afterSame()
    ctx.current.removePastEntry = vi.fn(async () => ({ status: 'offline', sent: false, now: null }))
    s.rerender()
    await removeBtn(s, NOV).props.onClick()
    s.rerender()
    expect(ctx.current.deleteInstance).not.toHaveBeenCalled()
    expect(ctx.current.removePastEntry).toHaveBeenCalledTimes(1)
    expect(textOf(s.tree)).toContain('Nov 2026Has the entry you asked for: $61, paid. No Undo: this phone cannot tell your Save wrote it.Not removed: there is no connection to the server. An entry is removed only while the server can check that it is still just as you asked for it, so Remove is not kept to send later. Tap Remove again once you have signal.Remove')
    expect(removeBtn(s, NOV)).toBeTruthy()
    // The Save's words still hold: nothing happened to Nov.
    expect(textOf(s.tree)).toContain('Oct 2026 and Nov 2026 already have exactly the entries you asked for')
  })

  it('the no-connection words go once the line no longer offers Remove (another phone changed it meanwhile)', async () => {
    const { s, sent } = await afterSame()
    ctx.current.removePastEntry = vi.fn(async () => ({ status: 'offline', sent: false, now: null }))
    s.rerender()
    await removeBtn(s, NOV).props.onClick()
    s.rerender()
    expect(textOf(s.tree)).toContain('Not removed: there is no connection')
    const changed = { id: 'phone_2026-11', templateKey: 'phone', year: 2026, month: 11, name: 'Comet Mobile', type: 'Expense', ...sent['phone_2026-11'], amount: -12 }
    ctx.current = { ...ctx.current, instances: [ctx.current.instances[0], changed], pastAsAsked: (id, data) => id !== 'phone_2026-11' && JSON.stringify(data) === JSON.stringify(sent[id]) }
    s.rerender()
    expect(textOf(s.tree)).toContain('Nov 2026Already has an entry: $12, paid. Left as it is.')
    expect(textOf(s.tree)).not.toContain('Not removed: there is no connection')
  })

  it('a row changed on another phone is left, and the line says what it reads now', async () => {
    const { s, sent } = await afterSame()
    ctx.current.removePastEntry = vi.fn(async () => ({ status: 'changed', sent: false, now: { ...sent['phone_2026-11'], amount: -12 } }))
    s.rerender()
    await removeBtn(s, NOV).props.onClick()
    s.rerender()
    expect(ctx.current.deleteInstance).not.toHaveBeenCalled()
    expect(textOf(s.tree)).toContain('Not removed: the entry for Nov 2026 was changed on another phone and now reads $12, paid, so it is left as it is.')
    // The Save's words no longer claim Nov holds what was asked.
    expect(textOf(s.tree)).toContain('Oct 2026 already has exactly the entry you asked for, so it is in.')
  })

  it('a lost answer claims nothing: not sure, or gone with no telling who took it', async () => {
    const { s } = await afterSame()
    ctx.current.removePastEntry = vi.fn(async () => ({ status: 'unsure', sent: false, now: null }))
    s.rerender()
    await removeBtn(s, NOV).props.onClick()
    s.rerender()
    expect(textOf(s.tree)).toContain('Not sure it was removed: the connection was lost after Remove was sent, so this phone cannot tell whether the server took it. Once there is signal, Nov 2026 shows what is there.')
    expect(textOf(s.tree)).not.toMatch(/Not removed|Nothing removed/)
  })

  it('while a Remove is on its way its button reads Removing… and is off', async () => {
    const { s } = await afterSame()
    let done
    ctx.current.removePastEntry = vi.fn(() => new Promise((r) => { done = r }))
    s.rerender()
    const going = removeBtn(s, NOV).props.onClick()
    s.rerender()
    expect(removeBtn(s, NOV).props.disabled).toBe(true)
    expect(textOf(removeBtn(s, NOV))).toBe('Removing…')
    done({ status: 'removed' }); await going
  })

  it('S1: a month holding the asked-for entry and another entry of the bill offers no Remove, and says it is left as it is', async () => {
    const extra = { id: 'phone_2026-11_x', templateKey: 'phone', year: 2026, month: 11, name: 'Comet Mobile', type: 'Expense', amount: -30, paid: false }
    const { s } = await afterSame([extra])
    expect(textOf(s.tree)).toContain('Nov 2026Already has 2 entries: $61, paid; $30, not marked paid. Left as it is.')
    expect(s.all((e) => e.type === 'button' && /^Remove the entry for Nov/.test(e.props['aria-label'] || ''))).toEqual([])
    // The Save's words name only the months whose lines have Remove.
    expect(textOf(s.tree)).toContain('Oct 2026 already has exactly the entry you asked for, so it is in.')
    expect(textOf(s.tree)).not.toContain('Oct 2026 and Nov 2026 already')
    // Oct, as asked and alone in its month, keeps its Remove.
    expect(removeBtn(s, 'Remove the entry for Oct 2026: $61, paid')).toBeTruthy()
  })
})

const { notePastWrote } = await import('../lib/pastAsked.js')
describe('after a Save whose Undo did not go through, and a month taken out elsewhere (lead 00:01 M2, S1b)', () => {
  it('a month this phone saved whose Undo did not go through says so and has Remove', () => {
    const data = { templateKey: 'phone', year: 2026, month: 11, name: 'Comet Mobile', type: 'Expense', amount: -61, paid: true }
    notePastWrote('phone', [{ id: 'phone_2026-11', data }])
    ctx.current = { ...ctx.current, instances: [{ id: 'phone_2026-11', ...data }], pastAsAsked: (id, d) => id === 'phone_2026-11' && JSON.stringify(d) === JSON.stringify(data), removePastEntry: vi.fn(async () => ({ status: 'removed' })) }
    const { s } = open()
    choose(s, '2026-11')
    expect(textOf(s.tree)).toContain('Nov 2026Has the entry this phone saved: $61, paid. Its Undo did not go through: Remove takes it out.Remove')
    expect(s.find((e) => e.type === 'button' && e.props['aria-label'] === 'Remove the entry for Nov 2026: $61, paid')).toBeTruthy()
  })

  it('S1b: once a month seen as asked loses its entry (another phone took it out), the Save\'s words no longer name it or its Remove', async () => {
    let sent
    ctx.current.instances = []
    ctx.current.addPastMonths = vi.fn(async (t, rows) => { sent = Object.fromEntries(rows.map((r) => [r.id, r.data])); return { status: 'saved', written: [], same: rows.map((r) => r.id), left: [] } })
    const { s } = open()
    choose(s, '2026-10')
    await save(s).props.onClick()
    const row = (id, m) => ({ id, templateKey: 'phone', year: 2026, month: m, name: 'Comet Mobile', type: 'Expense', ...sent[id] })
    ctx.current = { ...ctx.current, instances: [row('phone_2026-10', 10), row('phone_2026-11', 11)], pastAsAsked: (id, data) => ctx.current.instances.some((r) => r.id === id) && JSON.stringify(data) === JSON.stringify(sent[id]) }
    s.rerender()
    expect(textOf(s.tree)).toContain('Oct 2026 and Nov 2026 already have exactly the entries you asked for')
    // Another phone deletes Nov.
    ctx.current = { ...ctx.current, instances: [row('phone_2026-10', 10)] }
    s.rerender()
    expect(textOf(s.tree)).toContain('Oct 2026 already has exactly the entry you asked for, so it is in.')
    expect(textOf(s.tree)).not.toMatch(/Nov 2026 (already|and)|and Nov 2026 already/)
  })
})

// pastsave: a Save or Remove whose answer is slow, lost or never comes, the usage limit, and a tap
// turned away because one made before is still out. The sheet never ends one of them silently.
describe('no answer, the usage limit, and one made before still out', () => {
  const NOV_ROW = { id: 'phone_2026-11', templateKey: 'phone', year: 2026, month: 11, name: 'Comet Mobile', type: 'Expense', amount: -61, paid: true }
  const { id: _novId, ...NOV_DATA } = NOV_ROW
  const removeBtn = (s) => s.find((e) => e.type === 'button' && e.props['aria-label'] === 'Remove the entry for Nov 2026: $61, paid')
  const RESET = /Most often that is the free plan's daily limit, which starts again at midnight Pacific time: \d{1,2}:\d\d [AP]M (today|tomorrow), your time\./

  it('a Save of this bill from an earlier opening still waiting: Save stays off and the sheet says why and that it comes back; it comes back once that answer is in', () => {
    ctx.current.pastSaving = (key) => key === 'phone'
    const { s } = open()
    choose(s, '2026-11')
    expect(save(s).props.disabled).toBe(true)
    expect(textOf(save(s))).toBe('Save 1')
    expect(textOf(s.tree)).toContain("A Save of this bill made before is still waiting for the server's answer, for at most 30 seconds more. Save comes back on once it is in, and what it came to is said.")
    ctx.current = { ...ctx.current, pastSaving: () => false }
    s.rerender()
    expect(save(s).props.disabled).toBe(false)
    expect(textOf(s.tree)).not.toContain('made before is still waiting')
  })

  it('every way a Save can end with no result is said in words, and none says "refused" for the usage limit', async () => {
    const { outcomeText } = await import('./PastMonthsSheet.jsx')
    const label = (id) => ({ a: 'Oct 2026', b: 'Nov 2026' })[id]
    const at = Date.parse('2026-12-10T06:30:00Z')
    expect(outcomeText({ status: 'slow', written: [], left: [] }, label)).toBe('Not saved: 30 seconds passed with no answer from the server, so the app stopped waiting. The months had not been sent yet, so nothing was changed. What you typed is kept; tap Save again.')
    const limit = outcomeText({ status: 'limit', at, written: [], left: [] }, label)
    expect(limit).toMatch(/^Not saved: the database's usage limit was reached, so nothing was changed\. What you typed is kept\. Most often .+ Tap Save again after that\.$/)
    expect(limit).toMatch(RESET)
    expect(limit).not.toMatch(/refused/)
    expect(outcomeText({ status: 'unsure', why: 'slow', written: [], left: [] }, label)).toBe('Not sure it was saved: no answer came within 30 seconds after Save was sent, so this phone cannot tell whether the server took it. Once there is signal, the list shows what is there: a month that holds it reads "Has the entry you asked for", with Remove beside it. Save again adds only the months still missing. What you typed is kept.')
    const sentThenLimit = outcomeText({ status: 'unsure', why: 'limit', at, written: [], left: [] }, label)
    expect(sentThenLimit).toMatch(/^Not sure it was saved: the database's usage limit was reached while Save was being sent, so this phone cannot tell whether the server took it\./)
    expect(sentThenLimit).toMatch(RESET)
    // An earlier Save of the bill may have landed: never "nothing was changed", the limit still named.
    const earlier = outcomeText({ status: 'limit', at, written: [], left: [], unsure: true }, label)
    expect(earlier).toMatch(/^Not sure it was saved/)
    expect(earlier).toContain("This try sent nothing: the database's usage limit was reached.")
    expect(earlier).toMatch(RESET)
    expect(earlier).not.toMatch(/nothing was changed/)
  })

  it('a Save answered after the app stopped waiting: the "not sure" words give way to what landed, and its month says this phone saved it, with Remove and no Undo', async () => {
    ctx.current.instances = []
    ctx.current.addPastMonths = vi.fn(async () => ({ status: 'unsure', why: 'slow', written: [], same: [], left: [] }))
    const { s } = open()
    choose(s, '2026-11')
    await save(s).props.onClick()
    s.rerender()
    expect(textOf(s.tree)).toContain('Not sure it was saved: no answer came within 30 seconds after Save was sent')
    const { notePastLate } = await import('../lib/pastAsked.js')
    notePastLate('phone', [{ id: 'phone_2026-11', data: NOV_DATA }])
    ctx.current = { ...ctx.current, instances: [NOV_ROW], pastAsAsked: (id, d) => id === 'phone_2026-11' && JSON.stringify(d) === JSON.stringify(NOV_DATA) }
    s.rerender()
    expect(textOf(s.tree)).toContain('Saved after all: Nov 2026 went through once the server answered, after the app had stopped waiting. There is no Undo for it: Remove is beside it in the list.')
    expect(textOf(s.tree)).not.toContain('Not sure it was saved')
    expect(textOf(s.tree)).toContain('Nov 2026Has the entry this phone saved: $61, paid. Its Save was answered too late to offer an Undo: Remove takes it out.Remove')
    expect(removeBtn(s)).toBeTruthy()
  })

  describe('Remove', () => {
    // Nov 2026 saved by a Save whose answer was lost: on the list as asked, with Remove.
    function withRemove() {
      notePastWrote('phone', [{ id: 'phone_2026-11', data: NOV_DATA }])
      ctx.current = { ...ctx.current, instances: [NOV_ROW], pastAsAsked: (id, d) => id === 'phone_2026-11' && JSON.stringify(d) === JSON.stringify(NOV_DATA) }
      const { s } = open()
      choose(s, '2026-11')
      return s
    }
    it('turned away because a Remove of it made before is still out: said on its line, never silent', async () => {
      const s = withRemove()
      ctx.current.removePastEntry = vi.fn(async () => ({ status: 'busy' }))
      s.rerender()
      await removeBtn(s).props.onClick()
      s.rerender()
      expect(textOf(s.tree)).toContain("Not sent: a Remove of this entry made before is still waiting for the server's answer, for at most 30 seconds more. What it came to is said once it is in.")
      expect(removeBtn(s)).toBeTruthy()
    })
    it('a Remove of it from an earlier opening still out: its button reads Removing… and is off', () => {
      const s = withRemove()
      ctx.current = { ...ctx.current, pastRemoving: (id) => id === 'phone_2026-11' }
      s.rerender()
      expect(removeBtn(s).props.disabled).toBe(true)
      expect(textOf(removeBtn(s))).toBe('Removing…')
    })
    it('no answer before anything was sent, and the usage limit: each in words on its line, Remove kept', async () => {
      for (const [answer, words] of [
        [{ status: 'slow', sent: false, now: null }, /^Not removed: 30 seconds passed with no answer from the server, so the app stopped waiting\. Remove had not been sent yet, so nothing was changed\. Tap Remove again\.$/],
        [{ status: 'limit', at: Date.parse('2026-12-10T06:30:00Z'), sent: false, now: null }, /^Not removed: the database's usage limit was reached, so nothing was changed\. Most often .+ Tap Remove again after that\.$/],
        [{ status: 'unsure', why: 'slow', sent: false, now: null }, /^Not sure it was removed: no answer came within 30 seconds after Remove was sent, so this phone cannot tell whether the server took it\. Once there is signal, Nov 2026 shows what is there\.$/],
      ]) {
        _clearPastUnsure()
        const s = withRemove()
        ctx.current.removePastEntry = vi.fn(async () => answer)
        s.rerender()
        await removeBtn(s).props.onClick()
        s.rerender()
        const note = s.find((e) => e.props?.role === 'status' && /Remove/.test(textOf(e)))
        expect(textOf(note)).toMatch(words)
        expect(textOf(note)).not.toMatch(/refused/)
      }
    })
  })
})
