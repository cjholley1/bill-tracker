import { describe, it, expect } from 'vitest'
import { fmt, fmtSigned, fmtExact, fmtCents, isNegative, sumCents, parseAmount, amountProblem, amountText, plainNumber } from './money.js'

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

describe('parseAmount reads the whole text or nothing (S16, S75)', () => {
  it('plain figures as before', () => {
    expect(parseAmount('1234.56')).toBe(1234.56)
    expect(parseAmount('$1,234.56')).toBe(1234.56)
    expect(parseAmount(' 85 ')).toBe(85)
    expect(parseAmount('.5')).toBe(0.5)
    expect(parseAmount('12.')).toBe(12)
    expect(parseAmount('-20')).toBe(-20)
    expect(parseAmount('(20)')).toBe(-20)
    expect(parseAmount('($1,200.50)')).toBe(-1200.5)
    expect(parseAmount(2048.2999999999997)).toBe(2048.3)
  })
  it('blank is null', () => {
    expect(parseAmount('')).toBe(null)
    expect(parseAmount('   ')).toBe(null)
    expect(parseAmount(null)).toBe(null)
    expect(parseAmount('=')).toBe(null)
  })
  it('the = math still works, and x and ÷ are multiply and divide', () => {
    expect(parseAmount('=1200/12')).toBe(100)
    expect(parseAmount('=1200/12+5')).toBe(105)
    expect(parseAmount('=1200 x 2')).toBe(2400)
    expect(parseAmount('=1200 × 2')).toBe(2400)
    expect(parseAmount('=90 ÷ 4')).toBe(22.5)
    expect(parseAmount('=(100+20)*2')).toBe(240)
    expect(parseAmount('=(50)')).toBe(50)
    expect(parseAmount('=1,200/12')).toBe(100)
    expect(parseAmount('=10/3')).toBe(3.33)
  })
  it('an expression without = is worked out, not cut short at the operator', () => {
    expect(parseAmount('100+20')).toBe(120)
    expect(parseAmount('12-3')).toBe(9)
    expect(parseAmount('45.10 + 12.35')).toBe(57.45)
    expect(parseAmount('2*-3')).toBe(-6)
  })
  it('text it cannot fully read is null, never a shortened number', () => {
    for (const s of ['12abc', '1.2.3', '=50%', '50%', '=1200 12', '1 200', '12,50', '1,2345',
      '100+', '=1200 x', '(20', '1/0', '$', '.', 'abc', '=abc', '1e5', '100+20=', '==5', '5$']) {
      expect(parseAmount(s), s).toBe(null)
    }
  })
})

describe('amountProblem says what the field should flag', () => {
  it('blank and good figures are fine', () => {
    expect(amountProblem('')).toBe(null)
    expect(amountProblem('120.50')).toBe(null)
    expect(amountProblem('100+20')).toBe(null)
  })
  it('unreadable text is flagged', () => {
    expect(amountProblem('12abc')).toBe('unreadable')
    expect(amountProblem('=50%')).toBe('unreadable')
  })
  it('a typed negative is flagged where the type sets the sign, allowed where it may not', () => {
    expect(amountProblem('-20')).toBe('negative')
    expect(amountProblem('(20)')).toBe('negative')
    expect(amountProblem('=5-10')).toBe('negative')
    expect(amountProblem('-20', { allowNegative: true })).toBe(null)
  })
})

describe('a field that shows the sign shows what is stored', () => {
  it('a negative balance keeps its minus, and round-trips', () => {
    expect(amountText(-250.25, { signed: true })).toBe('-250.25')
    expect(parseAmount(amountText(-250.25, { signed: true }))).toBe(-250.25)
    expect(amountText(250.25, { signed: true })).toBe('250.25')
    expect(amountText(-0.001, { signed: true })).toBe('0')
    expect(amountText(-125)).toBe('125')
  })
})

describe('plainNumber reads a plain figure or refuses it', () => {
  it('reads digits, $, thousands commas, % and keeps every decimal', () => {
    expect(plainNumber('6.125')).toBe(6.125)
    expect(plainNumber('6.125%')).toBe(6.125)
    expect(plainNumber('$198,000')).toBe(198000)
    expect(plainNumber('1,250,000.5')).toBe(1250000.5)
    expect(plainNumber(' 8 ')).toBe(8)
    expect(plainNumber('.5')).toBe(0.5)
    expect(plainNumber('12.')).toBe(12)
    expect(plainNumber(0)).toBe(0)
    expect(plainNumber('0')).toBe(0)
  })
  it('blank is not set', () => {
    expect(plainNumber('')).toBe(null)
    expect(plainNumber(null)).toBe(null)
    expect(plainNumber('   ')).toBe(null)
  })
  it('anything else is refused, never read as another number', () => {
    for (const s of ['12abc', '12,50', '5,0000', '(500)', '100+20', '5-', '--5', '1e5', '1.2.3', '$', '%', '-', '12 000'])
      expect(plainNumber(s)).toBe(undefined)
  })
  it('a leading minus is read, so a stored negative figure does not block its own form', () => {
    expect(plainNumber('-5')).toBe(-5)
    expect(plainNumber('-$1,250.5')).toBe(-1250.5)
    expect(Object.is(plainNumber('-0'), 0)).toBe(true)
  })
})

describe('amountText is a stored figure to the cent', () => {
  it('keeps cents and drops float noise', () => {
    expect(amountText(4312.57)).toBe('4312.57')
    expect(amountText(2048.2999999999997)).toBe('2048.30')
    expect(amountText(-125)).toBe('125')
    expect(amountText(10.5)).toBe('10.50')
    expect(amountText(0)).toBe('0')
    expect(amountText(null)).toBe('')
  })
  it('round-trips through parseAmount to the same cents', () => {
    for (const n of [4312.57, 2048.3, 0.3, 1234.4, 99999.99, 7]) {
      expect(parseAmount(amountText(n))).toBe(n)
    }
  })
})
