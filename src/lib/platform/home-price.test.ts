import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatHomePrice, formatMonthlyAmount } from './home-price'

describe('formatMonthlyAmount', () => {
  it('shows cedis without pesewas when whole', () => {
    expect(formatMonthlyAmount(29000, 'GHS')).toBe('GH₵290')
  })
  it('keeps pesewas when there are any', () => {
    expect(formatMonthlyAmount(29050, 'GHS')).toBe('GH₵290.50')
  })
  it('formats dollars', () => {
    expect(formatMonthlyAmount(2900, 'USD')).toBe('$29')
  })
})

describe('formatHomePrice', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('is null while billing is off', () => {
    vi.stubEnv('PLATFORM_PAYSTACK_SECRET_KEY', '')
    expect(formatHomePrice()).toBeNull()
  })
})
