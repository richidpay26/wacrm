import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { isUuid, parseCategory } from '@/lib/ordering/validate'

/** PATCH /api/ordering/categories/:id — admin+. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Category not found.' }, { status: 404 })
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseCategory(body, true)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { data, error } = await supabaseAdmin()
      .from('menu_categories')
      .update(parsed.value)
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id, name, description, sort_order, is_active')
      .maybeSingle()
    if (error) {
      console.error('[ordering/categories PATCH]', error)
      return NextResponse.json({ error: 'Could not save the category.' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Category not found.' }, { status: 404 })
    return NextResponse.json({ data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE /api/ordering/categories/:id — admin+. Removes its items too; past orders keep their own copy. */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Category not found.' }, { status: 404 })
    const { data, error } = await supabaseAdmin()
      .from('menu_categories')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id')
      .maybeSingle()
    if (error) {
      console.error('[ordering/categories DELETE]', error)
      return NextResponse.json({ error: 'Could not delete the category.' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Category not found.' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
