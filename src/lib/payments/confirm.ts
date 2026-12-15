/**
 * Confirm a payment request against its gateway (Paystack or Ziina) and
 * run the follow-ups.
 *
 * Every path that can mark a request paid comes through here: the
 * customer's return page, the optional Paystack webhook, and the
 * re-check of pending requests when the inbox lists them. None of
 * them trusts what the caller says: we always ask the gateway that made
 * the link (Paystack GET /transaction/verify, Ziina GET /payment_intent) and check the amount and currency match
 * what we asked for before anything changes.
 *
 * The pending → paid flip is a conditional UPDATE, so when two paths
 * race (webhook + return page arrive together) exactly one of them
 * wins and the follow-ups (deal won, tag, receipt, webhook) run once.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { engineSendText } from '@/lib/automations/meta-send'
import { resolveImportTagIds } from '@/lib/contacts/resolve-import-tags'
import { addContactTagAndDispatch } from '@/lib/contacts/tag-events'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import { formatMinor } from './format'
import { checkCheckout, loadGateway } from './gateway'
import { onOrderPaymentReceived } from '@/lib/ordering/payment'
import { onBookingDepositReceived } from '@/lib/bookings/deposit'

/** The tag a contact gets when they pay — usable as an automation trigger (tag added). */
export const PAID_TAG_NAME = 'Paid'

export interface PaymentRequestRow {
  id: string
  account_id: string
  contact_id: string
  conversation_id: string | null
  deal_id: string | null
  created_by: string | null
  reference: string
  provider: string
  provider_ref: string | null
  amount_minor: number
  currency: string
  description: string
  authorization_url: string
  status: 'pending' | 'paid' | 'failed' | 'cancelled'
  paid_at: string | null
  paid_channel: string | null
  created_at: string
}

export type ConfirmOutcome =
  | { state: 'paid'; request: PaymentRequestRow; justPaid: boolean }
  | { state: 'pending' | 'failed' | 'cancelled'; request: PaymentRequestRow }
  | { state: 'unknown' }

/** The account's Paystack secret key (for webhook signatures). Null when it uses another gateway. */
export async function loadPaymentSecret(db: SupabaseClient, accountId: string): Promise<string | null> {
  const { data } = await db
    .from('payment_configs')
    .select('secret_key, is_active')
    .eq('account_id', accountId)
    .eq('provider', 'paystack')
    .maybeSingle()
  if (!data?.secret_key) return null
  try {
    return decrypt(data.secret_key)
  } catch {
    return null
  }
}

export async function loadRequestByReference(
  db: SupabaseClient,
  reference: string,
): Promise<PaymentRequestRow | null> {
  const { data } = await db.from('payment_requests').select('*').eq('reference', reference).maybeSingle()
  return (data as PaymentRequestRow | null) ?? null
}

