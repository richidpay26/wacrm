import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { INVOICE_COLUMNS, billingInstructions, canPayOnline } from '@/lib/platform/billing'

/** GET /api/billing/invoices: this business's commission invoices. Admin+. */
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const [{ data, error }, { data: plan }] = await Promise.all([
      supabase
        .from('commission_invoices')
        .select(INVOICE_COLUMNS)
        .eq('account_id', accountId)
        .neq('status', 'void')
        .order('period', { ascending: false })
        .limit(36),
      supabase.from('account_plans').select('commission_bps').eq('account_id', accountId).maybeSingle(),
    ])
    if (error) throw error
    return NextResponse.json({
      data: {
        commission_bps: plan ? Number(plan.commission_bps) : null,
        instructions: billingInstructions(),
        invoices: (data ?? []).map((i) => ({ ...i, pay_online: canPayOnline(i.currency as string) })),
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
