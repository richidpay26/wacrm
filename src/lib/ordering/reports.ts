/**
 * Sales reports for the Overview and Accounting pages. Pure: the API
 * loads the orders, these functions add them up by the business's
 * local days and hours.
 *
 * Sales count every placed order that was not cancelled (including ones
 * still cooking or on the way). Cancelled orders are reported apart.
 */
import { addDays, localDate, localHour } from './hours'

export interface ReportOrder {
  id: string
  order_number: number | null
  status: string
  fulfilment: 'delivery' | 'pickup' | null
  payment_method: 'online' | 'cash' | 'transfer' | null
  subtotal_minor: number
  delivery_fee_minor: number
  total_minor: number
  placed_at: string
  accepted_at: string | null
  ready_at: string | null
  dispatched_at: string | null
  completed_at: string | null
  rider_id: string | null
  cash_settled_at: string | null
  contact_id: string
  order_items: { name: string; quantity: number; unit_price_minor: number }[]
}

export interface Period {
  from: string
  to: string
  /** Every local day in the period, oldest first. */
  days: string[]
}

export type PeriodKey = 'today' | 'yesterday' | '7d' | '30d' | 'month'

const MAX_DAYS = 92

/** The period just before: the same number of days, or the month before. */
export function previousPeriod(key: string, period: Period): Period {
  if (key === 'month') {
    const [y, m] = period.from.split('-').map(Number)
    const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7)
    const to = addDays(period.from, -1)
    const from = `${prev}-01`
    const days: string[] = []
    for (let d = from; d <= to; d = addDays(d, 1)) days.push(d)
    return { from, to, days }
  }
  const n = period.days.length
  const days = period.days.map((d) => addDays(d, -n))
  return { from: days[0], to: days[days.length - 1], days }
}

/** today / yesterday / last 7 or 30 days / a calendar month ("2026-12"), in local days. */
export function resolvePeriod(key: string, tz: string, now: Date, month?: string | null): Period | null {
  const today = localDate(now, tz)
  let from: string
  let to: string
  switch (key) {
    case 'today':
      from = to = today
      break
    case 'yesterday':
      from = to = addDays(today, -1)
      break
    case '7d':
      from = addDays(today, -6)
      to = today
      break
    case '30d':
      from = addDays(today, -29)
      to = today
      break
    case 'month': {
      const m = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : today.slice(0, 7)
      from = `${m}-01`
      const [y, mm] = m.split('-').map(Number)
      to = new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10)
      break
    }
    default:
      return null
  }
  const days: string[] = []
  for (let d = from; d <= to && days.length < MAX_DAYS; d = addDays(d, 1)) days.push(d)
  return { from, to, days }
}

export interface DayRow {
  date: string
  orders: number
  sales_minor: number
  food_minor: number
  delivery_minor: number
  cash_minor: number
  online_minor: number
  cancelled: number
  cancelled_minor: number
}

export interface RiderStat {
  rider_id: string
  deliveries: number
  avg_delivery_minutes: number | null
  cash_minor: number
}

export interface Summary {
  totals: {
    orders: number
    sales_minor: number
    food_minor: number
    delivery_minor: number
    avg_order_minor: number
    cash_minor: number
    online_minor: number
    cancelled: number
    cancelled_minor: number
    open: number
    customers: number
    delivery_orders: number
    pickup_orders: number
    avg_prep_minutes: number | null
    avg_delivery_minutes: number | null
  }
  days: DayRow[]
  hours: { hour: number; orders: number; sales_minor: number }[]
  top_items: { name: string; quantity: number; sales_minor: number }[]
  riders: RiderStat[]
}

const minutesBetween = (a: string | null, b: string | null) =>
  a && b ? (new Date(b).getTime() - new Date(a).getTime()) / 60_000 : null

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null)

