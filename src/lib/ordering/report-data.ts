/**
 * Loads what the reports add up. Reads go through the signed-in user's
 * client, so row-level security keeps every query inside their account.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, isValidTimeZone, startOfLocalDay } from './hours'
import type { Period, ReportOrder } from './reports'

export const REPORT_ORDER_COLUMNS =
  'id, order_number, status, fulfilment, payment_method, subtotal_minor, delivery_fee_minor, total_minor, placed_at, accepted_at, ready_at, dispatched_at, completed_at, rider_id, cash_settled_at, contact_id, order_items(name, quantity, unit_price_minor)'

const PAGE = 1000
const MAX_ORDERS = 20_000

export interface BusinessClock {
  timezone: string
  currency: string
  businessName: string
}

export async function loadBusinessClock(db: SupabaseClient, accountId: string): Promise<BusinessClock> {
  const { data } = await db
    .from('ordering_settings')
    .select('timezone, currency, business_name')
    .eq('account_id', accountId)
    .maybeSingle()
  const tz = data?.timezone as string | undefined
  return {
    timezone: isValidTimeZone(tz) ? tz : 'UTC',
    currency: (data?.currency as string | undefined) ?? 'USD',
    businessName: (data?.business_name as string | undefined) ?? '',
  }
}

/** UTC bounds of a period of local days: [from, to). */
export function periodBounds(period: Period, tz: string): { fromIso: string; toIso: string } {
  return {
    fromIso: startOfLocalDay(period.from, tz).toISOString(),
    toIso: startOfLocalDay(addDays(period.to, 1), tz).toISOString(),
  }
}

/** Placed orders in the period (not baskets, not unpaid online orders). */
export async function loadPeriodOrders(
  db: SupabaseClient,
  accountId: string,
  period: Period,
  tz: string,
  columns = REPORT_ORDER_COLUMNS,
): Promise<{ orders: ReportOrder[]; truncated: boolean }> {
  const { fromIso, toIso } = periodBounds(period, tz)
  const orders: ReportOrder[] = []
  for (let offset = 0; offset < MAX_ORDERS; offset += PAGE) {
    const { data, error } = await db
      .from('orders')
      .select(columns)
      .eq('account_id', accountId)
      .not('placed_at', 'is', null)
      .gte('placed_at', fromIso)
      .lt('placed_at', toIso)
      .not('status', 'in', '(cart,awaiting_payment)')
      .order('placed_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + PAGE - 1)
    if (error) throw error
    const rows = (data ?? []) as unknown as ReportOrder[]
    orders.push(...rows)
    if (rows.length < PAGE) return { orders, truncated: false }
  }
  return { orders, truncated: true }
}
