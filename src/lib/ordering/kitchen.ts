/**
 * Kitchen board actions. Moves an order one step and tells the customer
 * on WhatsApp. The status change is a conditional UPDATE on the current
 * status, so two people tapping at once move the order only once.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { engineSendText } from '@/lib/flows/meta-send'
import {
  customerUpdateText,
  nextStatus,
  reviewRequestText,
  type Fulfilment,
  type KitchenAction,
  type OrderStatus,
} from './logic'

const STAMP: Partial<Record<OrderStatus, string>> = {
  accepted: 'accepted_at',
  ready: 'ready_at',
  out_for_delivery: 'dispatched_at',
  completed: 'completed_at',
  cancelled: 'cancelled_at',
}

export class KitchenError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

export interface KitchenResult {
  status: OrderStatus
  /** Set when the order moved but the customer could not be messaged. */
  warning?: string
}

export async function applyKitchenAction(
  db: SupabaseClient,
  a: { accountId: string; orderId: string; action: KitchenAction; readyMinutes?: number; actorUserId: string },
): Promise<KitchenResult> {
  const { data: order } = await db
    .from('orders')
    .select('id, status, fulfilment, order_number, contact_id, conversation_id, ready_minutes')
    .eq('id', a.orderId)
    .eq('account_id', a.accountId)
    .maybeSingle()
  if (!order || order.status === 'cart') throw new KitchenError('Order not found.', 404)

  const to = nextStatus(order.status as OrderStatus, a.action, order.fulfilment as Fulfilment | null)
  if (!to) throw new KitchenError('This order has already moved on. Refresh the board.', 409)

  const patch: Record<string, unknown> = { status: to, [STAMP[to] as string]: new Date().toISOString() }
  if (to === 'accepted') {
    const m = Math.round(Number(a.readyMinutes))
    if (!Number.isFinite(m) || m < 1 || m > 240) throw new KitchenError('Ready time must be 1 to 240 minutes.', 400)
    patch.ready_minutes = m
  }

  const { data: moved } = await db
    .from('orders')
    .update(patch)
    .eq('id', order.id)
    .eq('account_id', a.accountId)
    .eq('status', order.status)
    .select('id')
    .maybeSingle()
  if (!moved) throw new KitchenError('This order has already moved on. Refresh the board.', 409)

  if (!order.conversation_id) return { status: to, warning: 'The order moved, but it has no chat to message.' }

  const text = customerUpdateText(to, {
    order_number: order.order_number,
    fulfilment: order.fulfilment,
    ready_minutes: (patch.ready_minutes as number | undefined) ?? order.ready_minutes,
  })
  const target = {
    accountId: a.accountId,
    userId: a.actorUserId,
    conversationId: order.conversation_id as string,
    contactId: order.contact_id as string,
  }
  try {
    if (text) await engineSendText({ ...target, text })
    if (to === 'completed') {
      const { data: s } = await db.from('ordering_settings').select('review_url').eq('account_id', a.accountId).maybeSingle()
      const url = (s?.review_url as string | undefined)?.trim()
      if (url) await engineSendText({ ...target, text: reviewRequestText(url) })
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unknown error'
    console.warn('[ordering] customer update not sent:', msg)
    return {
      status: to,
      warning: "The order moved, but the customer wasn't messaged. Their 24-hour reply window may have closed.",
    }
  }
  return { status: to }
}
