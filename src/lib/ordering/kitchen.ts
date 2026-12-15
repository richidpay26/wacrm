/**
 * Kitchen board actions. Moves an order one step and tells the customer
 * on WhatsApp. The status change is a conditional UPDATE on the current
 * status, so two people tapping at once move the order only once.
 *
 * Sending a delivery out can name a rider: the rider gets the job on
 * WhatsApp with a "Delivered" button, and that tap (handled in chat.ts)
 * comes back here as a 'complete' limited to that rider.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { engineSendInteractiveButtons, engineSendText } from '@/lib/flows/meta-send'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { INTERACTIVE_LIMITS } from '@/lib/whatsapp/meta-api'
import { loadOrderingVocab } from './vocab'
import { sendWhatsAppReceipt } from './print-data'
import {
  clip,
  customerUpdateText,
  nextStatus,
  REPLY_PREFIX,
  reviewRequestText,
  riderJobText,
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
  orderNumber: number | null
  totalMinor: number
  currency: string
  paid: boolean
  /** Set when the order moved but someone could not be messaged. */
  warning?: string
}

export interface RiderRow {
  id: string
  name: string
  phone: string
  is_active: boolean
  on_duty: boolean
}

const ORDER_COLUMNS =
  'id, status, fulfilment, order_number, contact_id, conversation_id, ready_minutes, rider_id, note, currency, total_minor, payment_status, address, location_lat, location_lng, contact_phone, contacts(name, phone)'

