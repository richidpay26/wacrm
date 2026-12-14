import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { applyKitchenAction, KitchenError } from '@/lib/ordering/kitchen'
import type { KitchenAction } from '@/lib/ordering/logic'
import { isUuid } from '@/lib/ordering/validate'

const ACTIONS: KitchenAction[] = ['accept', 'ready', 'dispatch', 'complete', 'cancel']

/**
 * PATCH /api/ordering/orders/:id — agent+.
 * Body: { action: 'accept' | 'ready' | 'dispatch' | 'complete' | 'cancel', ready_minutes?, rider_id? }
 * Moves the order one step and messages the customer.
 */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`order-action:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Order not found.' }, { status: 404 })
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; ready_minutes?: unknown; rider_id?: unknown }
    const action = ACTIONS.find((a) => a === body.action)
    if (!action) return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })

    const result = await applyKitchenAction(supabaseAdmin(), {
      accountId,
      orderId: id,
      action,
      readyMinutes: Number(body.ready_minutes),
      riderId: isUuid(body.rider_id) ? body.rider_id : null,
      actorUserId: userId,
    })
    return NextResponse.json({ data: result })
  } catch (err) {
    if (err instanceof KitchenError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
