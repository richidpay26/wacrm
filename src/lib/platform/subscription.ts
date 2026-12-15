import crypto from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { isPaystackCurrency, PaystackError, type VerifiedTransaction } from '@/lib/payments/paystack'
import { platformPaystackKey } from './billing'

/**
 * Monthly subscription for businesses that sign themselves up.
 *
 * Turned on by the platform's own Paystack key (PLATFORM_PAYSTACK_SECRET_KEY).
 * Price: PLATFORM_SUBSCRIPTION_PRICE (default 29) in
 * PLATFORM_SUBSCRIPTION_CURRENCY (default USD). Businesses the platform
 * created by hand are 'managed' and never asked to subscribe.
 *
 * Access runs to the later of the trial end and the paid month, then
 * GRACE_DAYS more; after that the WhatsApp bots stop. Nothing is deleted.
 */
export {
  TRIAL_DAYS,
  GRACE_DAYS,
  subscriptionStatus,
  botsAllowedFor,
  type SubscriptionState,
  type PlanBilling,
  type SubscriptionStatus,
} from './subscription-status'
import { TRIAL_DAYS, GRACE_DAYS, subscriptionStatus, botsAllowedFor, type PlanBilling, type SubscriptionStatus } from './subscription-status'

export const MAX_RENEWAL_ATTEMPTS = 3
export const SUB_REF_PREFIX = 'wcs_'
const DAY = 86_400_000

/** The monthly price, or null when subscriptions are off on this server. */
export function subscriptionPrice(): { amount_minor: number; currency: string } | null {
  if (!platformPaystackKey()) return null
  const raw = (process.env.PLATFORM_SUBSCRIPTION_PRICE ?? '').trim() || '29'
  const currency = ((process.env.PLATFORM_SUBSCRIPTION_CURRENCY ?? '').trim() || 'USD').toUpperCase()
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(raw) || !isPaystackCurrency(currency)) return null
  const amount_minor = Math.round(Number(raw) * 100)
  return amount_minor > 0 ? { amount_minor, currency } : null
}

export function subscriptionsEnabled(): boolean {
  return subscriptionPrice() !== null
}

/** Plan fields for a business that signs itself up: a free trial, or nothing when billing is off. */
export function selfSignupBilling(now = new Date()): { billing_mode: 'subscription'; trial_ends_at: string } | null {
  if (!subscriptionsEnabled()) return null
  return { billing_mode: 'subscription', trial_ends_at: new Date(now.getTime() + TRIAL_DAYS * DAY).toISOString() }
}

export function newSubscriptionReference(): string {
  return `${SUB_REF_PREFIX}${crypto.randomBytes(9).toString('hex')}`
}

// One plan lookup per account per minute is plenty for the bots check,
// which runs on every inbound message.
const botsCache = new Map<string, { ok: boolean; at: number }>()
const CACHE_MS = 60_000

export function forgetBotsAllowed(accountId?: string): void {
  if (accountId) botsCache.delete(accountId)
  else botsCache.clear()
}

/**
 * May this account's WhatsApp bots, flows, automations, broadcasts and
 * reminders run? True when billing is off, for managed accounts, and on
 * any lookup error (a database hiccup must not silence a paying business).
 */
export async function accountBotsAllowed(db: SupabaseClient, accountId: string, now = new Date()): Promise<boolean> {
  if (!subscriptionsEnabled()) return true
  const hit = botsCache.get(accountId)
  if (hit && now.getTime() - hit.at < CACHE_MS) return hit.ok
  try {
    const { data, error } = await db
      .from('account_plans')
      .select('billing_mode, trial_ends_at, paid_until')
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) return true
    const ok = botsAllowedFor(data as PlanBilling | null, now)
    botsCache.set(accountId, { ok, at: now.getTime() })
    return ok
  } catch {
    return true
  }
}

export type SubConfirmResult = 'paid' | 'already_paid' | 'pending' | 'failed' | 'mismatch' | 'not_found' | 'unavailable'

type Verify = (key: string, reference: string) => Promise<VerifiedTransaction | null>

const FAILED_TX = new Set(['failed', 'abandoned', 'reversed'])

/**
 * Ask Paystack about a subscription payment; when it succeeded for the
 * exact amount and currency, add a month and keep the card for renewals.
 * Safe to call any number of times (return page, webhook, cron).
 */