export async function applyKitchenAction(
  db: SupabaseClient,
  a: {
    accountId: string
    orderId: string
    action: KitchenAction
    readyMinutes?: number
    actorUserId: string
    /** On 'dispatch': who delivers it. */
    riderId?: string | null
    /** Only move the order if this rider is delivering it (a rider's own tap). */
    onlyRiderId?: string
  },
): Promise<KitchenResult> {
  const { data: order } = await db
    .from('orders')
    .select(ORDER_COLUMNS)
    .eq('id', a.orderId)
    .eq('account_id', a.accountId)
    .maybeSingle()
  if (!order || order.status === 'cart') throw new KitchenError('Order not found.', 404)
  if (a.onlyRiderId && order.rider_id !== a.onlyRiderId) throw new KitchenError('Order not found.', 404)

  const to = nextStatus(order.status as OrderStatus, a.action, order.fulfilment as Fulfilment | null)
  if (!to) throw new KitchenError('This order has already moved on. Refresh the board.', 409)

  const patch: Record<string, unknown> = { status: to, [STAMP[to] as string]: new Date().toISOString() }
  if (to === 'accepted') {
    const m = Math.round(Number(a.readyMinutes))
    if (!Number.isFinite(m) || m < 1 || m > 240) throw new KitchenError('Ready time must be 1 to 240 minutes.', 400)
    patch.ready_minutes = m
  }

  let rider: RiderRow | null = null
  if (to === 'out_for_delivery' && a.riderId) {
    const { data } = await db
      .from('riders')
      .select('id, name, phone, is_active, on_duty')
      .eq('id', a.riderId)
      .eq('account_id', a.accountId)
      .maybeSingle()
    if (!data || !data.is_active) throw new KitchenError('That rider is not available. Pick another one.', 400)
    rider = data as RiderRow
    patch.rider_id = rider.id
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

  const result: KitchenResult = {
    status: to,
    orderNumber: (order.order_number as number | null) ?? null,
    totalMinor: Number(order.total_minor),
    currency: order.currency as string,
    paid: order.payment_status === 'paid',
  }
  const warnings: string[] = []

  const { data: s } = await db
    .from('ordering_settings')
    .select('business_name, review_url')
    .eq('account_id', a.accountId)
    .maybeSingle()
  const businessName = ((s?.business_name as string | undefined) ?? '').trim()

  // The rider first: if WhatsApp refuses them, the kitchen hears about it
  // right away and can call the rider instead.
  if (rider) {
    const sent = await sendRiderJob(db, {
      accountId: a.accountId,
      actorUserId: a.actorUserId,
      rider,
      order: order as unknown as OrderForRider,
      businessName,
    })
    if (!sent) {
      warnings.push(
        `${rider.name} couldn't be messaged on WhatsApp. Call them, and ask them to send "start" to this WhatsApp number at the start of each shift.`,
      )
    }
  }

  if (!order.conversation_id) {
    warnings.push('The order moved, but it has no chat to message.')
  } else {
    const vocab = await loadOrderingVocab(db, a.accountId)
    const text = customerUpdateText(
      to,
      {
        order_number: order.order_number,
        fulfilment: order.fulfilment,
        ready_minutes: (patch.ready_minutes as number | undefined) ?? order.ready_minutes,
      },
      { businessName, riderName: rider?.name, riderPhone: rider?.phone },
      vocab,
    )
    const target = {
      accountId: a.accountId,
      userId: a.actorUserId,
      conversationId: order.conversation_id as string,
      contactId: order.contact_id as string,
    }
    try {
      if (text) await engineSendText({ ...target, text })
      const url = (s?.review_url as string | undefined)?.trim()
      if (to === 'completed') await sendWhatsAppReceipt(db, { ...target, orderId: order.id as string })
      if (to === 'completed' && url) await engineSendText({ ...target, text: reviewRequestText(url, vocab) })
    } catch (err) {
      console.warn('[ordering] customer update not sent:', err instanceof Error ? err.message : err)
      warnings.push("The order moved, but the customer wasn't messaged. Their 24-hour reply window may have closed.")
    }
  }

  if (warnings.length) result.warning = warnings.join(' ')
  return result
}

type ContactBits = { name: string | null; phone: string | null }
type OrderForRider = {
  id: string
  order_number: number | null
  note: string | null
  currency: string
  total_minor: number | string
  payment_status: 'unpaid' | 'paid'
  address: string | null
  location_lat: number | null
  location_lng: number | null
  contact_phone: string | null
  contacts: ContactBits | ContactBits[] | null
}

/** Sends the job with Delivered / Problem buttons. False when WhatsApp refused it. */
async function sendRiderJob(
  db: SupabaseClient,
  a: { accountId: string; actorUserId: string; rider: RiderRow; order: OrderForRider; businessName: string },
): Promise<boolean> {
  try {
    const { data: lines } = await db
      .from('order_items')
      .select('name, quantity, unit_price_minor')
      .eq('order_id', a.order.id)
      .order('created_at')
    const contact = Array.isArray(a.order.contacts) ? a.order.contacts[0] : a.order.contacts
    const body = riderJobText({
      order_number: a.order.order_number,
      business_name: a.businessName,
      lines: (lines ?? []).map((l) => ({ ...l, unit_price_minor: Number(l.unit_price_minor) })),
      note: a.order.note,
      currency: a.order.currency,
      total_minor: Number(a.order.total_minor),
      payment_status: a.order.payment_status,
      customer_name: contact?.name ?? null,
      contact_phone: a.order.contact_phone ?? contact?.phone ?? null,
      address: a.order.address,
      location_lat: a.order.location_lat,
      location_lng: a.order.location_lng,
    })
    const conv = await resolveConversationByPhone(db, a.accountId, `+${a.rider.phone}`, a.rider.name)
    await engineSendInteractiveButtons({
      accountId: a.accountId,
      userId: a.actorUserId,
      conversationId: conv.conversationId,
      contactId: conv.contactId,
      bodyText: clip(body, INTERACTIVE_LIMITS.bodyMaxLength),
      buttons: [
        { id: `${REPLY_PREFIX}rd:done:${a.order.id}`, title: '✅ Delivered' },
        { id: `${REPLY_PREFIX}rd:issue:${a.order.id}`, title: '⚠️ Problem' },
      ],
    })
    return true
  } catch (err) {
    console.warn('[ordering] rider job not sent:', err instanceof Error ? err.message : err)
    return false
  }
}
