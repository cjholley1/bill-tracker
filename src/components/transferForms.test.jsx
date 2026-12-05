// The three places a transfer's figure is entered, pressed through their own
// handlers (testing/mountForm.js): the month's row sheet, the extra-entry form
// and the bill sheet. Each asks for a direction in words and stores it in the
// owner's convention: money INTO savings is a NEGATIVE transfer.
import { describe, it, expect, vi } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))
vi.mock('../lib/useToday', () => ({ useToday: () => ({ y: 2030, m: 6, day: 12 }) }))

const { mount } = await import('../testing/mountForm.js')
const { EditInstanceSheet, AdhocForm } = await import('./EditInstanceSheet.jsx')
const { TemplateSheet } = await import('../views/Templates.jsx')
const { SavingsDirection } = await import('./SavingsDirection.jsx')
const { AmountEditor, Toggle } = await import('./ui.jsx')

const save = { key: 'save', name: 'MONTHLY SAVE', type: 'Transfer', category: 'Transfer', active: true, frequency: 'monthly', dueDay: 2, amount: -500, savingsContribution: true }
const power = { key: 'power', name: 'POWER', type: 'Expense', category: 'Bill', active: true, frequency: 'monthly', dueDay: 9, amount: -90 }
const row = (t, amount, extra = {}) => ({ id: `${t.key}_2030-06`, templateKey: t.key, year: 2030, month: 6, name: t.name,
  category: t.category, type: t.type, amount, paid: false, dueDay: t.dueDay, ...extra })
const picker = (form) => form.find((e) => e.type === SavingsDirection)
const data = (extra) => ({ templates: [save, power], templateFor: (k) => [save, power].find((t) => t.key === k),
  updateInstance: vi.fn(), deleteInstance: vi.fn(), addAdhoc: vi.fn(), saveTemplate: vi.fn(), addTemplate: vi.fn(), ...extra })

describe("a month's row sheet for a transfer", () => {
  const open = (inst) => { ctx.current = data(); return mount(EditInstanceSheet, { inst, onClose: () => {} }) }

  it('opens on the way the row moved money and saves it unchanged', async () => {
    const sheet = open(row(save, -500))
    expect(picker(sheet).props.value).toBe('to')
    await sheet.button('Save').props.onClick()
    expect(ctx.current.updateInstance.mock.calls[0][1].amount).toBe(-500)

    const back = open(row(save, 300))
    expect(picker(back).props.value).toBe('from')
    await back.button('Save').props.onClick()
    expect(ctx.current.updateInstance.mock.calls[0][1].amount).toBe(300)
  })

  it('stores the way chosen in words', async () => {
    const sheet = open(row(save, -500))
    picker(sheet).props.onChange('from')
    await sheet.button('Save').props.onClick()
    expect(ctx.current.updateInstance.mock.calls[0][1].amount).toBe(500)
  })
})

describe('the extra-entry form on a transfer', () => {
  const open = (template) => {
    const addAdhoc = vi.fn()
    const form = mount(AdhocForm, { template, y: 2030, m: 6, onDone: () => {}, onCancel: () => {}, addAdhoc })
    return { form, addAdhoc, entry: () => addAdhoc.mock.calls[0][3] }
  }

  it('records an extra transfer as already paid, unless told it is still to do', async () => {
    const a = open(save)
    expect(a.form.find((e) => e.type === Toggle).props).toMatchObject({ checked: true, label: 'Already paid' })
    a.form.find((e) => e.type === AmountEditor).props.onCommit('75')
    await a.form.button('Add').props.onClick()
    expect(a.entry()).toMatchObject({ amount: -75, paid: true, isCredit: false })

    const b = open(save)
    picker(b.form).props.onChange('from')
    b.form.find((e) => e.type === AmountEditor).props.onCommit('40')
    b.form.find((e) => e.type === Toggle).props.onChange(false)
    await b.form.button('Add').props.onClick()
    expect(b.entry()).toMatchObject({ amount: 40, paid: false, isCredit: false })
  })

  it('on a bill it is an extra charge, unpaid, with no switch and no direction', async () => {
    const c = open(power)
    expect(c.form.all((e) => e.type === Toggle || e.type === SavingsDirection)).toHaveLength(0)
    c.form.find((e) => e.type === AmountEditor).props.onCommit('20')
    await c.form.button('Add').props.onClick()
    expect(c.entry()).toMatchObject({ amount: 20, paid: false, isCredit: false })
  })
})

describe('the bill sheet for a transfer', () => {
  const open = (t) => { ctx.current = data(); return mount(TemplateSheet, { t, onClose: () => {} }) }
  const saved = () => ctx.current.saveTemplate.mock.calls[0][1]

  it('opens on the way its usual amount moves money, To savings when it has none', () => {
    expect(picker(open(save)).props.value).toBe('to')
    expect(picker(open({ ...save, amount: 430 })).props.value).toBe('from')
    expect(picker(open({ ...save, amount: 0 })).props.value).toBe('to')
  })

  it('saves the usual amount in the way chosen', async () => {
    const same = open(save)
    await same.button('Save').props.onClick()
    expect(saved().amount).toBe(-500)

    const back = open(save)
    picker(back).props.onChange('from')
    await back.button('Save').props.onClick()
    expect(saved().amount).toBe(500)
  })
})
