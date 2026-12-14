import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'

const PAGE_SIZE = 50
const SORTS = ['spend', 'orders', 'recent']

/** GET /api/ordering/customers?q=&sort=spend|orders|recent&page=1 — any member. */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const page = Math.max(1, Math.min(1000, Number(url.searchParams.get('page')) || 1))
    const sort = SORTS.includes(url.searchParams.get('sort') ?? '') ? url.searchParams.get('sort')! : 'spend'
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 60).replace(/[%_\\]/g, ' ').trim()
    const { data, error } = await supabase.rpc('ordering_customers', {
      p_account_id: accountId,
      p_search: q,
      p_sort: sort,
      p_limit: PAGE_SIZE,
      p_offset: (page - 1) * PAGE_SIZE,
    })
    if (error) {
      console.error('[ordering/customers GET]', error)
      return NextResponse.json({ error: 'Could not load customers.' }, { status: 500 })
    }
    const rows = (data ?? []) as { total_count: number | string; spend_minor: number | string; orders_count: number | string }[]
    return NextResponse.json({
      data: rows.map((r) => ({ ...r, total_count: undefined, spend_minor: Number(r.spend_minor), orders_count: Number(r.orders_count) })),
      total: rows.length ? Number(rows[0].total_count) : 0,
      page,
      page_size: PAGE_SIZE,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
