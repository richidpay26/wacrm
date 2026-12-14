import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseSelfSetup, signupCommissionBps } from './businesses'

describe('parseSelfSetup', () => {
  it('accepts a valid setup and fills defaults', () => {
    expect(parseSelfSetup({ business_name: '  Mama Put  ', business_type: 'restaurant' })).toEqual({
      business_name: 'Mama Put',
      business_type: 'restaurant',
      currency: 'USD',
      timezone: 'UTC',
    })
  })

  it('upper-cases the currency and keeps a real timezone', () => {
    const r = parseSelfSetup({ business_name: 'Shop', business_type: 'shop', currency: 'ghs', timezone: 'Africa/Accra' })
    expect(r).toMatchObject({ currency: 'GHS', timezone: 'Africa/Accra' })
  })

  it('rejects bad input', () => {
    expect(typeof parseSelfSetup({ business_type: 'shop' })).toBe('string')
    expect(typeof parseSelfSetup({ business_name: 'x'.repeat(61), business_type: 'shop' })).toBe('string')
    expect(typeof parseSelfSetup({ business_name: 'A', business_type: 'casino' })).toBe('string')
    expect(typeof parseSelfSetup({ business_name: 'A', business_type: 'shop', currency: 'CEDI' })).toBe('string')
    expect(typeof parseSelfSetup({ business_name: 'A', business_type: 'shop', timezone: 'Mars/Base' })).toBe('string')
    expect(typeof parseSelfSetup(null)).toBe('string')
  })
})

describe('signupCommissionBps', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('is 0 when unset or invalid', () => {
    vi.stubEnv('PLATFORM_SIGNUP_COMMISSION_PERCENT', '')
    expect(signupCommissionBps()).toBe(0)
    vi.stubEnv('PLATFORM_SIGNUP_COMMISSION_PERCENT', 'lots')
    expect(signupCommissionBps()).toBe(0)
  })

  it('turns a percent into basis points', () => {
    vi.stubEnv('PLATFORM_SIGNUP_COMMISSION_PERCENT', '2.5')
    expect(signupCommissionBps()).toBe(250)
  })
})
