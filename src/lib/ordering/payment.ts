/**
 * Online payment for orders and booking deposits, through the account's
 * gateway (Paystack or Ziina). Reuses the account's payment settings and the
 * payment_requests table from "request payment in chat", so an order's
 * payment is confirmed by the same paths (return page, webhook, re-check)
 * and nothing is marked paid until the gateway itself says so.
 */
import crypto from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createCheckout, GatewayError, loadGateway } from '@/lib/payments/gateway'
import { engineSendText } from '@/lib/flows/meta-send'
import { formatMinor } from '@/lib/payments/format'
import { orderRef } from './logic'
import { loadOrderingVocab } from './vocab'
import { sendWhatsAppReceipt } from './print-data'

export async function onlinePaymentAvailable(db: SupabaseClient, accountId: string, currency: string): Promise<boolean> {
  const { data } = await db
    .from('payment_configs')
    .select('currency, is_active')
    .eq('account_id', accountId)
    .maybeSingle()
  return !!data?.is_active && data.currency === currency
}

function siteUrl(): string | null {
  const url = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, '')
  return url && /^https?:\/\//.test(url) ? url : null
}

/** Creates the checkout and its payment_requests row. Null when payments are off or the gateway refuses. */
export async function createOrderPaymentLink(
  db: SupabaseClient,
  a: {
    accountId: string
    contactId: string
    conversationId: string
    createdBy: string
    amountMinor: number
    currency: string
    description: string
    /** Metadata source tag; bookings pass 'wacrm-booking'. */
    source?: string
  },
): Promise<{ id: string; url: string } | null> {
  if (a.amountMinor <= 0) return null
  if (!(await onlinePaymentAvailable(db, a.accountId, a.currency))) return null
  const base = siteUrl()
  if (!base) {
    console.error('[ordering] NEXT_PUBLIC_SITE_URL is not set, so no payment link can be made')
    return null
  }
  const gateway = await loadGateway(db, a.accountId)
  if (!gateway) return null

  const { data: contact } = await db
    .from('contacts')
    .select('id, name, phone, email')
    .eq('id', a.contactId)
    .eq('account_id', a.accountId)
    .maybeSingle()
  if (!contact) return null
  const email =
    contact.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email.trim())
      ? contact.email.trim()
      : `wa${(contact.phone ?? '').replace(/\D/g, '') || contact.id.slice(0, 8)}@${new URL(base).hostname}`

  const reference = `wcr_${crypto.randomBytes(9).toString('hex')}`
  let checkout: { url: string; providerRef: string | null }
  try {
    checkout = await createCheckout(gateway, {
      reference,
      amountMinor: a.amountMinor,
      currency: a.currency,
      description: a.description,
      customerName: contact.name || contact.phone || '',
      email,
      siteBase: base,
      source: a.source ?? 'wacrm-order',
    })
  } catch (err) {
    console.error('[ordering] checkout failed:', err instanceof GatewayError ? err.message : err)
    return null
  }

  const { data: row, error } = await db
    .from('payment_requests')
    .insert({
      account_id: a.accountId,
      contact_id: a.contactId,
      conversation_id: a.conversationId,
      created_by: a.createdBy,
      reference,
      amount_minor: a.amountMinor,
      currency: a.currency,
      description: a.description,
      authorization_url: checkout.url,
      provider: gateway.provider,
      provider_ref: checkout.providerRef,
    })
    .select('id')
    .single()
  if (error || !row) {
    console.error('[ordering] payment request insert failed:', error)
    return null
  }
  return { id: row.id as string, url: checkout.url }
}

/**
 * Called from confirmPayment's follow-ups when a request flips to paid.
 * Sends the order to the kitchen if it was waiting on this payment.
 * Never throws.
 */
export async function onOrderPaymentReceived(
  db: SupabaseClient,
  p: { id: string; account_id: string; contact_id: string; conversation_id: string | null },
  systemUser: string | null,
): Promise<void> {
  try {
    const now = new Date().toISOString()
    const { data: order } = await db
      .from('orders')
      .update({ status: 'placed', payment_status: 'paid', placed_at: now })
      .eq('payment_request_id', p.id)
      .eq('account_id', p.account_id)
      .eq('status', 'awaiting_payment')
      .select('id, order_number')
      .maybeSingle()
    if (!order) {
      // Paid after the order was cancelled, or already moved on: still record the payment.
      await db
        .from('orders')
        .update({ payment_status: 'paid' })
        .eq('payment_request_id', p.id)
        .eq('account_id', p.account_id)
      return
    }
    if (p.conversation_id && systemUser) {
      await announceOrderPaid(db, {
        accountId: p.account_id,
        orderId: order.id as string,
        orderNumber: order.order_number as number | null,
        userId: systemUser,
        conversationId: p.conversation_id,
        contactId: p.contact_id,
      }).catch((err) => console.warn('[ordering] paid confirmation not sent:', err instanceof Error ? err.message : err))
    }
  } catch (err) {
    console.error('[ordering] onOrderPaymentReceived failed:', err)
  }
}

