import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { verifyTransaction } from '@/lib/payments/paystack'
import { confirmInvoicePayment } from '@/lib/platform/billing'
import { confirmSubscriptionPayment, SUB_REF_PREFIX } from '@/lib/platform/subscription'

/**
 * POST /api/billing/confirm { reference }: called by the page Paystack
 * returns to. Asks Paystack directly; the browser's word is not enough.
 */
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = ((await request.json().catch(() => null)) ?? {}) as { reference?: unknown }
    const reference = typeof body.reference === 'string' ? body.reference.slice(0, 64) : ''
    const db = supabaseAdmin()
    if (reference.startsWith(SUB_REF_PREFIX)) {
      const { data: mine } = await db
        .from('subscription_payments')
        .select('id')
        .eq('reference', reference)
        .eq('account_id', accountId)
        .maybeSingle()
      if (!mine) return NextResponse.json({ data: { result: 'not_found' } })
      const { result, paid_until } = await confirmSubscriptionPayment(db, reference, verifyTransaction)
      return NextResponse.json({ data: { result, number: null, subscription: true, paid_until: paid_until ?? null } })
    }
    const { data: own } = await db
      .from('commission_invoices')
      .select('id')
      .eq('paystack_reference', reference)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!reference || !own) return NextResponse.json({ data: { result: 'not_found' } })
    const { result, invoice } = await confirmInvoicePayment(db, reference, verifyTransaction)
    return NextResponse.json({ data: { result, number: invoice?.number ?? null } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
