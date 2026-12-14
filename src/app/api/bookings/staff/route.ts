import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { parseStaff } from '@/lib/bookings/validate'
import { ownServiceIds, STAFF_COLUMNS } from '@/lib/bookings/staff-admin'

const MAX_STAFF = 50

/** GET /api/bookings/staff: any member. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase
      .from('booking_staff')
      .select(STAFF_COLUMNS)
      .eq('account_id', accountId)
      .order('sort_order')
      .order('name')
    if (error) throw error
    return NextResponse.json({ data: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST /api/bookings/staff: admin+. */
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseStaff(body)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const db = supabaseAdmin()
    const { count } = await db.from('booking_staff').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    if ((count ?? 0) >= MAX_STAFF) return NextResponse.json({ error: `You can add up to ${MAX_STAFF} people or rooms.` }, { status: 400 })
    const service_ids = await ownServiceIds(accountId, parsed.value.service_ids ?? [])
    const { data, error } = await db
      .from('booking_staff')
      .insert({ account_id: accountId, ...parsed.value, service_ids, sort_order: parsed.value.sort_order || (count ?? 0) })
      .select(STAFF_COLUMNS)
      .single()
    if (error) throw error
    return NextResponse.json({ data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
