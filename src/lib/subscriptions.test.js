import { describe, it, expect } from 'vitest'
import { isSubscription, countsAsSaved } from '../views/Subscriptions'

const bill = (name, category = 'Bills') => ({ name, category })

describe('isSubscription', () => {
  it('keeps real streaming names and the Subscription category', () => {
    for (const n of ['Netflix', 'HBO Max', 'Max', 'Amazon Prime', 'Prime Video', 'Apple TV+', 'Disney+', 'YouTube Premium']) {
      expect(isSubscription(bill(n)), n).toBe(true)
    }
    for (const n of ['YouTubeTV', 'DisneyPlus', 'HBOMax', 'AppleTV', 'appletv+', 'ParamountPlus', 'PrimeVideo']) {
      expect(isSubscription(bill(n)), n).toBe(true)
    }
    expect(isSubscription(bill('Cloud Storage', 'Subscription'))).toBe(true)
    expect(isSubscription(bill('Apple Card', 'Subscription'))).toBe(true)
  })

  it('does not match hint words buried inside other names', () => {
    for (const n of ['Maxwell Plumbing', 'Primerica Life', 'CarMax Auto', 'Applebees', 'Elm Street Pineapple Co']) {
      expect(isSubscription(bill(n)), n).toBe(false)
    }
  })

  it('does not treat card, loan or policy payments as subscriptions', () => {
    for (const n of ['Apple Card', 'Prime Visa', 'Prime Visa Payment', 'Max Auto Loan']) {
      expect(isSubscription(bill(n)), n).toBe(false)
    }
  })
})

describe('countsAsSaved', () => {
  it('counts only cancelled items that billed within the last 12 months', () => {
    expect(countsAsSaved({ monthsSince: 0 })).toBe(true)
    expect(countsAsSaved({ monthsSince: 12 })).toBe(true)
    expect(countsAsSaved({ monthsSince: 13 })).toBe(false)
    expect(countsAsSaved({ monthsSince: 90 })).toBe(false)
    expect(countsAsSaved({ monthsSince: null })).toBe(false)
  })
})
