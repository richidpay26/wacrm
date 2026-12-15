import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { initializeTransaction, PaystackError } from '@/lib/payments/paystack'
import { platformPaystackKey, siteUrl } from '@/lib/platform/billing'
import { loadSubscription, newSubscriptionReference, subscriptionPrice } from '@/lib/platform/subscription'

/** GET /api/billing/subscription: trial or subscription state, saved card (last 4 only) and recent payments. Admin+. */
export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    return NextResponse.json({ data: await loadSubscription(supabaseAdmin(), accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/billing/subscription: start a card payment for one month on
 * Paystack. Paid during the trial, the month starts when the trial ends.
 * The card is kept (encrypted) so later months renew by themselves.
 */
export async function POST() {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`subscribe:${accountId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)
    const db = supabaseAdmin()
    const { data: plan } = await db.from('account_plans').select('billing_mode').eq('account_id', accountId).maybeSingle()
    const key = platformPaystackKey()
    const price = subscriptionPrice()
    const base = siteUrl()
    if (plan?.billing_mode !== 'subscription' || !key || !price || !base) {
      return NextResponse.json({ error: 'Subscriptions are not available for this business.' }, { status: 409 })
    }
    const { data: me } = await db.from('profiles').select('email').eq('user_id', userId).maybeSingle()
    if (!me?.email) return NextResponse.json({ error: 'Your profile has no email address.' }, { status: 409 })

    const reference = newSubscriptionReference()
    const { error: insErr } = await db.from('subscription_payments').insert({
      account_id: accountId,
      reference,
      kind: 'checkout',
      amount_minor: price.amount_minor,
      currency: price.currency,
      created_by: userId,
    })
    if (insErr) throw insErr
    try {
      const tx = await initializeTransaction(key, {
        email: me.email as string,
        amountMinor: price.amount_minor,
        currency: price.currency,
        reference,
        callbackUrl: `${base}/billing/return`,
        metadata: { kind: 'platform_subscription' },
        channels: ['card'],
      })
      return NextResponse.json({ data: { url: tx.authorization_url } })
    } catch (err) {
      await db.from('subscription_payments').update({ status: 'failed', failure: 'Paystack did not start the payment' }).eq('reference', reference)
      if (err instanceof PaystackError) {
        console.error('[subscription] Paystack refused:', err.message)
        return NextResponse.json({ error: 'Paystack could not start the payment. Try again later.' }, { status: 502 })
      }
      throw err
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PATCH /api/billing/subscription { auto_renew }: stop or restart monthly renewal. Paid time is kept either way. */
export async function PATCH(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = ((await request.json().catch(() => null)) ?? {}) as { auto_renew?: unknown }
    if (typeof body.auto_renew !== 'boolean') return NextResponse.json({ error: 'auto_renew must be true or false.' }, { status: 400 })
    const db = supabaseAdmin()
    const { data, error } = await db
      .from('account_plans')
      .update({ auto_renew: body.auto_renew })
      .eq('account_id', accountId)
      .eq('billing_mode', 'subscription')
      .select('account_id')
    if (error) throw error
    if (!data?.length) return NextResponse.json({ error: 'Subscriptions are not available for this business.' }, { status: 409 })
    return NextResponse.json({ data: await loadSubscription(db, accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
