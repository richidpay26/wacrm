import { NextResponse, after } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { verifyTransaction, verifyWebhookSignature } from '@/lib/payments/paystack'
import { BILLING_REF_PREFIX, confirmInvoicePayment, platformPaystackKey } from '@/lib/platform/billing'
import { confirmSubscriptionPayment, SUB_REF_PREFIX } from '@/lib/platform/subscription'
import { confirmPayment, loadPaymentSecret, loadRequestByReference } from '@/lib/payments/confirm'

export const maxDuration = 60

/**
 * POST /api/payments/paystack/webhook — OPTIONAL.
 *
 * A Paystack account has a single webhook URL. If that URL already
 * serves another site, leave it there: payments are still confirmed by
 * the customer's return page and by the inbox re-check. Point it here
 * only when this CRM is the account's only Paystack integration.
 *
 * The signature is checked with the secret key of the account that
 * owns the reference, then confirmPayment() still asks Paystack
 * directly before anything is marked paid. Unknown references get 200
 * so Paystack does not keep retrying charges made elsewhere.
 */
export async function POST(request: Request) {
  const raw = await request.text()
  if (raw.length > 256 * 1024) return NextResponse.json({ error: 'Payload too large' }, { status: 413 })

  let event: { event?: string; data?: { reference?: string } }
  try {
    event = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const reference = event.data?.reference
  // Platform commission payments: signed with the platform's own key.
  // Platform subscription payments (checkout and renewals): same key.
  if (event.event === 'charge.success' && typeof reference === 'string' && reference.startsWith(SUB_REF_PREFIX)) {
    const key = platformPaystackKey()
    if (!key || !verifyWebhookSignature(raw, request.headers.get('x-paystack-signature'), key)) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
    }
    after(async () => {
      try {
        await confirmSubscriptionPayment(supabaseAdmin(), reference, verifyTransaction)
      } catch (err) {
        console.error('[payments/webhook] subscription confirm failed:', err)
      }
    })
    return NextResponse.json({ status: 'received' })
  }
  if (event.event === 'charge.success' && typeof reference === 'string' && reference.startsWith(BILLING_REF_PREFIX)) {
    const key = platformPaystackKey()
    if (!key || !verifyWebhookSignature(raw, request.headers.get('x-paystack-signature'), key)) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
    }
    after(async () => {
      try {
        await confirmInvoicePayment(supabaseAdmin(), reference, verifyTransaction)
      } catch (err) {
        console.error('[payments/webhook] billing confirm failed:', err)
      }
    })
    return NextResponse.json({ status: 'received' })
  }
  if (event.event !== 'charge.success' || typeof reference !== 'string' || !reference.startsWith('wcr_')) {
    return NextResponse.json({ status: 'ignored' })
  }

  const db = supabaseAdmin()
  const row = await loadRequestByReference(db, reference)
  if (!row) return NextResponse.json({ status: 'ignored' })

  const secret = await loadPaymentSecret(db, row.account_id)
  if (!secret || !verifyWebhookSignature(raw, request.headers.get('x-paystack-signature'), secret)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  after(async () => {
    try {
      await confirmPayment(reference, secret)
    } catch (err) {
      console.error('[payments/webhook] confirm failed:', err)
    }
  })
  return NextResponse.json({ status: 'received' })
}