export async function confirmSubscriptionPayment(
  db: SupabaseClient,
  reference: string,
  verify: Verify,
): Promise<{ result: SubConfirmResult; paid_until?: string | null }> {
  const key = platformPaystackKey()
  if (!key) return { result: 'unavailable' }
  if (!reference.startsWith(SUB_REF_PREFIX)) return { result: 'not_found' }
  const { data: row } = await db
    .from('subscription_payments')
    .select('id, account_id, status, amount_minor, currency')
    .eq('reference', reference)
    .maybeSingle()
  if (!row) return { result: 'not_found' }
  if (row.status === 'paid') return { result: 'already_paid' }

  const tx = await verify(key, reference)
  if (!tx) return { result: 'pending' }
  if (FAILED_TX.has(tx.status)) {
    await db
      .from('subscription_payments')
      .update({ status: 'failed', failure: (tx.gateway_response || tx.status).slice(0, 300) })
      .eq('id', row.id)
      .eq('status', 'pending')
    return { result: 'failed' }
  }
  if (tx.status !== 'success') return { result: 'pending' }
  if (Number(tx.amount) !== Number(row.amount_minor) || tx.currency !== row.currency) {
    console.error('[subscription] amount or currency mismatch for', reference)
    return { result: 'mismatch' }
  }

  const { data: until, error } = await db.rpc('extend_subscription', { p_payment: row.id })
  if (error) throw error
  if (!until) return { result: 'already_paid' }
  await saveCard(db, row.account_id as string, tx)
  forgetBotsAllowed(row.account_id as string)
  return { result: 'paid', paid_until: until as string }
}

async function saveCard(db: SupabaseClient, accountId: string, tx: VerifiedTransaction): Promise<void> {
  const auth = tx.authorization
  const email = tx.customer?.email
  if (!auth?.reusable || !auth.authorization_code || (auth.channel ?? tx.channel) !== 'card' || !email) return
  const { error } = await db.from('billing_cards').upsert(
    {
      account_id: accountId,
      authorization_enc: encrypt(auth.authorization_code),
      email: email.slice(0, 320),
      last4: /^\d{4}$/.test(auth.last4 ?? '') ? auth.last4 : null,
      brand: auth.brand ? auth.brand.slice(0, 40) : null,
      exp_month: auth.exp_month ? String(auth.exp_month).slice(0, 2) : null,
      exp_year: auth.exp_year ? String(auth.exp_year).slice(0, 4) : null,
    },
    { onConflict: 'account_id' },
  )
  if (error) console.error('[subscription] card not saved:', error.message)
}

export interface RenewalDeps {
  verify: Verify
  charge: (
    key: string,
    a: { authorizationCode: string; email: string; amountMinor: number; currency: string; reference: string },
  ) => Promise<VerifiedTransaction>
}

export interface RenewalResult {
  charged: number
  failed: number
  pending: number
  skipped: number
  rechecked: number
}

/**
 * Charge saved cards for months that end within a day (or ended less
 * than GRACE_DAYS ago). One attempt a day, at most MAX_RENEWAL_ATTEMPTS
 * per month; a unique index stops two runs charging the same attempt.
 * Also re-checks payments still pending from earlier runs.
 */
