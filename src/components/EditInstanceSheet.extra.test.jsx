// The row sheet's "+ Add an extra charge" form: adding an entry while the row
// holds a change not saved yet must not throw that change away. Made-up household.
import { describe, it, expect, vi } from 'vitest'

vi.mock('react', async (orig) => (await import('../testing/mountForm.js')).shimReact(await orig()))
const ctx = { current: null }
vi.mock('../lib/DataContext', () => ({ useData: () => ctx.current }))

const { mount, textOf } = await import('../testing/mountForm.js')
const { EditInstanceSheet, AdhocForm } = await import('./EditInstanceSheet.jsx')
const { AmountEditor, Sheet, Toggle, TextInput } = await import('./ui.jsx')

const hoa = { key: 'harbor-hoa', name: 'Harbor Flat HOA', type: 'Expense', category: 'Harbor Flat', active: true }
const dec = { id: 'harbor-hoa_2026-12', templateKey: 'harbor-hoa', year: 2026, month: 12, seq: 1, name: 'Harbor Flat HOA',
  category: 'Harbor Flat', type: 'Expense', amount: -210, paid: false, dueDay: 20, notes: '' }
const open = (inst = dec) => {
  const onClose = vi.fn()
  ctx.current = { instances: [inst], templateFor: () => hoa, updateInstance: vi.fn(), deleteInstance: vi.fn(), addAdhoc: vi.fn() }
  return { s: mount(EditInstanceSheet, { inst, onClose }), onClose }
}
const addExtra = (s) => {
  s.button('+ Add an extra charge or credit for this bill →').props.onClick()
  s.find((e) => e.type === AdhocForm).props.onDone()
}

describe('adding an extra entry from the row sheet', () => {
  it('with nothing changed in the row, the sheet closes as before', () => {
    const { s, onClose } = open()
    addExtra(s)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a typed figure not saved yet keeps the sheet open, the figure still in it, and says so', () => {
    const { s, onClose } = open()
    const ed = s.find((e) => e.type === AmountEditor)
    ed.props.onType('225')
    ed.props.onCommit('225')
    addExtra(s)
    expect(onClose).not.toHaveBeenCalled()
    expect(s.find((e) => e.type === AmountEditor).props.value).toBe('225')
    expect(textOf(s.tree)).toContain('Extra entry added. Your changes above are not saved yet: Save keeps them, Cancel drops them.')
    s.button('Save').props.onClick()
    expect(ctx.current.updateInstance).toHaveBeenCalledWith(dec, expect.objectContaining({ amount: 225 }))
  })

  it('a figure still being typed (not left yet) counts as a change too', () => {
    const { s, onClose } = open()
    s.find((e) => e.type === AmountEditor).props.onType('22')
    addExtra(s)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('a note, a day or the paid mark changed keeps it open as well', () => {
    for (const change of [
      (s) => s.all((e) => e.type === TextInput)[1].props.onChange({ target: { value: 'gate fee' } }),
      (s) => s.all((e) => e.type === TextInput)[0].props.onChange({ target: { value: '21' } }),
      (s) => s.find((e) => e.type === Toggle).props.onChange(true),
    ]) {
      const { s, onClose } = open()
      change(s)
      addExtra(s)
      expect(onClose).not.toHaveBeenCalled()
    }
  })

  it('tells the sheet it holds a change, so a tap on the dimmed area keeps it', () => {
    const { s } = open()
    expect(s.find((e) => e.type === Sheet).props.dirty).toBe(false)
    s.all((e) => e.type === TextInput)[1].props.onChange({ target: { value: 'gate fee' } })
    expect(s.find((e) => e.type === Sheet).props.dirty).toBe(true)
  })
})

// Sheets keep unsaved typing aside between openings (lib/drafts.js): each test starts with none.
import { beforeEach as startEach } from 'vitest'
import { _clearDrafts } from '../lib/drafts.js'
startEach(() => _clearDrafts())

describe('the "extra entry added" line belongs to one opening', () => {
  it('opened fresh it is not there; closed and opened again after it showed, it is gone', () => {
    const { s, onClose } = open()
    const line = 'Extra entry added. Your changes above are not saved yet'
    expect(textOf(s.tree)).not.toContain(line)
    s.find((e) => e.type === AmountEditor).props.onType('225')
    addExtra(s)
    expect(textOf(s.tree)).toContain(line)
    s.rerender({ inst: null, onClose })
    s.rerender({ inst: dec, onClose })
    expect(textOf(s.tree)).not.toContain(line)
  })
})
