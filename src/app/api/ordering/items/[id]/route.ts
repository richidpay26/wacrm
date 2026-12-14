import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { isUuid, parseItem } from '@/lib/ordering/validate'
import { MEDICINE_NOT_OFFERED } from '@/lib/ordering/medicine'

const ITEM_COLUMNS = 'id, category_id, name, description, price_minor, image_url, options, sort_order, is_active, is_medicine, stock_qty'

/** PATCH /api/ordering/items/:id — admin+. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Item not found.' }, { status: 404 })
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseItem(body, true)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const db = supabaseAdmin()
    if (parsed.value.category_id) {
      const { data: cat } = await db
        .from('menu_categories')
        .select('id')
        .eq('id', parsed.value.category_id)
        .eq('account_id', accountId)
        .maybeSingle()
      if (!cat) return NextResponse.json({ error: 'Choose a category.' }, { status: 400 })
    }
    // A medicine is never offered in WhatsApp (migration 080 enforces it too).
    if (parsed.value.is_medicine) parsed.value.is_active = false
    else if (parsed.value.is_active && parsed.value.is_medicine === undefined) {
      const { data: current } = await db.from('menu_items').select('is_medicine').eq('id', id).eq('account_id', accountId).maybeSingle()
      if (current?.is_medicine) return NextResponse.json({ error: MEDICINE_NOT_OFFERED }, { status: 400 })
    }
    const { data, error } = await db
      .from('menu_items')
      .update(parsed.value)
      .eq('id', id)
      .eq('account_id', accountId)
      .select(ITEM_COLUMNS)
      .maybeSingle()
    if (error) {
      console.error('[ordering/items PATCH]', error)
      return NextResponse.json({ error: 'Could not save the item.' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Item not found.' }, { status: 404 })
    return NextResponse.json({ data: { ...data, price_minor: Number(data.price_minor) } })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE /api/ordering/items/:id — admin+. Past orders keep their copy of the name and price. */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Item not found.' }, { status: 404 })
    const { data, error } = await supabaseAdmin()
      .from('menu_items')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id')
      .maybeSingle()
    if (error) {
      console.error('[ordering/items DELETE]', error)
      return NextResponse.json({ error: 'Could not delete the item.' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Item not found.' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
