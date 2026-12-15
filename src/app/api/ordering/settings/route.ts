import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { DEFAULT_ORDERING_SETTINGS, parseSettings } from '@/lib/ordering/validate'


/** GET /api/ordering/settings — any member. Also says whether a payment gateway is set up, and in which currency. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data } = await supabase
      .from('ordering_settings')
      .select('is_enabled, business_name, welcome_text, trigger_keywords, currency, delivery_enabled, pickup_enabled, delivery_fee_minor, cash_enabled, online_enabled, upsell_item_id, upsell_text, review_url, default_ready_minutes, timezone, opening_hours, closed_message, business_phone, business_address, receipt_footer, receipt_whatsapp')
      .eq('account_id', accountId)
      .maybeSingle()
    const { data: pay } = await supabaseAdmin()
      .from('payment_configs')
      .select('currency, is_active')
      .eq('account_id', accountId)
      .maybeSingle()
    const settings = data ?? { ...DEFAULT_ORDERING_SETTINGS, currency: pay?.currency ?? 'USD' }
    return NextResponse.json({
      data: { ...settings, delivery_fee_minor: Number(settings.delivery_fee_minor) },
      payments: pay?.is_active ? { currency: pay.currency } : null,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PUT /api/ordering/settings — admin+. */
export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseSettings(body)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const v = parsed.value
    const db = supabaseAdmin()

    if (v.online_enabled) {
      const { data: pay } = await db.from('payment_configs').select('currency, is_active').eq('account_id', accountId).maybeSingle()
      if (!pay?.is_active) {
        return NextResponse.json({ error: 'Online payment needs Paystack or Ziina. Connect one in Settings, Payments first.' }, { status: 400 })
      }
      if (pay.currency !== v.currency) {
        return NextResponse.json({ error: `Your payment gateway charges in ${pay.currency}, so the menu currency must be ${pay.currency} too.` }, { status: 400 })
      }
    }
    if (v.upsell_item_id) {
      const { data: item } = await db.from('menu_items').select('id').eq('id', v.upsell_item_id).eq('account_id', accountId).eq('is_medicine', false).maybeSingle()
      if (!item) return NextResponse.json({ error: 'The suggested add-on must be on your menu and not a medicine.' }, { status: 400 })
    }
    if (v.is_enabled) {
      const { count } = await db.from('menu_items').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('is_active', true)
      if (!count) return NextResponse.json({ error: 'Add at least one menu item before turning ordering on.' }, { status: 400 })
    }

    const { data, error } = await db
      .from('ordering_settings')
      .upsert({ account_id: accountId, ...v }, { onConflict: 'account_id' })
      .select('is_enabled, business_name, welcome_text, trigger_keywords, currency, delivery_enabled, pickup_enabled, delivery_fee_minor, cash_enabled, online_enabled, upsell_item_id, upsell_text, review_url, default_ready_minutes, timezone, opening_hours, closed_message, business_phone, business_address, receipt_footer, receipt_whatsapp')
      .single()
    if (error) {
      console.error('[ordering/settings PUT]', error)
      return NextResponse.json({ error: 'Could not save the settings.' }, { status: 500 })
    }
    return NextResponse.json({ data: { ...data, delivery_fee_minor: Number(data.delivery_fee_minor) } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
