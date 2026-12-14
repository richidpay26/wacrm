import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { isUuid } from '@/lib/ordering/validate'
import { eligibleStaff, isLive, loadStaff, slotRules, staffRules } from '@/lib/bookings/chat'
import { addDays, startOfLocalDay } from '@/lib/ordering/hours'
import { freeSlots, staffFreeSlots, timeLabel, type StaffBusy } from '@/lib/bookings/slots'
import { DEFAULT_BOOKING_SETTINGS, type BookingSettings } from '@/lib/bookings/validate'

const YMD = /^\d{4}-\d{2}-\d{2}$/

/**
 * GET /api/bookings/slots?service=<id>&day=YYYY-MM-DD[&staff=<id>]: any member.
 * Free times, as customers see them, for one person when staff is given.
 */
export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount()
    const q = new URL(request.url).searchParams
    const serviceId = q.get('service')
    const day = q.get('day') ?? ''
    if (!isUuid(serviceId) || !YMD.test(day)) return NextResponse.json({ error: 'Choose a service and a day.' }, { status: 400 })
    const db = supabaseAdmin()
    const [{ data: s }, { data: service }] = await Promise.all([
      db.from('booking_settings').select('*').eq('account_id', accountId).maybeSingle(),
      db.from('booking_services').select('duration_minutes').eq('id', serviceId).eq('account_id', accountId).maybeSingle(),
    ])
    if (!service) return NextResponse.json({ error: 'Service not found.' }, { status: 404 })
    const rules = slotRules((s as BookingSettings | null) ?? DEFAULT_BOOKING_SETTINGS)
    const now = new Date()
    const { data: busy, error } = await db
      .from('bookings')
      .select('starts_at, ends_at, status, hold_expires_at, staff_id')
      .eq('account_id', accountId)
      .in('status', ['pending', 'confirmed', 'awaiting_deposit'])
      .lt('starts_at', startOfLocalDay(addDays(day, 2), rules.tz).toISOString())
      .gt('ends_at', startOfLocalDay(addDays(day, -1), rules.tz).toISOString())
    if (error) throw error
    const live = ((busy ?? []) as (StaffBusy & { status: 'awaiting_deposit'; hold_expires_at: string | null })[]).filter((b) =>
      isLive(b, now.getTime()),
    )
    const open = { ...rules, minNoticeMinutes: 0 }
    const people = await loadStaff(db, accountId)
    const eligible = eligibleStaff(people, serviceId as string)
    const pick = q.get('staff')
    const slots = eligible.length
      ? staffFreeSlots(open, day, service.duration_minutes, staffRules(people), eligible, live, now, pick && eligible.includes(pick) ? pick : null).map(
          (s) => s.start,
        )
      : freeSlots(open, day, service.duration_minutes, live, now)
    return NextResponse.json({ data: slots.map((d) => timeLabel(d, rules.tz)) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
