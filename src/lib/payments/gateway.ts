/**
 * One face for the payment gateways a business can connect: Paystack
 * (Ghana, Nigeria, Kenya, South Africa...) or Ziina (UAE). Each account
 * has at most one, in payment_configs. Everything that takes a customer's
 * money (payment links in chat, WhatsApp orders, booking deposits) makes
 * its checkout here, and confirmPayment() checks it here.
 *
 * Server-only: holds the decrypted secret.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { initializeTransaction, isPaystackCurrency, PaystackError, verifyTransaction } from './paystack'
import { createPaymentIntent, getPaymentIntent, ZIINA_CURRENCIES, ZIINA_MIN_AED_MINOR, ZiinaError } from './ziina'
import { formatMinor } from './format'

export type PaymentProvider = 'paystack' | 'ziina'

export const PROVIDER_NAMES: Record<PaymentProvider, string> = { paystack: 'Paystack', ziina: 'Ziina' }

export function isProvider(v: unknown): v is PaymentProvider {
  return v === 'paystack' || v === 'ziina'
}

export function providerCurrencies(p: PaymentProvider): readonly string[] {
  return p === 'ziina' ? ZIINA_CURRENCIES : ['GHS', 'NGN', 'USD', 'ZAR', 'KES', 'XOF']
}

export function currencySupported(p: PaymentProvider, currency: string): boolean {
  return p === 'ziina' ? (ZIINA_CURRENCIES as readonly string[]).includes(currency) : isPaystackCurrency(currency)
}

export interface Gateway {
  provider: PaymentProvider
  secret: string
  currency: string
  testMode: boolean
  isActive: boolean
}

/** The account's gateway with its decrypted secret, or null when none is saved or it cannot be read. */
export async function loadGateway(db: SupabaseClient, accountId: string): Promise<Gateway | null> {
  const { data } = await db
    .from('payment_configs')
    .select('provider, secret_key, currency, is_active, test_mode')
    .eq('account_id', accountId)
    .maybeSingle()
  if (!data?.secret_key || !isProvider(data.provider)) return null
  try {
    return {
      provider: data.provider,
      secret: decrypt(data.secret_key as string),
      currency: data.currency as string,
      testMode: !!data.test_mode,
      isActive: !!data.is_active,
    }
  } catch {
    return null
  }
}

export class GatewayError extends Error {
  constructor(message: string, readonly provider: PaymentProvider) {
    super(message)
    this.name = 'GatewayError'
  }
}

/** A problem a business can fix, or null when the amount can go through. */
export function amountProblem(provider: PaymentProvider, amountMinor: number, currency: string): string | null {
  if (provider === 'ziina' && currency === 'AED' && amountMinor < ZIINA_MIN_AED_MINOR) {
    return `Ziina takes payments from ${formatMinor(ZIINA_MIN_AED_MINOR, 'AED')}.`
  }
  return null
}

export interface CheckoutArgs {
  /** Our reference (wcr_...), carried back on the return URL. */
  reference: string
  amountMinor: number
  currency: string
  description: string
  customerName: string
  /** Paystack needs an email; Ziina ignores it. */
  email: string
  /** https://crm.example.com, no trailing slash. */
  siteBase: string
  /** Paystack metadata source tag. */
  source: string
}

export interface Checkout {
  url: string
  /** The gateway's own id for this checkout (Ziina payment intent id). Null for Paystack. */
  providerRef: string | null
}

export async function createCheckout(g: Gateway, a: CheckoutArgs): Promise<Checkout> {
  const back = `${a.siteBase}/pay/return?reference=${encodeURIComponent(a.reference)}`
  const problem = amountProblem(g.provider, a.amountMinor, a.currency)
  if (problem) throw new GatewayError(problem, g.provider)
  try {
    if (g.provider === 'ziina') {
      const intent = await createPaymentIntent(g.secret, {
        amountMinor: a.amountMinor,
        currency: a.currency,
        message: a.description,
        successUrl: back,
        cancelUrl: back,
        failureUrl: back,
        test: g.testMode,
      })
      if (!intent.redirect_url || !intent.id) throw new GatewayError('Ziina did not return a payment page.', 'ziina')
      return { url: intent.redirect_url, providerRef: intent.id }
    }
    const t = await initializeTransaction(g.secret, {
      email: a.email,
      amountMinor: a.amountMinor,
      currency: a.currency,
      reference: a.reference,
      callbackUrl: `${a.siteBase}/pay/return`,
      metadata: {
        source: a.source,
        custom_fields: [
          { display_name: 'For', variable_name: 'description', value: a.description },
          { display_name: 'Customer', variable_name: 'customer', value: a.customerName },
        ],
      },
    })
    return { url: t.authorization_url, providerRef: null }
  } catch (err) {
    if (err instanceof GatewayError) throw err
    if (err instanceof PaystackError || err instanceof ZiinaError) throw new GatewayError(err.message, g.provider)
    throw new GatewayError(`Could not reach ${PROVIDER_NAMES[g.provider]}.`, g.provider)
  }
}

export interface CheckResult {
  /** paid: money taken. failed: this checkout can no longer be paid. pending: not yet. */
  state: 'paid' | 'pending' | 'failed'
  amountMinor?: number
  currency?: string
  channel?: string | null
  paidAt?: string | null
  txnId?: string
}

/** Asks the gateway itself. Never trusts the caller. */
export async function checkCheckout(g: Gateway, r: { reference: string; providerRef: string | null }): Promise<CheckResult> {
  if (g.provider === 'ziina') {
    if (!r.providerRef) return { state: 'pending' }
    const pi = await getPaymentIntent(g.secret, r.providerRef)
    if (!pi) return { state: 'pending' }
    if (pi.status === 'completed') {
      return {
        state: 'paid',
        amountMinor: Number(pi.amount),
        currency: pi.currency_code,
        channel: pi.card_details?.brand ? `card (${pi.card_details.brand})` : 'card',
        paidAt: null,
        txnId: pi.id,
      }
    }
    if (pi.status === 'failed' || pi.status === 'canceled') return { state: 'failed' }
    return { state: 'pending' }
  }
  const txn = await verifyTransaction(g.secret, r.reference)
  if (!txn || txn.status !== 'success') return { state: 'pending' }
  return {
    state: 'paid',
    amountMinor: txn.amount,
    currency: txn.currency,
    channel: txn.channel,
    paidAt: txn.paid_at,
    txnId: String(txn.id),
  }
}
