import { describe, it, expect } from 'vitest'
import { fmt, fmtSigned, fmtExact, fmtCents, isNegative, sumCents } from './money.js'

describe('whole-dollar rounding does not make false signs', () => {
  it('a sub-dollar negative reads $0, not -$0', () => {
    expect(fmtSigned(-0.4)).toBe('$0')
    expect(isNegative(-0.4)).toBe(false)
  })
  it('a real negative keeps its sign, and the sign follows the rounded figure', () => {
    expect(fmtSigned(-0.5)).toBe('-$1')
    expect(isNegative(-0.5)).toBe(true)
    expect(fmtSigned(-1234.2)).toBe('-$1,234')
    expect(fmtSigned(12.7)).toBe('$13')
  })
})

describe('fmtExact keeps cents when there are any', () => {
  it('whole amounts stay whole', () => {
    expect(fmtExact(100)).toBe('$100')
    expect(fmtExact(-1200)).toBe('$1,200')
  })
  it('three $10.40 bills show 10.40 each and 31.20 together', () => {
    expect(fmtExact(10.4)).toBe('$10.40')
    expect(fmtExact(sumCents([10.4, 10.4, 10.4]))).toBe('$31.20')
    expect(fmt(10.4)).toBe('$10') // the old whole-dollar view, for tiles
  })
  it('cents show on odd amounts and nothing else changes', () => {
    expect(fmtExact(143.27)).toBe('$143.27')
    expect(fmtExact(100.004)).toBe('$100')
    expect(fmtCents(143.27)).toBe('$143.27')
  })
})

describe('sumCents', () => {
  it('does not drift the way float addition does', () => {
    expect(0.1 + 0.2).not.toBe(0.3)
    expect(sumCents([0.1, 0.2])).toBe(0.3)
    expect(sumCents([])).toBe(0)
  })
})
