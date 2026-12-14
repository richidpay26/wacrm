import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { sendDueReminders } from '@/lib/bookings/staff'
import { expireDepositHolds } from '@/lib/bookings/deposit'
import { confirmPayment } from '@/lib/payments/confirm'

/**
 * GET /api/bookings/cron: release deposit holds that ran out unpaid
 * (after one last check with Paystack), then send reminders that are due.
 * Auth: the x-cron-secret header must equal AUTOMATION_CRON_SECRET (the
 * same secret as the other cron routes). Run it every 15 minutes.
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
    const db = supabaseAdmin()
    const holds = await expireDepositHolds(db, (reference) => confirmPayment(reference))
    const result = await sendDueReminders(db)
    return NextResponse.json({ ok: true, ...result, holds })
  } catch (err) {
    console.error('[bookings/cron]', err)
    return NextResponse.json({ error: 'reminder sweep failed' }, { status: 500 })
  }
}
