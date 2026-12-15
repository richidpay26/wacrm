import { NextResponse, after } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { verifyZiinaSignature } from '@/lib/payments/ziina'
import { confirmPayment } from '@/lib/payments/confirm'

export const maxDuration = 60

/**
 * POST /api/payments/ziina/webhook: OPTIONAL.
 *
 * Registered per business from Settings, Payments, with a secret made
 * for that business. Ziina sends payment_intent.status.updated with the
 * payment intent in `data`; we find the payment request by the intent id,
 * check the X-Hmac-Signature with that business's secret, then
 * confirmPayment() still asks Ziina directly before anything is marked
 * paid. Unknown intents get 200 so Ziina does not keep retrying.
 */
export async function POST(request: Request) {
  const raw = await request.text()
  if (raw.length > 256 * 1024) return NextResponse.json({ error: 'Payload too large' }, { status: 413 })

  let event: { event?: string; data?: { id?: unknown } }
  try {
    event = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const intentId = event.data?.id
  if (event.event !== 'payment_intent.status.updated' || typeof intentId !== 'string' || intentId.length > 100) {
    return NextResponse.json({ status: 'ignored' })
  }

  const db = supabaseAdmin()
  const { data: row } = await db
    .from('payment_requests')
    .select('reference, account_id')
    .eq('provider', 'ziina')
    .eq('provider_ref', intentId)
    .maybeSingle()
  if (!row) return NextResponse.json({ status: 'ignored' })

  const { data: cfg } = await db
    .from('payment_configs')
    .select('webhook_secret')
    .eq('account_id', row.account_id)
    .eq('provider', 'ziina')
    .maybeSingle()
  let secret = ''
  try {
    secret = cfg?.webhook_secret ? decrypt(cfg.webhook_secret as string) : ''
  } catch {
    secret = ''
  }
  if (!secret || !verifyZiinaSignature(raw, request.headers.get('x-hmac-signature'), secret)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  const reference = row.reference as string
  after(async () => {
    try {
      await confirmPayment(reference)
    } catch (err) {
      console.error('[payments/ziina/webhook] confirm failed:', err)
    }
  })
  return NextResponse.json({ status: 'received' })
}
