import { describe, expect, it } from 'vitest'
import { tokenExpiryState } from './token-expiry'
import { expiryFromSeconds } from './embedded-signup'

const now = Date.parse('2026-12-14T12:00:00Z')
const inDays = (d: number) => new Date(now + d * 86_400_000).toISOString()

describe('tokenExpiryState', () => {
  it('is quiet with no expiry or a far one', () => {
    expect(tokenExpiryState(null, now)).toEqual({ kind: 'ok' })
    expect(tokenExpiryState(undefined, now)).toEqual({ kind: 'ok' })
    expect(tokenExpiryState('not a date', now)).toEqual({ kind: 'ok' })
    expect(tokenExpiryState(inDays(45), now)).toEqual({ kind: 'ok' })
  })

  it('warns inside the last 10 days, rounding part days up', () => {
    expect(tokenExpiryState(inDays(10), now)).toEqual({ kind: 'soon', daysLeft: 10 })
    expect(tokenExpiryState(inDays(0.2), now)).toEqual({ kind: 'soon', daysLeft: 1 })
  })

  it('reports an expired token', () => {
    expect(tokenExpiryState(inDays(0), now)).toEqual({ kind: 'expired' })
    expect(tokenExpiryState(inDays(-3), now)).toEqual({ kind: 'expired' })
  })
})

describe('expiryFromSeconds', () => {
  it('reads expires_in and expires_at', () => {
    expect(expiryFromSeconds(5_184_000, now, 'relative')).toBe(inDays(60))
    expect(expiryFromSeconds(now / 1000 + 86_400, now, 'absolute')).toBe(inDays(1))
  })

  it('treats 0 as never and a missing value as unknown', () => {
    expect(expiryFromSeconds(0, now, 'absolute')).toBeNull()
    expect(expiryFromSeconds(undefined, now, 'relative')).toBeUndefined()
    expect(expiryFromSeconds('x', now, 'relative')).toBeUndefined()
  })
})
