/**
 * Minimal Ziina REST client (UAE). Server-only: takes the business's
 * access token, made at ziina.com/business/connect ("Other builder or
 * custom"), which carries every scope.
 *
 * Ziina has no test keys. Test payments are a flag on each payment
 * intent; any card works and no money moves.
 * Docs: https://docs.ziina.com
 */
import crypto from 'node:crypto'

const BASE = 'https://api-v2.ziina.com/api'

export class ZiinaError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'ZiinaError'
  }
}

/**
 * Currencies Ziina charges in (it settles to AED). BHD, KWD and OMR are
 * left out: they have three decimals and our amounts have two.
 */
export const ZIINA_CURRENCIES = ['AED', 'USD', 'EUR', 'GBP', 'SAR', 'QAR', 'INR'] as const

/** Ziina refuses payments under 2 AED. */
export const ZIINA_MIN_AED_MINOR = 200

/** Webhooks only come from these addresses (docs.ziina.com, webhooks). */
export const ZIINA_WEBHOOK_IPS = ['3.29.184.186', '3.29.190.95', '20.233.47.127', '13.202.161.181']

export function looksLikeZiinaToken(token: string): boolean {
  return /^[A-Za-z0-9._~+/=-]{20,4096}$/.test(token)
}

async function call<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
  })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const body: any = await res.json().catch(() => null)
  if (!res.ok) throw new ZiinaError(body?.message || body?.latest_error?.message || `Ziina returned HTTP ${res.status}`, res.status)
  return body as T
}

/**
 * True when Ziina accepts the token. Reads a payment intent that cannot
 * exist: a good token gets "not found", a bad one 401/403. Nothing is created.
 */
export async function validateZiinaToken(token: string): Promise<boolean> {
  try {
    await call(token, `/payment_intent/${crypto.randomUUID()}`)
    return true
  } catch (err) {
    if (err instanceof ZiinaError && (err.status === 401 || err.status === 403)) return false
    if (err instanceof ZiinaError && err.status < 500) return true
    throw err
  }
}

export type ZiinaStatus =
  | 'requires_payment_instrument'
  | 'requires_user_action'
  | 'pending'
  | 'completed'
  | 'failed'
  | 'canceled'

export interface ZiinaPaymentIntent {
  id: string
  amount: number
  currency_code: string
  status: ZiinaStatus
  redirect_url?: string
  created_at?: string
  latest_error?: { message?: string; code?: string } | null
  card_details?: { brand?: string; last4?: string } | null
}

export async function createPaymentIntent(
  token: string,
  a: { amountMinor: number; currency: string; message: string; successUrl: string; cancelUrl: string; failureUrl: string; test: boolean },
): Promise<ZiinaPaymentIntent> {
  return call<ZiinaPaymentIntent>(token, '/payment_intent', {
    method: 'POST',
    body: JSON.stringify({
      amount: a.amountMinor,
      currency_code: a.currency,
      message: a.message.slice(0, 200),
      success_url: a.successUrl,
      cancel_url: a.cancelUrl,
      failure_url: a.failureUrl,
      test: a.test,
    }),
  })
}

/** Null when Ziina has no such intent (bad id). */
export async function getPaymentIntent(token: string, id: string): Promise<ZiinaPaymentIntent | null> {
  try {
    return await call<ZiinaPaymentIntent>(token, `/payment_intent/${encodeURIComponent(id)}`)
  } catch (err) {
    if (err instanceof ZiinaError && (err.status === 400 || err.status === 404)) return null
    throw err
  }
}

/**
 * Points the business's Ziina webhook at us. Ziina keeps ONE webhook URL
 * per account, so this replaces any other the business had set.
 */
export async function registerWebhook(token: string, url: string, secret: string): Promise<void> {
  const body = await call<{ success?: boolean; error?: string }>(token, '/webhook', {
    method: 'POST',
    body: JSON.stringify({ url, secret }),
  })
  if (body?.success === false) throw new ZiinaError(body.error || 'Ziina refused the webhook.', 400)
}

/** Ziina signs with hex HMAC-SHA256 of the raw body, keyed by the secret we registered. */
export function verifyZiinaSignature(rawBody: string, header: string | null, secret: string): boolean {
  if (!header) return false
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
  const a = Buffer.from(header.trim().toLowerCase())
  const b = Buffer.from(expected)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
