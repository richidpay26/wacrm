import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { isUuid, parseRider } from '@/lib/ordering/validate'

const RIDER_COLUMNS = 'id, name, phone, is_active, on_duty, created_at'

/**
 * PATCH /api/ordering/riders/:id. Changing name, number or active needs
 * admin+; switching someone on or off duty is open to agents too (the
 * person running the kitchen board).
 */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const dutyOnly = Object.keys(body).every((k) => k === 'on_duty')
    const { accountId } = await requireRole(dutyOnly ? 'agent' : 'admin')
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Rider not found.' }, { status: 404 })
    const parsed = parseRider(body, true)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    if (!Object.keys(parsed.value).length) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 })
    const patch = parsed.value.is_active === false ? { ...parsed.value, on_duty: false } : parsed.value
    const { data, error } = await supabaseAdmin()
      .from('riders')
      .update(patch)
      .eq('id', id)
      .eq('account_id', accountId)
      .select(RIDER_COLUMNS)
      .maybeSingle()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'A rider with this number already exists.' }, { status: 409 })
      console.error('[ordering/riders PATCH]', error)
      return NextResponse.json({ error: 'Could not save the rider.' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Rider not found.' }, { status: 404 })
    return NextResponse.json({ data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE /api/ordering/riders/:id — admin+. Past orders keep working; they just lose the rider link. */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Rider not found.' }, { status: 404 })
    const { data, error } = await supabaseAdmin()
      .from('riders')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id')
      .maybeSingle()
    if (error) {
      console.error('[ordering/riders DELETE]', error)
      return NextResponse.json({ error: 'Could not remove the rider.' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Rider not found.' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
