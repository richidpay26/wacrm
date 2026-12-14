import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { isUuid } from '@/lib/ordering/validate'
import { applyBookingAction, BOOKING_ACTIONS, BookingError } from '@/lib/bookings/staff'

/**
 * PATCH /api/bookings/:id: agent+.
 * Body: { action: 'confirm' | 'cancel' | 'complete' | 'no_show' }
 * Confirming and cancelling message the customer on WhatsApp.
 */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`booking-action:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Booking not found.' }, { status: 404 })
    const body = (await request.json().catch(() => ({}))) as { action?: unknown }
    const action = BOOKING_ACTIONS.find((a) => a === body.action)
    if (!action) return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    const data = await applyBookingAction(supabaseAdmin(), { accountId, bookingId: id, action, actorUserId: userId })
    return NextResponse.json({ data })
  } catch (err) {
    if (err instanceof BookingError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
