import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { sendDueReminders } from '@/lib/bookings/staff'

/**
 * GET /api/bookings/cron: send appointment reminders that are due.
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
    const result = await sendDueReminders(supabaseAdmin())
    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    console.error('[bookings/cron]', err)
    return NextResponse.json({ error: 'reminder sweep failed' }, { status: 500 })
  }
}
