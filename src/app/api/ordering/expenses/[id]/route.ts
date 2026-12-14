import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { isUuid } from '@/lib/ordering/validate'

/** DELETE /api/ordering/expenses/:id — admin+. */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Expense not found.' }, { status: 404 })
    const { data, error } = await supabaseAdmin()
      .from('expenses')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id')
      .maybeSingle()
    if (error) {
      console.error('[ordering/expenses DELETE]', error)
      return NextResponse.json({ error: 'Could not delete the expense.' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Expense not found.' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
