import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { parseItem } from '@/lib/ordering/validate'

const MAX_ITEMS = 300
const ITEM_COLUMNS = 'id, category_id, name, description, price_minor, image_url, options, sort_order, is_active, is_medicine, stock_qty'

/** POST /api/ordering/items — admin+. */
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseItem(body)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const db = supabaseAdmin()
    const { data: cat } = await db
      .from('menu_categories')
      .select('id')
      .eq('id', parsed.value.category_id as string)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!cat) return NextResponse.json({ error: 'Choose a category.' }, { status: 400 })
    const { count } = await db.from('menu_items').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    if ((count ?? 0) >= MAX_ITEMS) return NextResponse.json({ error: `You can have up to ${MAX_ITEMS} items.` }, { status: 400 })
    const { count: inCat } = await db
      .from('menu_items')
      .select('id', { count: 'exact', head: true })
      .eq('category_id', cat.id)
    // A medicine is never offered in WhatsApp: it starts switched off.
    if (parsed.value.is_medicine) parsed.value.is_active = false
    const { data, error } = await db
      .from('menu_items')
      .insert({ account_id: accountId, sort_order: inCat ?? 0, ...parsed.value })
      .select(ITEM_COLUMNS)
      .single()
    if (error) {
      console.error('[ordering/items POST]', error)
      return NextResponse.json({ error: 'Could not add the item.' }, { status: 500 })
    }
    return NextResponse.json({ data: { ...data, price_minor: Number(data.price_minor) } }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
