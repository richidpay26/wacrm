import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'

/** GET /api/ordering/menu — any member. Every category and item, inactive ones included. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const [cats, items] = await Promise.all([
      supabase
        .from('menu_categories')
        .select('id, name, description, sort_order, is_active')
        .eq('account_id', accountId)
        .order('sort_order')
        .order('created_at'),
      supabase
        .from('menu_items')
        .select('id, category_id, name, description, price_minor, image_url, options, sort_order, is_active, is_medicine, stock_qty')
        .eq('account_id', accountId)
        .order('sort_order')
        .order('created_at'),
    ])
    if (cats.error || items.error) {
      console.error('[ordering/menu GET]', cats.error ?? items.error)
      return NextResponse.json({ error: 'Could not load the menu.' }, { status: 500 })
    }
    return NextResponse.json({
      categories: cats.data ?? [],
      items: (items.data ?? []).map((i) => ({ ...i, price_minor: Number(i.price_minor) })),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
