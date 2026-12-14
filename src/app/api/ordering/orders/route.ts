import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { confirmPayment } from '@/lib/payments/confirm'

const OPEN = ['awaiting_payment', 'placed', 'accepted', 'ready', 'out_for_delivery']
const RECHECK_AFTER_MS = 60_000
const RECHECK_MAX = 5

const COLUMNS =
  'id, order_number, status, fulfilment, address, location_lat, location_lng, contact_phone, rider_id, payment_method, payment_status, note, currency, subtotal_minor, delivery_fee_minor, total_minor, ready_minutes, placed_at, accepted_at, ready_at, dispatched_at, completed_at, cancelled_at, created_at, conversation_id, payment_request_id, contacts(id, name, phone), riders(id, name, phone), order_items(id, name, quantity, unit_price_minor)'

/**
 * GET /api/ordering/orders — any member. Open orders plus those finished
 * in the last 12 hours, for the kitchen board. Orders waiting on an
 * online payment are quietly re-checked with Paystack (covers a customer
 * who paid but closed the page before being sent back).
 */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const since = new Date(Date.now() - 12 * 3600_000).toISOString()
    const load = () =>
      supabase
        .from('orders')
        .select(COLUMNS)
        .eq('account_id', accountId)
        .or(`status.in.(${OPEN.join(',')}),and(status.in.(completed,cancelled),updated_at.gte.${since})`)
        .order('created_at', { ascending: true })
        .limit(200)

    const first = await load()
    let data = first.data
    if (first.error) {
      console.error('[ordering/orders GET]', first.error)
      return NextResponse.json({ error: 'Could not load orders.' }, { status: 500 })
    }

    const waiting = (data ?? []).filter((o) => o.status === 'awaiting_payment' && o.payment_request_id).map((o) => o.payment_request_id as string)
    if (waiting.length) {
      const { data: reqs } = await supabaseAdmin()
        .from('payment_requests')
        .select('reference, status, last_checked_at')
        .in('id', waiting)
        .eq('account_id', accountId)
      const now = Date.now()
      const stale = (reqs ?? [])
        .filter((r) => r.status === 'pending')
        .filter((r) => !r.last_checked_at || now - new Date(r.last_checked_at).getTime() > RECHECK_AFTER_MS)
        .slice(0, RECHECK_MAX)
      if (stale.length) {
        const results = await Promise.allSettled(stale.map((r) => confirmPayment(r.reference)))
        if (results.some((r) => r.status === 'fulfilled' && r.value.state === 'paid')) ({ data } = await load())
      }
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
    return NextResponse.json({ data: orders })
  } catch (err) {
    return toErrorResponse(err)
  }
}
