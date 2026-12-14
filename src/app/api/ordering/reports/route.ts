import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { cashHeld, previousPeriod, resolvePeriod, summarize } from '@/lib/ordering/reports'
import { loadBusinessClock, loadPeriodOrders } from '@/lib/ordering/report-data'

/**
 * GET /api/ordering/reports?period=today|yesterday|7d|30d|month[&month=YYYY-MM]
 * Any member. Sales for the period in the business's timezone, the cash
 * riders still hold (all time), and the period's expenses.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const clock = await loadBusinessClock(supabase, accountId)
    const period = resolvePeriod(url.searchParams.get('period') ?? 'today', clock.timezone, new Date(), url.searchParams.get('month'))
    if (!period) return NextResponse.json({ error: 'Unknown period.' }, { status: 400 })
    const prev = previousPeriod(url.searchParams.get('period') ?? 'today', period)

    const [{ orders, truncated }, before, held, riders, expenses] = await Promise.all([
      loadPeriodOrders(supabase, accountId, period, clock.timezone),
      loadPeriodOrders(
        supabase,
        accountId,
        prev,
        clock.timezone,
        'id, status, fulfilment, payment_method, subtotal_minor, delivery_fee_minor, total_minor, placed_at, contact_id',
      ),
      supabase
        .from('orders')
        .select('id, rider_id, status, payment_method, cash_settled_at, total_minor')
        .eq('account_id', accountId)
        .eq('status', 'completed')
        .eq('payment_method', 'cash')
        .is('cash_settled_at', null)
        .not('rider_id', 'is', null)
        .limit(5000),
      supabase.from('riders').select('id, name, is_active, on_duty').eq('account_id', accountId).order('name'),
      supabase
        .from('expenses')
        .select('id, spent_on, category, description, amount_minor, currency')
        .eq('account_id', accountId)
        .gte('spent_on', period.from)
        .lte('spent_on', period.to)
        .order('spent_on', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(1000),
    ])

    const expenseItems = (expenses.data ?? []).map((e) => ({ ...e, amount_minor: Number(e.amount_minor) }))
    return NextResponse.json({
      data: {
        period,
        timezone: clock.timezone,
        currency: clock.currency,
        truncated,
        summary: summarize(orders, period, clock.timezone),
        previous: { period: prev, totals: summarize(before.orders, prev, clock.timezone).totals },
        cash_held: cashHeld((held.data ?? []) as Parameters<typeof cashHeld>[0]),
        riders: riders.data ?? [],
        expenses: {
          items: expenseItems,
          // Expenses in another currency are listed but not subtracted.
          total_minor: expenseItems.filter((e) => e.currency === clock.currency).reduce((s, e) => s + e.amount_minor, 0),
        },
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