export function summarize(orders: readonly ReportOrder[], period: Period, tz: string): Summary {
  const dayMap = new Map<string, DayRow>(
    period.days.map((date) => [
      date,
      { date, orders: 0, sales_minor: 0, food_minor: 0, delivery_minor: 0, cash_minor: 0, online_minor: 0, cancelled: 0, cancelled_minor: 0 },
    ]),
  )
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, sales_minor: 0 }))
  const items = new Map<string, { name: string; quantity: number; sales_minor: number }>()
  const riders = new Map<string, { deliveries: number; minutes: number[]; cash_minor: number }>()
  const customers = new Set<string>()
  const prep: number[] = []
  const delivery: number[] = []
  const t = {
    orders: 0, sales_minor: 0, food_minor: 0, delivery_minor: 0, cash_minor: 0, online_minor: 0,
    cancelled: 0, cancelled_minor: 0, open: 0, delivery_orders: 0, pickup_orders: 0,
  }

  for (const o of orders) {
    const day = dayMap.get(localDate(o.placed_at, tz))
    if (!day) continue
    const total = Number(o.total_minor)
    if (o.status === 'cancelled') {
      day.cancelled++
      day.cancelled_minor += total
      t.cancelled++
      t.cancelled_minor += total
      continue
    }
    const food = Number(o.subtotal_minor)
    const fee = Number(o.delivery_fee_minor)
    // Paid before handover (card or bank transfer) vs cash taken at the door.
    const online = o.payment_method === 'online' || o.payment_method === 'transfer'
    day.orders++
    day.sales_minor += total
    day.food_minor += food
    day.delivery_minor += fee
    if (online) day.online_minor += total
    else day.cash_minor += total
    t.orders++
    t.sales_minor += total
    t.food_minor += food
    t.delivery_minor += fee
    if (online) t.online_minor += total
    else t.cash_minor += total
    if (o.status !== 'completed') t.open++
    if (o.fulfilment === 'pickup') t.pickup_orders++
    else t.delivery_orders++
    customers.add(o.contact_id)

    const h = hours[localHour(o.placed_at, tz)]
    h.orders++
    h.sales_minor += total

    for (const l of o.order_items ?? []) {
      const it = items.get(l.name) ?? { name: l.name, quantity: 0, sales_minor: 0 }
      it.quantity += l.quantity
      it.sales_minor += Number(l.unit_price_minor) * l.quantity
      items.set(l.name, it)
    }

    const p = minutesBetween(o.accepted_at, o.ready_at)
    if (p !== null && p >= 0) prep.push(p)
    const d = minutesBetween(o.dispatched_at, o.completed_at)
    if (o.status === 'completed' && o.fulfilment === 'delivery' && d !== null && d >= 0) delivery.push(d)

    if (o.rider_id && o.status === 'completed') {
      const r = riders.get(o.rider_id) ?? { deliveries: 0, minutes: [], cash_minor: 0 }
      r.deliveries++
      if (d !== null && d >= 0) r.minutes.push(d)
      if (!online) r.cash_minor += total
      riders.set(o.rider_id, r)
    }
  }

  return {
    totals: {
      ...t,
      avg_order_minor: t.orders ? Math.round(t.sales_minor / t.orders) : 0,
      customers: customers.size,
      avg_prep_minutes: avg(prep),
      avg_delivery_minutes: avg(delivery),
    },
    days: [...dayMap.values()],
    hours,
    top_items: [...items.values()].sort((a, b) => b.quantity - a.quantity || b.sales_minor - a.sales_minor).slice(0, 10),
    riders: [...riders.entries()]
      .map(([rider_id, r]) => ({ rider_id, deliveries: r.deliveries, avg_delivery_minutes: avg(r.minutes), cash_minor: r.cash_minor }))
      .sort((a, b) => b.deliveries - a.deliveries),
  }
}

/** Cash riders collected and have not handed in yet, per rider. */
export function cashHeld(
  orders: readonly Pick<ReportOrder, 'id' | 'rider_id' | 'status' | 'payment_method' | 'cash_settled_at' | 'total_minor'>[],
): { rider_id: string; orders: number; cash_minor: number }[] {
  const m = new Map<string, { orders: number; cash_minor: number }>()
  for (const o of orders) {
    if (!o.rider_id || o.status !== 'completed' || o.payment_method !== 'cash' || o.cash_settled_at) continue
    const r = m.get(o.rider_id) ?? { orders: 0, cash_minor: 0 }
    r.orders++
    r.cash_minor += Number(o.total_minor)
    m.set(o.rider_id, r)
  }
  return [...m.entries()].map(([rider_id, r]) => ({ rider_id, ...r })).sort((a, b) => b.cash_minor - a.cash_minor)
}

/** A CSV field, quoted when needed, with formula characters neutralised for spreadsheets. */
export function csvField(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(rows: readonly (readonly unknown[])[]): string {
  return rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n'
}

/** Minor units as a plain decimal for spreadsheets: 12345 → "123.45". */
export function minorToDecimal(minor: number, digits = 2): string {
  const neg = minor < 0
  const abs = Math.abs(Math.round(minor))
  if (digits === 0) return `${neg ? '-' : ''}${abs}`
  const unit = 10 ** digits
  return `${neg ? '-' : ''}${Math.floor(abs / unit)}.${String(abs % unit).padStart(digits, '0')}`
}
