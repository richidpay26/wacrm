import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { markOrderTransferPaid, OrderPaymentError, sendOrderCardLink } from '@/lib/ordering/payment'
import { isUuid } from '@/lib/ordering/validate'

/**
 * POST /api/ordering/orders/:id/payment: agent+.
 * Body: { action: 'send_link' | 'mark_paid' }
 * send_link: sends the card link for an order waiting to pay by card.
 * mark_paid: a bank transfer arrived, so the order goes to the kitchen.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`order-payment:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Order not found.' }, { status: 404 })
    const body = (await request.json().catch(() => ({}))) as { action?: unknown }
    const db = supabaseAdmin()
    if (body.action === 'send_link') {
      return NextResponse.json({ data: await sendOrderCardLink(db, { accountId, orderId: id, userId }) })
    }
    if (body.action === 'mark_paid') {
      return NextResponse.json({ data: await markOrderTransferPaid(db, { accountId, orderId: id, userId }) })
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  } catch (err) {
    if (err instanceof OrderPaymentError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
