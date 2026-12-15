import crypto from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { looksLikeZiinaToken, validateZiinaToken, verifyZiinaSignature } from './ziina'
import { amountProblem, checkCheckout, createCheckout, currencySupported, type Gateway } from './gateway'

const ziina: Gateway = { provider: 'ziina', secret: 'tok_abcdefghijklmnopqrstuvwxyz', currency: 'AED', testMode: true, isActive: true }

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => vi.unstubAllGlobals())

describe('Ziina webhook signature', () => {
  const body = '{"event":"payment_intent.status.updated","data":{"id":"pi_1"}}'
  const sig = crypto.createHmac('sha256', 'shh').update(body).digest('hex')
  it('accepts the hex HMAC-SHA256 of the raw body, in either case', () => {
    expect(verifyZiinaSignature(body, sig, 'shh')).toBe(true)
    expect(verifyZiinaSignature(body, sig.toUpperCase(), 'shh')).toBe(true)
  })
  it('refuses a wrong secret, a changed body or no header', () => {
    expect(verifyZiinaSignature(body, sig, 'other')).toBe(false)
    expect(verifyZiinaSignature(body + ' ', sig, 'shh')).toBe(false)
    expect(verifyZiinaSignature(body, null, 'shh')).toBe(false)
  })
})

describe('Ziina tokens', () => {
  it('rejects obvious junk before calling Ziina', () => {
    expect(looksLikeZiinaToken('short')).toBe(false)
    expect(looksLikeZiinaToken('has spaces in the middle of it ok')).toBe(false)
    expect(looksLikeZiinaToken('eyJhbGciOiJSUzI1NiJ9.payload.signature-part_x')).toBe(true)
  })
  it('a 404 for a made-up intent means the token works; 401 means it does not', async () => {
    mockFetch(404, { message: 'not found' })
    expect(await validateZiinaToken('tok')).toBe(true)
    mockFetch(401, { message: 'unauthorized' })
    expect(await validateZiinaToken('tok')).toBe(false)
  })
})

describe('gateway rules', () => {
  it('Ziina takes AED 2 and up; Paystack has no such floor here', () => {
    expect(amountProblem('ziina', 199, 'AED')).toMatch(/AED 2.00/)
    expect(amountProblem('ziina', 200, 'AED')).toBeNull()
    expect(amountProblem('paystack', 100, 'GHS')).toBeNull()
  })
  it('each gateway only takes its own currencies', () => {
    expect(currencySupported('ziina', 'AED')).toBe(true)
    expect(currencySupported('ziina', 'GHS')).toBe(false)
    expect(currencySupported('ziina', 'OMR')).toBe(false)
    expect(currencySupported('paystack', 'AED')).toBe(false)
    expect(currencySupported('paystack', 'GHS')).toBe(true)
  })
})

describe('Ziina checkout', () => {
  it('creates a test payment intent that returns to our page with our reference', async () => {
    const fn = mockFetch(200, { id: 'pi_123', amount: 5000, currency_code: 'AED', status: 'requires_payment_instrument', redirect_url: 'https://pay.ziina.com/x' })
    const out = await createCheckout(ziina, {
      reference: 'wcr_abc',
      amountMinor: 5000,
      currency: 'AED',
      description: 'Order #12',
      customerName: 'Sara',
      email: 'x@y.z',
      siteBase: 'https://crm.example.com',
      source: 'wacrm',
    })
    expect(out).toEqual({ url: 'https://pay.ziina.com/x', providerRef: 'pi_123' })
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api-v2.ziina.com/api/payment_intent')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${ziina.secret}`)
    const sent = JSON.parse(String(init.body))
    expect(sent).toMatchObject({ amount: 5000, currency_code: 'AED', message: 'Order #12', test: true })
    expect(sent.success_url).toBe('https://crm.example.com/pay/return?reference=wcr_abc')
    expect(sent.cancel_url).toBe(sent.success_url)
  })
  it('refuses an amount under AED 2 without calling Ziina', async () => {
    const fn = mockFetch(200, {})
    await expect(
      createCheckout(ziina, { reference: 'r', amountMinor: 150, currency: 'AED', description: 'd', customerName: '', email: '', siteBase: 'https://a.b', source: 's' }),
    ).rejects.toThrow(/AED 2/)
    expect(fn).not.toHaveBeenCalled()
  })
  it('maps intent status to paid, pending or failed', async () => {
    mockFetch(200, { id: 'pi_1', amount: 5000, currency_code: 'AED', status: 'completed', card_details: { brand: 'VISA' } })
    expect(await checkCheckout(ziina, { reference: 'r', providerRef: 'pi_1' })).toMatchObject({ state: 'paid', amountMinor: 5000, currency: 'AED', txnId: 'pi_1', channel: 'card (VISA)' })
    mockFetch(200, { id: 'pi_1', amount: 5000, currency_code: 'AED', status: 'pending' })
    expect((await checkCheckout(ziina, { reference: 'r', providerRef: 'pi_1' })).state).toBe('pending')
    mockFetch(200, { id: 'pi_1', amount: 5000, currency_code: 'AED', status: 'canceled' })
    expect((await checkCheckout(ziina, { reference: 'r', providerRef: 'pi_1' })).state).toBe('failed')
    expect((await checkCheckout(ziina, { reference: 'r', providerRef: null })).state).toBe('pending')
  })
})
