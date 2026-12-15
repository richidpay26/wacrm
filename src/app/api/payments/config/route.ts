import crypto from 'node:crypto'
import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { looksLikeSecretKey, PaystackError, validateSecretKey } from '@/lib/payments/paystack'
import { looksLikeZiinaToken, registerWebhook, validateZiinaToken, ZiinaError } from '@/lib/payments/ziina'
import { currencySupported, isProvider, PROVIDER_NAMES, type PaymentProvider } from '@/lib/payments/gateway'

function siteUrl(request: Request): string {
  const env = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '')
  return env || new URL(request.url).origin
}

/**
 * GET /api/payments/config: any member. Never returns a key: only which
 * gateway is connected, the currency, test mode and whether Ziina sends
 * this CRM its payment updates.
 */
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const { data } = await supabaseAdmin()
      .from('payment_configs')
      .select('provider, currency, is_active, test_mode, webhook_secret, updated_at')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!data) return NextResponse.json({ configured: false })
    return NextResponse.json({
      configured: true,
      provider: data.provider,
      currency: data.currency,
      is_active: data.is_active,
      test_mode: !!data.test_mode,
      webhook: !!data.webhook_secret,
      updated_at: data.updated_at,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/payments/config: admin+.
 * Body: { provider, secret_key?, currency, test_mode?, ziina_webhook? }.
 * A blank secret_key keeps the stored one, as long as the gateway stays
 * the same. A new key is checked with the gateway first. For Ziina,
 * ziina_webhook: true points the business's Ziina webhook at this CRM.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`payments-config:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => ({}))
    const provider: PaymentProvider = isProvider(body.provider) ? body.provider : 'paystack'
    const name = PROVIDER_NAMES[provider]
    const currency = String(body.currency ?? (provider === 'ziina' ? 'AED' : 'GHS')).toUpperCase()
    if (!currencySupported(provider, currency)) {
      return NextResponse.json({ error: `Choose a currency ${name} supports.` }, { status: 400 })
    }
    const isActive = body.is_active === undefined ? true : Boolean(body.is_active)
    const rawKey = typeof body.secret_key === 'string' ? body.secret_key.trim() : ''

    const db = supabaseAdmin()
    const { data: existing } = await db
      .from('payment_configs')
      .select('id, provider, secret_key, webhook_secret')
      .eq('account_id', accountId)
      .maybeSingle()
    const sameProvider = existing?.provider === provider

    if (!rawKey && !sameProvider) {
      return NextResponse.json(
        { error: provider === 'ziina' ? 'Paste your Ziina access token.' : 'Paste your Paystack secret key.' },
        { status: 400 },
      )
    }

    const patch: Record<string, unknown> = {
      provider,
      currency,
      is_active: isActive,
      test_mode: provider === 'ziina' && body.test_mode === true,
      updated_at: new Date().toISOString(),
    }
    if (!sameProvider) patch.webhook_secret = null

    let token = ''
    if (rawKey) {
      if (provider === 'paystack') {
        if (!looksLikeSecretKey(rawKey)) {
          return NextResponse.json(
            { error: 'That is not a Paystack secret key. It starts with sk_live_ or sk_test_ (not pk_).' },
            { status: 400 },
          )
        }
      } else if (!looksLikeZiinaToken(rawKey)) {
        return NextResponse.json({ error: 'That does not look like a Ziina access token. Copy the whole token Ziina showed you.' }, { status: 400 })
      }
      let ok = false
      try {
        ok = provider === 'ziina' ? await validateZiinaToken(rawKey) : await validateSecretKey(rawKey)
      } catch (err) {
        const msg = err instanceof PaystackError || err instanceof ZiinaError ? err.message : `Could not reach ${name}.`
        return NextResponse.json({ error: `${name} check failed: ${msg}` }, { status: 502 })
      }
      if (!ok) {
        return NextResponse.json(
          { error: provider === 'ziina' ? 'Ziina rejected that access token.' : 'Paystack rejected that secret key.' },
          { status: 400 },
        )
      }
      patch.secret_key = encrypt(rawKey)
      token = rawKey
    } else if (existing?.secret_key) {
      try {
        token = decrypt(existing.secret_key as string)
      } catch {
        token = ''
      }
    }

    // Ziina keeps one webhook URL per account; only replace it when asked.
    let warning: string | undefined
    if (provider === 'ziina' && body.ziina_webhook === true && token && (rawKey || !sameProvider || !existing?.webhook_secret)) {
      const secret = crypto.randomBytes(32).toString('hex')
      try {
        await registerWebhook(token, `${siteUrl(request)}/api/payments/ziina/webhook`, secret)
        patch.webhook_secret = encrypt(secret)
      } catch (err) {
        warning = `Saved, but Ziina did not accept the webhook (${err instanceof ZiinaError ? err.message : 'no answer'}). Payments are still confirmed when the customer returns from Ziina.`
      }
    } else if (provider === 'ziina' && body.ziina_webhook === false) {
      patch.webhook_secret = null
    }

    const { error } = existing
      ? await db.from('payment_configs').update(patch).eq('id', existing.id)
      : await db.from('payment_configs').insert({ account_id: accountId, created_by: userId, ...patch })
    if (error) {
      console.error('[payments/config POST]', error)
      return NextResponse.json({ error: 'Could not save payment settings.' }, { status: 500 })
    }
    return NextResponse.json({ ok: true, ...(warning ? { warning } : {}) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE /api/payments/config: admin+. Removes the key; past payment requests stay. */
export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    await supabaseAdmin().from('payment_configs').delete().eq('account_id', accountId)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
