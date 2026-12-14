/**
 * Platform commission maths. Pure: the API loads the orders.
 *
 * Commission = rate x the food total (subtotal, delivery fees excluded)
 * of the month's completed orders, worked out per currency so a
 * business that sold in two currencies gets two invoices. Rates are
 * basis points: 500 = 5%.
 */

export const MAX_COMMISSION_BPS = 5000

export interface CommissionOrder {
  status: string
  subtotal_minor: number
  currency: string
}

export interface CommissionLine {
  currency: string
  orders: number
  base_minor: number
  amount_minor: number
}

/** "5", "5.5", "12.25" (percent) to basis points; null when not a valid rate. */
export function percentToBps(value: unknown): number | null {
  const s = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(s)) return null
  const bps = Math.round(Number(s) * 100)
  return bps >= 0 && bps <= MAX_COMMISSION_BPS ? bps : null
}

/** 550 to "5.5" (for inputs and labels). */
export function bpsToPercent(bps: number): string {
  return String(Number((bps / 100).toFixed(2)))
}

/** Round half up on whole minor units, so 2.5 pesewas becomes 3. */
export function commissionOn(baseMinor: number, bps: number): number {
  return Math.floor((baseMinor * bps + 5000) / 10000)
}

/** Completed orders only, grouped by currency, largest base first. */
export function commissionLines(orders: readonly CommissionOrder[], bps: number): CommissionLine[] {
  const by = new Map<string, { orders: number; base: number }>()
  for (const o of orders) {
    if (o.status !== 'completed') continue
    const cur = by.get(o.currency) ?? { orders: 0, base: 0 }
    cur.orders++
    cur.base += Number(o.subtotal_minor)
    by.set(o.currency, cur)
  }
  return [...by.entries()]
    .map(([currency, v]) => ({ currency, orders: v.orders, base_minor: v.base, amount_minor: commissionOn(v.base, bps) }))
    .sort((a, b) => b.base_minor - a.base_minor)
}

/** "2026-11" to "2026-11-01"; null when malformed. */
export function monthStart(month: unknown): string | null {
  return typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? `${month}-01` : null
}

/** A month can be invoiced once it has ended in the business's own calendar. */
export function monthHasEnded(month: string, todayLocal: string): boolean {
  return todayLocal.slice(0, 7) > month
}

/** Invoice due date: issue day plus the payment term. */
export function dueDate(issuedLocal: string, days = 7): string {
  const [y, m, d] = issuedLocal.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}
