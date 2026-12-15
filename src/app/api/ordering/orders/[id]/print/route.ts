import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadPrintData } from '@/lib/ordering/print-data'
import { docAllowed, docsFor } from '@/lib/ordering/receipt'
import { isUuid } from '@/lib/ordering/validate'

/** GET /api/ordering/orders/:id/print: any member. The order as tickets, bills and receipts print it. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await getCurrentAccount()
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Order not found.' }, { status: 404 })
    const data = await loadPrintData(supabaseAdmin(), accountId, id)
    if (!data) return NextResponse.json({ error: 'Order not found.' }, { status: 404 })
    return NextResponse.json({ data: { ...data, docs: docsFor(data.order) } })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ordering/orders/:id/print: agent+. Body: { doc: 'receipt' }.
 * Records the first receipt print, so every later one says "copy".
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent')
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Order not found.' }, { status: 404 })
    const body = (await request.json().catch(() => ({}))) as { doc?: unknown }
    if (body.doc !== 'receipt') return NextResponse.json({ data: { recorded: false } })
    const db = supabaseAdmin()
    const data = await loadPrintData(db, accountId, id)
    if (!data) return NextResponse.json({ error: 'Order not found.' }, { status: 404 })
    if (!docAllowed('receipt', data.order)) {
      return NextResponse.json({ error: 'This order is not paid yet, so it has a bill, not a receipt.' }, { status: 409 })
    }
    await db
      .from('orders')
      .update({ receipt_printed_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .is('receipt_printed_at', null)
    return NextResponse.json({ data: { recorded: true } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
