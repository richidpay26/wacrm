import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { DEFAULT_BOOKING_SETTINGS, parseBookingSettings, SETTINGS_COLUMNS } from '@/lib/bookings/validate'

/** GET /api/bookings/settings: any member. Defaults when booking was never set up. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data } = await supabase.from('booking_settings').select(SETTINGS_COLUMNS).eq('account_id', accountId).maybeSingle()
    if (data) return NextResponse.json({ data })
    const { data: account } = await supabase.from('accounts').select('name, default_currency').eq('id', accountId).maybeSingle()
    return NextResponse.json({
      data: {
        ...DEFAULT_BOOKING_SETTINGS,
        business_name: String(account?.name ?? '').slice(0, 60),
        currency: /^[A-Z]{3}$/.test(String(account?.default_currency ?? '')) ? account?.default_currency : 'USD',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PUT /api/bookings/settings: admin+. */
export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseBookingSettings(body)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const db = supabaseAdmin()
    if (parsed.value.is_enabled) {
      const { count } = await db
        .from('booking_services')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('is_active', true)
      if (!count) return NextResponse.json({ error: 'Add at least one service before turning booking on.' }, { status: 400 })
    }
    const { data, error } = await db
      .from('booking_settings')
      .upsert({ account_id: accountId, ...parsed.value }, { onConflict: 'account_id' })
      .select(SETTINGS_COLUMNS)
      .single()
    if (error) {
      console.error('[bookings/settings PUT]', error)
      return NextResponse.json({ error: 'Could not save the settings.' }, { status: 500 })
    }
    return NextResponse.json({ data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
