/**
 * Paystack for orders. Reuses the account's payment settings and the
 * payment_requests table from "request payment in chat", so an order's
 * payment is confirmed by the same paths (return page, webhook, re-check)
 * and nothing is marked paid until Paystack itself says so.
 */
import crypto from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { initializeTransaction, PaystackError } from '@/lib/payments/paystack'
import { loadPaymentSecret } from '@/lib/payments/confirm'
import { engineSendText } from '@/lib/flows/meta-send'
import { orderRef } from './logic'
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

/** Creates the checkout and its payment_requests row. Null when payments are off or Paystack refuses. */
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
    /** Paystack metadata source; bookings pass 'wacrm-booking'. */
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
  const secret = await loadPaymentSecret(db, a.accountId)
  if (!secret) return null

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
  let checkout: { authorization_url: string }
  try {
    checkout = await initializeTransaction(secret, {
      email,
      amountMinor: a.amountMinor,
      currency: a.currency,
      reference,
      callbackUrl: `${base}/pay/return`,
      metadata: {
        source: a.source ?? 'wacrm-order',
        custom_fields: [
          { display_name: 'For', variable_name: 'description', value: a.description },
          { display_name: 'Customer', variable_name: 'customer', value: contact.name || contact.phone || '' },
        ],
      },
    })
  } catch (err) {
    console.error('[ordering] Paystack checkout failed:', err instanceof PaystackError ? err.message : err)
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
      authorization_url: checkout.authorization_url,
    })
    .select('id')
    .single()
  if (error || !row) {
    console.error('[ordering] payment request insert failed:', error)
    return null
  }
  return { id: row.id as string, url: checkout.authorization_url }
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
      await engineSendText({
        accountId: p.account_id,
        userId: systemUser,
        conversationId: p.conversation_id,
        contactId: p.contact_id,
        text: `🧾 Order ${orderRef(order.order_number as number | null)} is confirmed and has gone to the kitchen. We'll message you when they start it.`,
      }).catch((err) => console.warn('[ordering] paid confirmation not sent:', err instanceof Error ? err.message : err))
      await sendWhatsAppReceipt(db, {
        accountId: p.account_id,
        orderId: order.id as string,
        userId: systemUser,
        conversationId: p.conversation_id,
        contactId: p.contact_id,
      })
    }
  } catch (err) {
    console.error('[ordering] onOrderPaymentReceived failed:', err)
  }
}
