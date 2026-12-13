import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt } from '@/lib/whatsapp/encryption'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import {
  isPaystackCurrency,
  looksLikeSecretKey,
  PaystackError,
  validateSecretKey,
} from '@/lib/payments/paystack'

/**
 * GET /api/payments/config — any member. Never returns the key: only
 * whether one is saved, whether it's a test key, and the currency.
 */
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const { data } = await supabaseAdmin()
      .from('payment_configs')
      .select('currency, is_active, updated_at')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!data) return NextResponse.json({ configured: false })
    return NextResponse.json({
      configured: true,
      provider: 'paystack',
      currency: data.currency,
      is_active: data.is_active,
      updated_at: data.updated_at,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/payments/config — admin+. Body: { secret_key?, currency, is_active? }.
 * A blank secret_key keeps the stored one (so changing the currency doesn't
 * require pasting the key again). A new key is checked with Paystack first.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`payments-config:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => ({}))
    const currency = String(body.currency ?? 'GHS').toUpperCase()
    if (!isPaystackCurrency(currency)) {
      return NextResponse.json({ error: 'Choose a currency Paystack supports.' }, { status: 400 })
    }
    const isActive = body.is_active === undefined ? true : Boolean(body.is_active)
    const rawKey = typeof body.secret_key === 'string' ? body.secret_key.trim() : ''

    const db = supabaseAdmin()
    const { data: existing } = await db
      .from('payment_configs')
      .select('id')
      .eq('account_id', accountId)
      .maybeSingle()

    if (!rawKey && !existing) {
      return NextResponse.json({ error: 'Paste your Paystack secret key.' }, { status: 400 })
    }

    const patch: Record<string, unknown> = { currency, is_active: isActive, updated_at: new Date().toISOString() }
    if (rawKey) {
      if (!looksLikeSecretKey(rawKey)) {
        return NextResponse.json(
          { error: 'That is not a Paystack secret key. It starts with sk_live_ or sk_test_ (not pk_).' },
          { status: 400 },
        )
      }
      let ok = false
      try {
        ok = await validateSecretKey(rawKey)
      } catch (err) {
        const msg = err instanceof PaystackError ? err.message : 'Could not reach Paystack.'
        return NextResponse.json({ error: `Paystack check failed: ${msg}` }, { status: 502 })
      }
      if (!ok) return NextResponse.json({ error: 'Paystack rejected that secret key.' }, { status: 400 })
      patch.secret_key = encrypt(rawKey)
    }

    const { error } = existing
      ? await db.from('payment_configs').update(patch).eq('id', existing.id)
      : await db.from('payment_configs').insert({ account_id: accountId, created_by: userId, provider: 'paystack', ...patch })
    if (error) {
      console.error('[payments/config POST]', error)
      return NextResponse.json({ error: 'Could not save payment settings.' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE /api/payments/config — admin+. Removes the key; past payment requests stay. */
export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    await supabaseAdmin().from('payment_configs').delete().eq('account_id', accountId)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