/** "Order confirmed" and the receipt, after a payment lands. Throws when WhatsApp refuses the message. */
async function announceOrderPaid(
  db: SupabaseClient,
  a: { accountId: string; orderId: string; orderNumber: number | null; userId: string; conversationId: string; contactId: string },
): Promise<void> {
  const { team } = await loadOrderingVocab(db, a.accountId)
  await engineSendText({
    accountId: a.accountId,
    userId: a.userId,
    conversationId: a.conversationId,
    contactId: a.contactId,
    text: `🧾 Payment received. Order ${orderRef(a.orderNumber)} is confirmed and has gone to ${team}. We'll message you when they start it.`,
  })
  await sendWhatsAppReceipt(db, {
    accountId: a.accountId,
    orderId: a.orderId,
    userId: a.userId,
    conversationId: a.conversationId,
    contactId: a.contactId,
  })
}

export class OrderPaymentError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message)
  }
}

const WINDOW_WARNING = "The customer wasn't messaged. Their 24-hour reply window may have closed: open the chat to reach them."

interface WaitingOrder {
  id: string
  order_number: number | null
  status: string
  payment_method: string | null
  payment_request_id: string | null
  total_minor: number
  currency: string
  contact_id: string
  conversation_id: string | null
}

async function waitingOrder(db: SupabaseClient, accountId: string, orderId: string): Promise<WaitingOrder> {
  const { data } = await db
    .from('orders')
    .select('id, order_number, status, payment_method, payment_request_id, total_minor, currency, contact_id, conversation_id')
    .eq('id', orderId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!data) throw new OrderPaymentError('Order not found.', 404)
  if (data.status !== 'awaiting_payment') throw new OrderPaymentError('This order is no longer waiting for payment. Refresh to see it.', 409)
  return data as WaitingOrder
}

/**
 * The team sends the card link for an order the customer chose to pay by
 * card. A second tap sends the same link again while it is unpaid.
 */
export async function sendOrderCardLink(
  db: SupabaseClient,
  a: { accountId: string; orderId: string; userId: string },
): Promise<{ id: string; warning?: string }> {
  const o = await waitingOrder(db, a.accountId, a.orderId)
  if (o.payment_method !== 'online') throw new OrderPaymentError('This order is not set to pay by card.', 409)
  if (!o.conversation_id) throw new OrderPaymentError('This order has no WhatsApp chat to send the link to.', 409)
  const ref = orderRef(o.order_number)

  let url: string | null = null
  if (o.payment_request_id) {
    const { data: req } = await db
      .from('payment_requests')
      .select('authorization_url, status')
      .eq('id', o.payment_request_id)
      .eq('account_id', a.accountId)
      .maybeSingle()
    if (req?.status === 'pending') url = String(req.authorization_url)
  }
  if (!url) {
    const link = await createOrderPaymentLink(db, {
      accountId: a.accountId,
      contactId: o.contact_id,
      conversationId: o.conversation_id,
      createdBy: a.userId,
      amountMinor: Number(o.total_minor),
      currency: o.currency,
      description: `Order ${ref}`.trim(),
    })
    if (!link) {
      throw new OrderPaymentError(
        'No card link could be made. Check Settings, Payments: the gateway must be connected and use this currency.',
        409,
      )
    }
    const { data: moved } = await db
      .from('orders')
      .update({ payment_request_id: link.id })
      .eq('id', o.id)
      .eq('status', 'awaiting_payment')
      .select('id')
    if (!moved?.length) throw new OrderPaymentError('This order is no longer waiting for payment. Refresh to see it.', 409)
    url = link.url
  }

  try {
    await engineSendText({
      accountId: a.accountId,
      userId: a.userId,
      conversationId: o.conversation_id,
      contactId: o.contact_id,
      text: `💳 Here is your secure payment link for Order ${ref} (${formatMinor(Number(o.total_minor), o.currency)}):\n${url}\n\nYour order is confirmed as soon as the payment is through.`,
    })
  } catch (err) {
    console.warn('[ordering] card link not sent:', err instanceof Error ? err.message : err)
    return { id: o.id, warning: WINDOW_WARNING }
  }
  return { id: o.id }
}

/** The team saw a bank transfer arrive: the order goes to the kitchen. */
export async function markOrderTransferPaid(
  db: SupabaseClient,
  a: { accountId: string; orderId: string; userId: string },
): Promise<{ id: string; warning?: string }> {
  const o = await waitingOrder(db, a.accountId, a.orderId)
  if (o.payment_method !== 'transfer') throw new OrderPaymentError('Only bank transfer orders are marked as paid by hand.', 409)
  const { data: moved, error } = await db
    .from('orders')
    .update({ status: 'placed', payment_status: 'paid', placed_at: new Date().toISOString() })
    .eq('id', o.id)
    .eq('account_id', a.accountId)
    .eq('status', 'awaiting_payment')
    .select('id')
  if (error) throw error
  if (!moved?.length) throw new OrderPaymentError('This order is no longer waiting for payment. Refresh to see it.', 409)
  if (!o.conversation_id) return { id: o.id }
  try {
    await announceOrderPaid(db, {
      accountId: a.accountId,
      orderId: o.id,
      orderNumber: o.order_number,
      userId: a.userId,
      conversationId: o.conversation_id,
      contactId: o.contact_id,
    })
  } catch (err) {
    console.warn('[ordering] transfer confirmation not sent:', err instanceof Error ? err.message : err)
    return { id: o.id, warning: WINDOW_WARNING }
  }
  return { id: o.id }
}
