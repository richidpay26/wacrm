import crypto from 'node:crypto'
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { initializeTransaction, PaystackError } from '@/lib/payments/paystack'
import { BILLING_REF_PREFIX, canPayOnline, platformPaystackKey, siteUrl } from '@/lib/platform/billing'
import { isUuid } from '@/lib/ordering/validate'

/**
 * POST /api/billing/invoices/:id/pay: start a Paystack payment for an
 * open invoice, into the platform's own Paystack account. Admin+.
 * Returns the Paystack page to send the browser to.
 */
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: inv } = await db
      .from('commission_invoices')
      .select('id, number, status, currency, amount_minor')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!inv) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })
    if (inv.status !== 'open') return NextResponse.json({ error: 'This invoice is not waiting for payment.' }, { status: 409 })
    const key = platformPaystackKey()
    const base = siteUrl()
    if (!key || !base || !canPayOnline(inv.currency as string)) {
      return NextResponse.json({ error: 'Online payment is not available for this invoice.' }, { status: 409 })
    }
    const { data: me } = await db.from('profiles').select('email').eq('user_id', userId).maybeSingle()
    if (!me?.email) return NextResponse.json({ error: 'Your profile has no email address.' }, { status: 409 })

    const reference = `${BILLING_REF_PREFIX}${crypto.randomBytes(9).toString('hex')}`
    const { error: refErr } = await db
      .from('commission_invoices')
      .update({ paystack_reference: reference })
      .eq('id', inv.id)
      .eq('status', 'open')
    if (refErr) throw refErr
    try {
      const tx = await initializeTransaction(key, {
        email: me.email as string,
        amountMinor: Number(inv.amount_minor),
        currency: inv.currency as string,
        reference,
        callbackUrl: `${base}/billing/return`,
        metadata: { invoice_number: inv.number, kind: 'platform_commission' },
      })
      return NextResponse.json({ data: { url: tx.authorization_url } })
    } catch (err) {
      if (err instanceof PaystackError) {
        console.error('[billing pay] Paystack refused:', err.message)
        return NextResponse.json({ error: 'Paystack could not start the payment. Try again later.' }, { status: 502 })
      }
      throw err
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
