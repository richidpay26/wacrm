import crypto from 'node:crypto'
import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { sendMessageToConversation, SendMessageError } from '@/lib/whatsapp/send-message'
import {
  formatMinor,
  initializeTransaction,
  PaystackError,
  toMinorUnits,
} from '@/lib/payments/paystack'
import { confirmPayment, loadPaymentSecret } from '@/lib/payments/confirm'

/** Re-ask Paystack about a pending request at most this often when listing. */
const RECHECK_AFTER_MS = 60_000
const RECHECK_MAX_PER_LIST = 5

function siteUrl(request: Request): string {
  const env = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '')
  return env || new URL(request.url).origin
}

/** Paystack insists on an email. WhatsApp contacts often have none, so make a stable one from the phone. */
function payerEmail(contact: { email: string | null; phone: string | null; id: string }, host: string): string {
  const email = contact.email?.trim()
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return email
  const digits = (contact.phone ?? '').replace(/\D/g, '') || contact.id.slice(0, 8)
  return `wa${digits}@${host}`
}

/**
 * GET /api/payments/requests?conversation_id=… — any member.
 * Lists the conversation's payment requests, newest first, and quietly
 * re-checks a few pending ones with Paystack (covers a customer who paid
 * but closed the page before being sent back).
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const conversationId = new URL(request.url).searchParams.get('conversation_id')
    if (!conversationId) return NextResponse.json({ error: 'conversation_id is required' }, { status: 400 })

    const load = () =>
      supabase
        .from('payment_requests')
        .select('id, reference, amount_minor, currency, description, authorization_url, status, paid_at, paid_channel, deal_id, created_at, last_checked_at')
        .eq('account_id', accountId)
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .limit(20)

    let { data } = await load()
    const now = Date.now()
    const stale = (data ?? [])
      .filter((r) => r.status === 'pending')
      .filter((r) => !r.last_checked_at || now - new Date(r.last_checked_at).getTime() > RECHECK_AFTER_MS)
      .slice(0, RECHECK_MAX_PER_LIST)
    if (stale.length) {
      const results = await Promise.allSettled(stale.map((r) => confirmPayment(r.reference)))
      if (results.some((r) => r.status === 'fulfilled' && r.value.state === 'paid')) ({ data } = await load())
    }
    return NextResponse.json({ data: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/payments/requests — agent+.
 * Body: { conversation_id, amount: "120.50", description, deal_id? }
 * Creates the Paystack checkout, records it, and sends the link in the chat.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`payment-request:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => ({}))
    const conversationId = typeof body.conversation_id === 'string' ? body.conversation_id : ''
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 140) : ''
    const amountMinor = toMinorUnits(body.amount)
    const dealId = typeof body.deal_id === 'string' && body.deal_id ? body.deal_id : null
    if (!conversationId) return NextResponse.json({ error: 'conversation_id is required' }, { status: 400 })
    if (!amountMinor) return NextResponse.json({ error: 'Enter an amount, e.g. 150 or 150.50' }, { status: 400 })
    if (!description) return NextResponse.json({ error: 'Say what the payment is for.' }, { status: 400 })

    const db = supabaseAdmin()
    const { data: config } = await db
      .from('payment_configs')
      .select('currency, is_active')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!config || !config.is_active) {
      return NextResponse.json({ error: 'Payments are not set up. An admin can add Paystack in Settings → Payments.' }, { status: 400 })
    }
    const secret = await loadPaymentSecret(db, accountId)
    if (!secret) return NextResponse.json({ error: 'The saved Paystack key could not be read. Save it again in Settings → Payments.' }, { status: 500 })

    // Tenancy: the conversation (and deal, if given) must be in the caller's account.
    const { data: conversation } = await supabase
      .from('conversations')
      .select('id, contact_id, contacts(id, name, phone, email)')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!conversation) return NextResponse.json({ error: 'Conversation not found.' }, { status: 404 })
    const contact = (Array.isArray(conversation.contacts) ? conversation.contacts[0] : conversation.contacts) as
      | { id: string; name: string | null; phone: string | null; email: string | null }
      | null
    if (!contact) return NextResponse.json({ error: 'Conversation has no contact.' }, { status: 400 })

    if (dealId) {
      const { data: deal } = await supabase
        .from('deals')
        .select('id')
        .eq('id', dealId)
        .eq('account_id', accountId)
        .eq('contact_id', contact.id)
        .maybeSingle()
      if (!deal) return NextResponse.json({ error: 'That deal is not linked to this contact.' }, { status: 400 })
    }

    const base = siteUrl(request)
    const reference = `wcr_${crypto.randomBytes(9).toString('hex')}`
    let checkout: { authorization_url: string }
    try {
      checkout = await initializeTransaction(secret, {
        email: payerEmail(contact, new URL(base).hostname),
        amountMinor,
        currency: config.currency,
        reference,
        callbackUrl: `${base}/pay/return`,
        metadata: {
          source: 'wacrm',
          custom_fields: [
            { display_name: 'For', variable_name: 'description', value: description },
            { display_name: 'Customer', variable_name: 'customer', value: contact.name || contact.phone || '' },
          ],
        },
      })
    } catch (err) {
      const msg = err instanceof PaystackError ? err.message : 'Could not reach Paystack.'
      return NextResponse.json({ error: `Paystack: ${msg}` }, { status: 502 })
    }

    const { data: row, error: insertError } = await db
      .from('payment_requests')
      .insert({
        account_id: accountId,
        contact_id: contact.id,
        conversation_id: conversationId,
        deal_id: dealId,
        created_by: userId,
        reference,
        amount_minor: amountMinor,
        currency: config.currency,
        description,
        authorization_url: checkout.authorization_url,
      })
      .select('*')
      .single()
    if (insertError || !row) {
      console.error('[payments/requests POST] insert failed:', insertError)
      return NextResponse.json({ error: 'Could not save the payment request.' }, { status: 500 })
    }

    const amount = formatMinor(amountMinor, config.currency)
    const text = `💳 Payment request: ${amount} for ${description}.\n\nPay securely with Mobile Money or card here:\n${checkout.authorization_url}\n\nReference: ${reference}`
    try {
      await sendMessageToConversation(supabase, accountId, {
        conversationId,
        messageType: 'text',
        contentText: text,
        senderId: userId,
      })
    } catch (err) {
      // The link exists and is recorded; only the chat message failed (most
      // often: the customer's 24-hour window has closed). Hand the link back
      // so the agent can share it another way.
      const msg = err instanceof SendMessageError ? err.message : 'The message could not be sent.'
      return NextResponse.json({ data: row, warning: `Link created but not sent: ${msg}` }, { status: 201 })
    }
    return NextResponse.json({ data: row }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
