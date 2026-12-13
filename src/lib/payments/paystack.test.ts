import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { formatMinor, looksLikeSecretKey, toMinorUnits, verifyWebhookSignature } from './paystack'

describe('toMinorUnits', () => {
  it('converts major-unit strings and numbers to minor units', () => {
    expect(toMinorUnits('150')).toBe(15000)
    expect(toMinorUnits('150.5')).toBe(15050)
    expect(toMinorUnits('0.01')).toBe(1)
    expect(toMinorUnits(12.25)).toBe(1225)
    expect(toMinorUnits(' 99.99 ')).toBe(9999)
  })

  it('rejects zero, negatives, too many decimals and junk', () => {
    for (const bad of ['0', '0.00', '-5', '1.234', 'abc', '', '1,000', null, undefined, {}]) {
      expect(toMinorUnits(bad)).toBeNull()
    }
  })
})

describe('formatMinor', () => {
  it('formats with the currency symbol and thousands separators', () => {
    expect(formatMinor(15050, 'GHS')).toBe('GH₵150.50')
    expect(formatMinor(123456789, 'NGN')).toBe('₦1,234,567.89')
    expect(formatMinor(100, 'EUR')).toBe('EUR 1.00')
  })
})

describe('looksLikeSecretKey', () => {
  it('accepts live and test secret keys, not public keys', () => {
    expect(looksLikeSecretKey('sk_live_' + 'a'.repeat(40))).toBe(true)
    expect(looksLikeSecretKey('sk_test_' + 'b'.repeat(40))).toBe(true)
    expect(looksLikeSecretKey('pk_live_' + 'a'.repeat(40))).toBe(false)
    expect(looksLikeSecretKey('sk_live_short')).toBe(false)
  })
})

describe('verifyWebhookSignature', () => {
  const secret = 'sk_test_' + 'x'.repeat(40)
  const body = JSON.stringify({ event: 'charge.success', data: { reference: 'wcr_abc' } })
  const good = crypto.createHmac('sha512', secret).update(body).digest('hex')

  it('accepts the HMAC-SHA512 Paystack sends', () => {
    expect(verifyWebhookSignature(body, good, secret)).toBe(true)
  })

  it('rejects a missing, wrong or tampered signature', () => {
    expect(verifyWebhookSignature(body, null, secret)).toBe(false)
    expect(verifyWebhookSignature(body, 'deadbeef', secret)).toBe(false)
    expect(verifyWebhookSignature(body + ' ', good, secret)).toBe(false)
    expect(verifyWebhookSignature(body, good, 'sk_test_' + 'y'.repeat(40))).toBe(false)
  })
})
