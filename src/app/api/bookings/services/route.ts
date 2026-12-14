import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { parseService } from '@/lib/bookings/validate'

const MAX_SERVICES = 100
const SERVICE_COLUMNS = 'id, name, description, duration_minutes, price_minor, is_active, sort_order'

const normalise = (s: Record<string, unknown>) => ({ ...s, price_minor: s.price_minor === null ? null : Number(s.price_minor) })

/** GET /api/bookings/services: any member. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase
      .from('booking_services')
      .select(SERVICE_COLUMNS)
      .eq('account_id', accountId)
      .order('sort_order')
      .order('name')
    if (error) throw error
    return NextResponse.json({ data: (data ?? []).map(normalise) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST /api/bookings/services: admin+. */
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseService(body)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const db = supabaseAdmin()
    const { count } = await db.from('booking_services').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    if ((count ?? 0) >= MAX_SERVICES) return NextResponse.json({ error: `You can have up to ${MAX_SERVICES} services.` }, { status: 400 })
    const { data, error } = await db
      .from('booking_services')
      .insert({ account_id: accountId, ...parsed.value, sort_order: parsed.value.sort_order || (count ?? 0) })
      .select(SERVICE_COLUMNS)
      .single()
    if (error) throw error
    return NextResponse.json({ data: normalise(data) }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
