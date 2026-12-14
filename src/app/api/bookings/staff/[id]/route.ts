import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { parseStaff } from '@/lib/bookings/validate'
import { isUuid } from '@/lib/ordering/validate'
import { ownServiceIds, STAFF_COLUMNS } from '@/lib/bookings/staff-admin'

const notFound = () => NextResponse.json({ error: 'Not found.' }, { status: 404 })

/** PATCH /api/bookings/staff/:id: admin+. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await context.params
    if (!isUuid(id)) return notFound()
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseStaff(body, true)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const patch = { ...parsed.value }
    if (patch.service_ids) patch.service_ids = await ownServiceIds(accountId, patch.service_ids)
    const { data, error } = await supabaseAdmin()
      .from('booking_staff')
      .update(patch)
      .eq('id', id)
      .eq('account_id', accountId)
      .select(STAFF_COLUMNS)
      .maybeSingle()
    if (error) throw error
    if (!data) return notFound()
    return NextResponse.json({ data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE /api/bookings/staff/:id: admin+. Their bookings stay, keeping the name. */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await context.params
    if (!isUuid(id)) return notFound()
    const { data, error } = await supabaseAdmin().from('booking_staff').delete().eq('id', id).eq('account_id', accountId).select('id')
    if (error) throw error
    if (!data?.length) return notFound()
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
