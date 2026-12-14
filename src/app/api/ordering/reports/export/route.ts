import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { localDate, localParts } from '@/lib/ordering/hours'
import { minorToDecimal, resolvePeriod, toCsv } from '@/lib/ordering/reports'
import { loadBusinessClock, loadPeriodOrders } from '@/lib/ordering/report-data'

type ExportRow = {
  order_number: number | null
  status: string
  fulfilment: string | null
  payment_method: string | null
  subtotal_minor: number
  delivery_fee_minor: number
  total_minor: number
  placed_at: string
  completed_at: string | null
  address: string | null
  contact_phone: string | null
  contacts: { name: string | null; phone: string | null } | null
  riders: { name: string } | null
  order_items: { name: string; quantity: number }[]
}

/** GET /api/ordering/reports/export?period=month&month=YYYY-MM — any member. One row per order, for the accountant. */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const clock = await loadBusinessClock(supabase, accountId)
    const period = resolvePeriod(url.searchParams.get('period') ?? 'month', clock.timezone, new Date(), url.searchParams.get('month'))
    if (!period) return NextResponse.json({ error: 'Unknown period.' }, { status: 400 })

    const { orders } = await loadPeriodOrders(
      supabase,
      accountId,
      period,
      clock.timezone,
      'order_number, status, fulfilment, payment_method, subtotal_minor, delivery_fee_minor, total_minor, placed_at, completed_at, address, contact_phone, contacts(name, phone), riders(name), order_items(name, quantity)',
    )
    const rows: unknown[][] = [[
      'Date', 'Time', 'Order', 'Status', 'Customer', 'Phone', 'Delivery or pickup', 'Payment', 'Items',
      `Food (${clock.currency})`, `Delivery fee (${clock.currency})`, `Total (${clock.currency})`, 'Rider', 'Address',
    ]]
    for (const o of orders as unknown as ExportRow[]) {
      const p = localParts(new Date(o.placed_at), clock.timezone)
      rows.push([
        localDate(o.placed_at, clock.timezone),
        `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`,
        o.order_number ?? '',
        o.status,
        o.contacts?.name ?? '',
        o.contact_phone ?? o.contacts?.phone ?? '',
        o.fulfilment ?? '',
        o.payment_method ?? '',
        (o.order_items ?? []).map((i) => `${i.quantity} x ${i.name}`).join('; '),
        minorToDecimal(Number(o.subtotal_minor)),
        minorToDecimal(Number(o.delivery_fee_minor)),
        minorToDecimal(Number(o.total_minor)),
        o.riders?.name ?? '',
        o.address ?? '',
      ])
    }
    const name = `orders-${period.from}-to-${period.to}.csv`
    return new NextResponse('﻿' + toCsv(rows), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
