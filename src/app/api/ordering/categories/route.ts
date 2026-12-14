import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { parseCategory } from '@/lib/ordering/validate'

const MAX_CATEGORIES = 30

/** POST /api/ordering/categories — admin+. */
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseCategory(body)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const db = supabaseAdmin()
    const { count } = await db.from('menu_categories').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    if ((count ?? 0) >= MAX_CATEGORIES) {
      return NextResponse.json({ error: `You can have up to ${MAX_CATEGORIES} categories.` }, { status: 400 })
    }
    const { data, error } = await db
      .from('menu_categories')
      .insert({ account_id: accountId, sort_order: count ?? 0, ...parsed.value })
      .select('id, name, description, sort_order, is_active')
      .single()
    if (error) {
      console.error('[ordering/categories POST]', error)
      return NextResponse.json({ error: 'Could not add the category.' }, { status: 500 })
    }
    return NextResponse.json({ data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
