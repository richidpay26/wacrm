import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { addDays } from '@/lib/ordering/hours'
import { loadBusinessClock, periodBounds } from '@/lib/ordering/report-data'

const PAGE_SIZE = 50
const STATUSES = ['placed', 'accepted', 'ready', 'out_for_delivery', 'completed', 'cancelled', 'awaiting_payment']
const YMD = /^\d{4}-\d{2}-\d{2}$/

const COLUMNS =
  'id, order_number, status, fulfilment, address, location_lat, location_lng, contact_phone, payment_method, payment_status, note, currency, subtotal_minor, delivery_fee_minor, total_minor, ready_minutes, placed_at, accepted_at, ready_at, dispatched_at, completed_at, cancelled_at, cash_settled_at, conversation_id, contacts!inner(id, name, phone), riders(id, name), order_items(id, name, quantity, unit_price_minor)'

/**
 * GET /api/ordering/history?from=YYYY-MM-DD&to=YYYY-MM-DD&status=&q=&page=1
 * Any member. Placed orders, newest first. `q` is an order number, or part
 * of the customer's name or phone number. Dates are the business's local days.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const clock = await loadBusinessClock(supabase, accountId)
    const page = Math.max(1, Math.min(1000, Number(url.searchParams.get('page')) || 1))
    const status = url.searchParams.get('status') ?? ''
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 60)
    const from = url.searchParams.get('from') ?? ''
    const to = url.searchParams.get('to') ?? ''

    let query = supabase
      .from('orders')
      .select(COLUMNS, { count: 'exact' })
      .eq('account_id', accountId)
      .not('placed_at', 'is', null)
      .neq('status', 'cart')
    if (YMD.test(from) && YMD.test(to) && from <= to) {
      const { fromIso, toIso } = periodBounds({ from, to, days: [] }, clock.timezone)
      query = query.gte('placed_at', fromIso).lt('placed_at', toIso)
    } else if (YMD.test(from)) {
      query = query.gte('placed_at', periodBounds({ from, to: from, days: [] }, clock.timezone).fromIso)
    } else if (YMD.test(to)) {
      query = query.lt('placed_at', periodBounds({ from: to, to: addDays(to, 0), days: [] }, clock.timezone).toIso)
    }
    if (status === 'open') query = query.in('status', ['placed', 'accepted', 'ready', 'out_for_delivery'])
    else if (STATUSES.includes(status)) query = query.eq('status', status)
    if (q) {
      const number = q.replace(/^#/, '')
      if (/^\d{1,9}$/.test(number) && q.length <= 7) {
        query = query.eq('order_number', Number(number))
      } else {
        // Strip PostgREST filter syntax and LIKE wildcards from free text.
        const safe = q.replace(/[%_*,()\\.:"']/g, ' ').trim()
        if (safe) query = query.or(`name.ilike.*${safe}*,phone.ilike.*${safe.replace(/\D/g, '') || safe}*`, { referencedTable: 'contacts' })
      }
    }

    const { data, count, error } = await query
      .order('placed_at', { ascending: false })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1)
    if (error) {
      console.error('[ordering/history GET]', error)
      return NextResponse.json({ error: 'Could not load orders.' }, { status: 500 })
    }

    const orders = (data ?? []).map((o) => {
      const contact = Array.isArray(o.contacts) ? o.contacts[0] : o.contacts
      const rider = Array.isArray(o.riders) ? o.riders[0] : o.riders
      return {
        ...o,
        contacts: undefined,
        riders: undefined,
        contact: contact ?? null,
        rider: rider ?? null,
        subtotal_minor: Number(o.subtotal_minor),
        delivery_fee_minor: Number(o.delivery_fee_minor),
        total_minor: Number(o.total_minor),
        order_items: (o.order_items ?? []).map((i) => ({ ...i, unit_price_minor: Number(i.unit_price_minor) })),
      }
    })
    return NextResponse.json({ data: orders, total: count ?? 0, page, page_size: PAGE_SIZE, timezone: clock.timezone })
  } catch (err) {
    return toErrorResponse(err)
  }
}