export async function renewSubscriptions(db: SupabaseClient, deps: RenewalDeps, now = new Date()): Promise<RenewalResult> {
  const out: RenewalResult = { charged: 0, failed: 0, pending: 0, skipped: 0, rechecked: 0 }
  const key = platformPaystackKey()
  const price = subscriptionPrice()
  if (!key || !price) return out

  const { data: open } = await db
    .from('subscription_payments')
    .select('reference')
    .eq('status', 'pending')
    .lt('created_at', new Date(now.getTime() - 2 * 60_000).toISOString())
    .gt('created_at', new Date(now.getTime() - 7 * DAY).toISOString())
    .limit(50)
  for (const p of open ?? []) {
    const r = await confirmSubscriptionPayment(db, p.reference as string, deps.verify).catch(() => null)
    if (r) out.rechecked++
  }

  const { data: due, error } = await db
    .from('account_plans')
    .select('account_id, paid_until')
    .eq('billing_mode', 'subscription')
    .eq('auto_renew', true)
    .not('paid_until', 'is', null)
    .lte('paid_until', new Date(now.getTime() + DAY).toISOString())
    .gt('paid_until', new Date(now.getTime() - GRACE_DAYS * DAY).toISOString())
    .limit(200)
  if (error) throw error

  for (const plan of due ?? []) {
    const accountId = plan.account_id as string
    const renewsFrom = plan.paid_until as string
    const { data: card } = await db
      .from('billing_cards')
      .select('authorization_enc, email')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!card) {
      out.skipped++
      continue
    }
    const { data: tries } = await db
      .from('subscription_payments')
      .select('status, attempt, created_at')
      .eq('account_id', accountId)
      .eq('kind', 'renewal')
      .eq('renews_from', renewsFrom)
      .order('attempt', { ascending: false })
    const list = tries ?? []
    const last = list[0]
    if (
      list.some((r) => r.status === 'paid' || r.status === 'pending') ||
      list.length >= MAX_RENEWAL_ATTEMPTS ||
      (last && now.getTime() - Date.parse(last.created_at as string) < 20 * 3_600_000)
    ) {
      out.skipped++
      continue
    }

    const reference = newSubscriptionReference()
    const { data: inserted, error: insErr } = await db
      .from('subscription_payments')
      .insert({
        account_id: accountId,
        reference,
        kind: 'renewal',
        amount_minor: price.amount_minor,
        currency: price.currency,
        renews_from: renewsFrom,
        attempt: (last ? Number(last.attempt) : 0) + 1,
      })
      .select('id')
      .maybeSingle()
    if (insErr || !inserted) {
      out.skipped++
      continue
    }

    try {
      const tx = await deps.charge(key, {
        authorizationCode: decrypt(card.authorization_enc as string),
        email: card.email as string,
        amountMinor: price.amount_minor,
        currency: price.currency,
        reference,
      })
      if (tx.status === 'success') {
        const r = await confirmSubscriptionPayment(db, reference, deps.verify)
        if (r.result === 'paid' || r.result === 'already_paid') out.charged++
        else if (r.result === 'failed') out.failed++
        else out.pending++
      } else if (FAILED_TX.has(tx.status)) {
        await markFailed(db, inserted.id as string, tx.gateway_response || tx.status)
        out.failed++
      } else {
        out.pending++
      }
    } catch (err) {
      const message = err instanceof PaystackError || err instanceof Error ? err.message : 'charge failed'
      await markFailed(db, inserted.id as string, message)
      out.failed++
    }
  }
  return out
}

async function markFailed(db: SupabaseClient, id: string, failure: string): Promise<void> {
  await db
    .from('subscription_payments')
    .update({ status: 'failed', failure: failure.slice(0, 300) })
    .eq('id', id)
    .eq('status', 'pending')
}

export interface SubscriptionView extends SubscriptionStatus {
  enabled: boolean
  auto_renew: boolean
  price: { amount_minor: number; currency: string } | null
  card: { last4: string | null; brand: string | null; exp_month: string | null; exp_year: string | null } | null
  payments: {
    id: string
    kind: string
    amount_minor: number
    currency: string
    status: string
    period_start: string | null
    period_end: string | null
    failure: string | null
    created_at: string
  }[]
}

/** Everything the Billing tab shows about the subscription. Never includes the card authorisation. */
export async function loadSubscription(db: SupabaseClient, accountId: string, now = new Date()): Promise<SubscriptionView> {
  const { data: plan } = await db
    .from('account_plans')
    .select('billing_mode, trial_ends_at, paid_until, auto_renew')
    .eq('account_id', accountId)
    .maybeSingle()
  const status = subscriptionStatus(plan as PlanBilling | null, now)
  const enabled = subscriptionsEnabled() && status.state !== 'managed'
  if (!enabled) {
    return { ...status, enabled: false, auto_renew: false, price: null, card: null, payments: [] }
  }
  const [{ data: card }, { data: payments }] = await Promise.all([
    db.from('billing_cards').select('last4, brand, exp_month, exp_year').eq('account_id', accountId).maybeSingle(),
    db
      .from('subscription_payments')
      .select('id, kind, amount_minor, currency, status, period_start, period_end, failure, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(12),
  ])
  return {
    ...status,
    enabled: true,
    auto_renew: plan?.auto_renew !== false,
    price: subscriptionPrice(),
    card: card ?? null,
    payments: (payments ?? []) as SubscriptionView['payments'],
  }
}
