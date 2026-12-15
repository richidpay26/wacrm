import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { addDays, isValidTimeZone, localDate, localTime, startOfLocalDay } from '@/lib/ordering/hours'
import { isUuid } from '@/lib/ordering/validate'
import { BookingError, createStaffBooking } from '@/lib/bookings/staff'

const YMD = /^\d{4}-\d{2}-\d{2}$/
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
const COLUMNS =
  'id, booking_number, contact_id, conversation_id, service_id, service_name, duration_minutes, starts_at, ends_at, status, customer_name, customer_phone, note, source, cancelled_by, reminder_status, deposit_minor, deposit_paid_at, deposit_method, payment_request_id, hold_expires_at, staff_id, staff_name, created_at'

/** GET /api/bookings?day=YYYY-MM-DD: any member. One local day of the schedule. */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data: s } = await supabase.from('booking_settings').select('timezone').eq('account_id', accountId).maybeSingle()
    const tz = isValidTimeZone(s?.timezone) ? (s?.timezone as string) : 'UTC'
    const asked = new URL(request.url).searchParams.get('day') ?? ''
    const day = YMD.test(asked) ? asked : localDate(new Date(), tz)
    const from = startOfLocalDay(day, tz)
    const to = startOfLocalDay(addDays(day, 1), tz)
    const { data, error } = await supabase
      .from('bookings')
      .select(COLUMNS)
      .eq('account_id', accountId)
      .gte('starts_at', from.toISOString())
      .lt('starts_at', to.toISOString())
      .order('starts_at')
      .limit(500)
    if (error) throw error
    return NextResponse.json({ data: data ?? [], day, timezone: tz })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST /api/bookings: agent+. A booking the team adds (phone call, walk-in). */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`booking-add:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
    const name = str(body.customer_name, 120)
    const phone = str(body.customer_phone, 32)
    const note = str(body.note, 500)
    const day = str(body.day, 10)
    const time = str(body.time, 5)
    if (!isUuid(body.service_id)) return NextResponse.json({ error: 'Choose a service.' }, { status: 400 })
    if (!name) return NextResponse.json({ error: "Enter the customer's name." }, { status: 400 })
    if (!YMD.test(day) || !HHMM.test(time)) return NextResponse.json({ error: 'Choose a day and time.' }, { status: 400 })
    const db = supabaseAdmin()
    const { data: s } = await db.from('booking_settings').select('timezone').eq('account_id', accountId).maybeSingle()
    const tz = isValidTimeZone(s?.timezone) ? (s?.timezone as string) : 'UTC'
    const [h, m] = time.split(':').map(Number)
    const startsAt = localTime(day, h * 60 + m, tz)
    const staffId = isUuid(body.staff_id) ? body.staff_id : null
    const created = await createStaffBooking(db, { accountId, serviceId: body.service_id, startsAt, name, phone, note, staffId })
    return NextResponse.json({ data: created }, { status: 201 })
  } catch (err) {
    if (err instanceof BookingError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
