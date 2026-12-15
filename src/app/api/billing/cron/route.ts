import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { chargeAuthorization, verifyTransaction } from '@/lib/payments/paystack'
import { renewSubscriptions } from '@/lib/platform/subscription'

export const maxDuration = 300

/**
 * GET /api/billing/cron: renew subscriptions from saved cards and re-check
 * payments still pending. Auth: x-cron-secret = AUTOMATION_CRON_SECRET.
 * Run it every hour; each card is tried at most once a day.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const want = Buffer.from(expected)
  if (supplied.length !== want.length || !timingSafeEqual(supplied, want)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const result = await renewSubscriptions(supabaseAdmin(), { verify: verifyTransaction, charge: chargeAuthorization })
    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    console.error('[billing/cron]', err)
    return NextResponse.json({ error: 'renewal sweep failed' }, { status: 500 })
  }
}
