import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { platformErrorResponse, requirePlatformAdmin } from '@/lib/platform/admin'
import { INVOICE_COLUMNS } from '@/lib/platform/billing'
import { isUuid } from '@/lib/ordering/validate'

/**
 * PATCH /api/platform/invoices/:id { action: 'paid' | 'void' | 'reopen', note? }
 *  paid   - money arrived another way (bank transfer, cash)
 *  void   - cancel an open invoice
 *  reopen - undo a manual paid or a void
 * A Paystack payment cannot be reopened here: refund it in Paystack.
 */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await requirePlatformAdmin()
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = ((await request.json().catch(() => null)) ?? {}) as { action?: unknown; note?: unknown }
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : ''
    const db = supabaseAdmin()
    const { data: inv } = await db.from('commission_invoices').select('id, status, paid_method').eq('id', id).maybeSingle()
    if (!inv) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    let patch: Record<string, unknown>
    let from: string
    if (body.action === 'paid') {
      patch = { status: 'paid', paid_at: new Date().toISOString(), paid_method: 'manual', paid_note: note || null }
      from = 'open'
    } else if (body.action === 'void') {
      patch = { status: 'void', paid_note: note || null }
      from = 'open'
    } else if (body.action === 'reopen') {
      if (inv.status === 'paid' && inv.paid_method === 'paystack') {
        return NextResponse.json({ error: 'This was paid through Paystack. Refund it in Paystack instead.' }, { status: 409 })
      }
      patch = { status: 'open', paid_at: null, paid_method: null, paid_note: null }
      from = inv.status === 'open' ? 'none' : (inv.status as string)
    } else {
      return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    }
    const { data, error } = await db
      .from('commission_invoices')
      .update(patch)
      .eq('id', id)
      .eq('status', from)
      .select(INVOICE_COLUMNS)
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'The invoice changed meanwhile. Refresh and try again.' }, { status: 409 })
    return NextResponse.json({ data })
  } catch (err) {
    return platformErrorResponse(err, 'invoice PATCH')
  }
}
