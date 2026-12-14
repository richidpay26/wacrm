import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { parseExpense } from '@/lib/ordering/validate'

const COLUMNS = 'id, spent_on, category, description, amount_minor, currency'

/** POST /api/ordering/expenses — admin+. Body: { spent_on, category, description, amount }. Recorded in the menu currency. */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseExpense(body)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const db = supabaseAdmin()
    const { data: s } = await db.from('ordering_settings').select('currency').eq('account_id', accountId).maybeSingle()
    const { data, error } = await db
      .from('expenses')
      .insert({ account_id: accountId, created_by: userId, currency: (s?.currency as string | undefined) ?? 'USD', ...parsed.value })
      .select(COLUMNS)
      .single()
    if (error) {
      console.error('[ordering/expenses POST]', error)
      return NextResponse.json({ error: 'Could not save the expense.' }, { status: 500 })
    }
    return NextResponse.json({ data: { ...data, amount_minor: Number(data.amount_minor) } }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
