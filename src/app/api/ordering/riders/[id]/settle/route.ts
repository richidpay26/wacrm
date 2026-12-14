import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { isUuid } from '@/lib/ordering/validate'

/**
 * POST /api/ordering/riders/:id/settle — admin+. Body: { before: ISO time }.
 * Marks the cash this rider collected as handed in: completed cash
 * deliveries not yet settled, finished at or before `before` (the moment
 * the screen showed the amount, so a delivery that lands meanwhile stays
 * open for next time).
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Rider not found.' }, { status: 404 })
    const body = (await request.json().catch(() => ({}))) as { before?: unknown }
    const before = typeof body.before === 'string' && !Number.isNaN(Date.parse(body.before)) ? new Date(body.before) : null
    if (!before) return NextResponse.json({ error: 'Refresh the page and try again.' }, { status: 400 })

    const db = supabaseAdmin()
    const { data: rider } = await db.from('riders').select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!rider) return NextResponse.json({ error: 'Rider not found.' }, { status: 404 })

    const { data, error } = await db
      .from('orders')
      .update({ cash_settled_at: new Date().toISOString(), cash_settled_by: userId })
      .eq('account_id', accountId)
      .eq('rider_id', id)
      .eq('status', 'completed')
      .eq('payment_method', 'cash')
      .is('cash_settled_at', null)
      .lte('completed_at', before.toISOString())
      .select('id, total_minor')
    if (error) {
      console.error('[ordering/riders settle]', error)
      return NextResponse.json({ error: 'Could not record the handover.' }, { status: 500 })
    }
    const rows = data ?? []
    return NextResponse.json({ data: { orders: rows.length, cash_minor: rows.reduce((s, r) => s + Number(r.total_minor), 0) } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