/** Ask the gateway about `reference` and update our row. */
export async function confirmPayment(reference: string): Promise<ConfirmOutcome> {
  const db = supabaseAdmin()
  const request = await loadRequestByReference(db, reference)
  if (!request) return { state: 'unknown' }
  if (request.status !== 'pending') {
    return request.status === 'paid'
      ? { state: 'paid', request, justPaid: false }
      : { state: request.status, request }
  }

  const gateway = await loadGateway(db, request.account_id)
  // A link is only ever checked with the gateway that made it.
  if (!gateway || gateway.provider !== (request.provider || 'paystack')) return { state: 'pending', request }

  const txn = await checkCheckout(gateway, { reference, providerRef: request.provider_ref })
  const now = new Date().toISOString()
  if (txn.state !== 'paid') {
    await db.from('payment_requests').update({ last_checked_at: now }).eq('id', request.id)
    // A Ziina checkout that failed or was cancelled stays pending here, so the
    // business can still be paid by a new link; the return page says it failed.
    return { state: txn.state === 'failed' ? 'failed' : 'pending', request }
  }

  if (txn.amountMinor !== Number(request.amount_minor) || txn.currency !== request.currency) {
    // Paid, but not what we asked for. Never mark it paid automatically.
    console.error('[payments] amount/currency mismatch', {
      reference,
      expected: [request.amount_minor, request.currency],
      got: [txn.amountMinor, txn.currency],
    })
    await db.from('payment_requests').update({ last_checked_at: now }).eq('id', request.id)
    return { state: 'pending', request }
  }

  const { data: flipped } = await db
    .from('payment_requests')
    .update({
      status: 'paid',
      paid_at: txn.paidAt ?? now,
      paid_channel: txn.channel ?? null,
      provider_txn_id: txn.txnId ?? null,
      last_checked_at: now,
      updated_at: now,
    })
    .eq('id', request.id)
    .eq('status', 'pending')
    .select('*')
    .maybeSingle()

  if (!flipped) {
    const fresh = await loadRequestByReference(db, reference)
    return fresh?.status === 'paid'
      ? { state: 'paid', request: fresh, justPaid: false }
      : { state: 'pending', request: fresh ?? request }
  }

  const paid = flipped as PaymentRequestRow
  await runPaidFollowUps(db, paid)
  return { state: 'paid', request: paid, justPaid: true }
}

/** Deal → won, contact tagged "Paid", WhatsApp receipt, outgoing webhook. Each step is independent. */
async function runPaidFollowUps(db: SupabaseClient, p: PaymentRequestRow): Promise<void> {
  const amount = formatMinor(Number(p.amount_minor), p.currency)

  if (p.deal_id) {
    const { error } = await db
      .from('deals')
      .update({ status: 'won', updated_at: new Date().toISOString() })
      .eq('id', p.deal_id)
      .eq('account_id', p.account_id)
    if (error) console.error('[payments] deal won update failed:', error.message)
  }

  // The account's owner is the audit user for rows the system creates.
  const { data: account } = await db.from('accounts').select('owner_user_id').eq('id', p.account_id).maybeSingle()
  const systemUser: string | null = p.created_by ?? account?.owner_user_id ?? null

  if (systemUser) {
    try {
      const { tagIdByKey } = await resolveImportTagIds(db, {
        accountId: p.account_id,
        userId: systemUser,
        tagNames: [PAID_TAG_NAME],
        canCreateTags: true,
        defaultColor: '#16a34a',
      })
      const tagId = tagIdByKey.get(PAID_TAG_NAME.toLowerCase())
      if (tagId) {
        await addContactTagAndDispatch({
          db,
          accountId: p.account_id,
          contactId: p.contact_id,
          tagId,
          context: p.conversation_id ? { conversation_id: p.conversation_id } : undefined,
        })
      }
    } catch (err) {
      console.error('[payments] tagging failed:', err)
    }
  }

  if (p.conversation_id && systemUser) {
    try {
      await engineSendText({
        accountId: p.account_id,
        userId: systemUser,
        conversationId: p.conversation_id,
        contactId: p.contact_id,
        text: `✅ Payment received: ${amount} for ${p.description}.\nReference: ${p.reference}\nThank you!`,
      })
    } catch (err) {
      // Outside the 24-hour window a free-text receipt is refused by Meta. The
      // payment is still recorded and shown in the inbox, so this is not fatal.
      console.warn('[payments] receipt message not sent:', err instanceof Error ? err.message : err)
    }
  }

  // A WhatsApp order waiting on this payment goes to the kitchen now.
  await onOrderPaymentReceived(db, p, systemUser)
  // A booking held for this deposit is confirmed now.
  await onBookingDepositReceived(db, p, systemUser)

  await dispatchWebhookEvent(db, p.account_id, 'payment.received', {
    payment_request_id: p.id,
    reference: p.reference,
    amount_minor: Number(p.amount_minor),
    currency: p.currency,
    description: p.description,
    contact_id: p.contact_id,
    conversation_id: p.conversation_id,
    deal_id: p.deal_id,
    paid_at: p.paid_at,
    channel: p.paid_channel,
  })
}
