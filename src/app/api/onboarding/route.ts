import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { parseSelfSetup, setUpAccount, signupCommissionBps } from '@/lib/platform/businesses'
import { presetFor } from '@/lib/platform/presets'
import { bpsToPercent } from '@/lib/platform/commission'
import { getCurrentAccount } from '@/lib/auth/account'
import { selfSignupBilling, subscriptionPrice, TRIAL_DAYS } from '@/lib/platform/subscription'

/** GET /api/onboarding: the platform fee shown on the form before the owner chooses. */
export async function GET() {
  try {
    await getCurrentAccount()
    const bps = signupCommissionBps()
    const price = subscriptionPrice()
    return NextResponse.json({
      data: {
        commission_percent: bps > 0 ? bpsToPercent(bps) : null,
        trial: price ? { days: TRIAL_DAYS, amount_minor: price.amount_minor, currency: price.currency } : null,
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/onboarding: the owner of a new account sets up their
 * business (name, kind of business, currency, timezone). Only once: an
 * account that already has a plan gets 409, so this can never change a
 * business the platform console manages. Commission comes from the
 * server (PLATFORM_SIGNUP_COMMISSION_PERCENT), never from the form.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('owner')
    const limit = checkRateLimit(`onboarding:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)
    const parsed = parseSelfSetup(await request.json().catch(() => ({})))
    if (typeof parsed === 'string') return NextResponse.json({ error: parsed }, { status: 400 })

    const db = supabaseAdmin()
    const { data: existing } = await db.from('account_plans').select('account_id').eq('account_id', accountId).maybeSingle()
    if (existing) return NextResponse.json({ error: 'This business is already set up.' }, { status: 409 })

    try {
      await setUpAccount(db, {
        accountId,
        userId,
        createdBy: userId,
        input: { ...parsed, commission_bps: signupCommissionBps() },
        billing: selfSignupBilling(),
      })
    } catch (err) {
      // Let them try again: a half-made setup must not lock them out.
      await db.from('account_plans').delete().eq('account_id', accountId).eq('created_by', userId)
      const code = (err as { code?: string } | null)?.code
      if (code === '23505') return NextResponse.json({ error: 'This business is already set up.' }, { status: 409 })
      throw err
    }
    const preset = presetFor(parsed.business_type)
    return NextResponse.json({ data: { business_type: preset.type, ordering: preset.ordering, bookings: !!preset.bookings } }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
