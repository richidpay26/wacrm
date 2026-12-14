import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { parseService } from '@/lib/bookings/validate'
import { isUuid } from '@/lib/ordering/validate'

const COLUMNS = 'id, name, description, duration_minutes, price_minor, is_active, sort_order'
const notFound = () => NextResponse.json({ error: 'Service not found.' }, { status: 404 })

/** PATCH /api/bookings/services/:id: admin+. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await context.params
    if (!isUuid(id)) return notFound()
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseService(body, true)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { data, error } = await supabaseAdmin()
      .from('booking_services')
      .update(parsed.value)
      .eq('id', id)
      .eq('account_id', accountId)
      .select(COLUMNS)
      .maybeSingle()
    if (error) throw error
    if (!data) return notFound()
    return NextResponse.json({ data: { ...data, price_minor: data.price_minor === null ? null : Number(data.price_minor) } })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE /api/bookings/services/:id: admin+. Past bookings keep the service's name. */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await context.params
    if (!isUuid(id)) return notFound()
    const { data, error } = await supabaseAdmin().from('booking_services').delete().eq('id', id).eq('account_id', accountId).select('id')
    if (error) throw error
    if (!data?.length) return notFound()
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
