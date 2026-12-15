import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadPaymentOptions, parsePaymentOptions } from '@/lib/payments/options'

/** GET /api/payments/options: any member. Bank transfer details and who sends card links. */
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    return NextResponse.json({ data: await loadPaymentOptions(supabaseAdmin(), accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST /api/payments/options: admin+. Body: { transfer_enabled, transfer_details, card_link_by_staff }. */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`payment-options:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)
    const parsed = parsePaymentOptions(await request.json().catch(() => ({})))
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { error } = await supabaseAdmin()
      .from('payment_options')
      .upsert({ account_id: accountId, ...parsed.value }, { onConflict: 'account_id' })
    if (error) throw error
    return NextResponse.json({ data: parsed.value })
  } catch (err) {
    return toErrorResponse(err)
  }
}
