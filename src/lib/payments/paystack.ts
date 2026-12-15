/**
 * Minimal Paystack REST client — only what "request payment in chat"
 * needs: validate a key, initialize a transaction, verify one, and
 * check a webhook signature. Server-only (takes the secret key).
 */
import crypto from 'node:crypto'

const BASE = 'https://api.paystack.co'

export class PaystackError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'PaystackError'
  }
}

/** Currencies Paystack settles; all use 2 minor-unit digits. */
export const PAYSTACK_CURRENCIES = ['GHS', 'NGN', 'USD', 'ZAR', 'KES', 'XOF'] as const
export type PaystackCurrency = (typeof PAYSTACK_CURRENCIES)[number]

export function isPaystackCurrency(v: unknown): v is PaystackCurrency {
  return typeof v === 'string' && (PAYSTACK_CURRENCIES as readonly string[]).includes(v)
}

export function looksLikeSecretKey(key: string): boolean {
  return /^sk_(live|test)_[A-Za-z0-9]{20,}$/.test(key)
}

async function call<T>(secretKey: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
  })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const body: any = await res.json().catch(() => null)
  if (!res.ok || !body?.status) {
    throw new PaystackError(body?.message || `Paystack returned HTTP ${res.status}`, res.status)
  }
  return body.data as T
}

/** True when Paystack accepts the key (a cheap authenticated read). */
export async function validateSecretKey(secretKey: string): Promise<boolean> {
  try {
    await call(secretKey, '/transaction?perPage=1')
    return true
  } catch (err) {
    if (err instanceof PaystackError && (err.status === 401 || err.status === 403)) return false
    throw err
  }
}

export interface InitializeArgs {
  email: string
  amountMinor: number
  currency: string
  reference: string
  callbackUrl: string
  metadata?: Record<string, unknown>
  /** Limit the payment page to these channels, e.g. ['card'] when the card must be reusable. */
  channels?: string[]
}

export async function initializeTransaction(
  secretKey: string,
  a: InitializeArgs,
): Promise<{ authorization_url: string; access_code: string; reference: string }> {
  return call(secretKey, '/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email: a.email,
      amount: a.amountMinor,
      currency: a.currency,
      reference: a.reference,
      callback_url: a.callbackUrl,
      metadata: a.metadata,
      ...(a.channels ? { channels: a.channels } : {}),
    }),
  })
}

export interface VerifiedTransaction {
  id: number
  status: string // 'success' | 'failed' | 'abandoned' | 'ongoing' | 'pending' | 'reversed' …
  reference: string
  amount: number
  currency: string
  channel: string | null
  paid_at: string | null
  gateway_response?: string | null
  /** Present on card payments; reusable cards can be charged again with charge_authorization. */
  authorization?: {
    authorization_code?: string
    reusable?: boolean
    last4?: string
    brand?: string
    exp_month?: string
    exp_year?: string
    channel?: string
  } | null
  customer?: { email?: string } | null
}

export async function verifyTransaction(
  secretKey: string,
  reference: string,
): Promise<VerifiedTransaction | null> {
  try {
    return await call<VerifiedTransaction>(
      secretKey,
      `/transaction/verify/${encodeURIComponent(reference)}`,
    )
  } catch (err) {
    // 400/404 = Paystack has no completed attempt for this reference yet.
    if (err instanceof PaystackError && (err.status === 400 || err.status === 404)) return null
    throw err
  }
}

/** Paystack signs webhooks with HMAC-SHA512 of the raw body, keyed by the secret key. */
export function verifyWebhookSignature(rawBody: string, header: string | null, secretKey: string): boolean {
  if (!header) return false
  const expected = crypto.createHmac('sha512', secretKey).update(rawBody).digest('hex')
  const a = Buffer.from(header)
  const b = Buffer.from(expected)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

export { formatMinor, toMinorUnits } from './format'

export interface ChargeAuthorizationArgs {
  authorizationCode: string
  email: string
  amountMinor: number
  currency: string
  reference: string
  metadata?: Record<string, unknown>
}

/**
 * Charge a saved card again (recurring billing). Paystack answers with
 * the transaction; status 'success' still gets verified before use.
 */
export async function chargeAuthorization(secretKey: string, a: ChargeAuthorizationArgs): Promise<VerifiedTransaction> {
  return call<VerifiedTransaction>(secretKey, '/transaction/charge_authorization', {
    method: 'POST',
    body: JSON.stringify({
      authorization_code: a.authorizationCode,
      email: a.email,
      amount: a.amountMinor,
      currency: a.currency,
      reference: a.reference,
      metadata: a.metadata,
    }),
  })
}
