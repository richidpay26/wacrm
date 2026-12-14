import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { platformErrorResponse, requirePlatformAdmin } from '@/lib/platform/admin'
import { INVOICE_COLUMNS } from '@/lib/platform/billing'
import { monthStart } from '@/lib/platform/commission'
import { issueMonth, monthCommission } from '@/lib/platform/invoices'

/**
 * GET /api/platform/invoices?month=YYYY-MM: for every business with a
 * plan, what the month's commission comes to and which invoices exist.
 */
export async function GET(request: Request) {
  try {
    await requirePlatformAdmin()
    const month = new URL(request.url).searchParams.get('month') ?? ''
    const period = monthStart(month)
    if (!period) return NextResponse.json({ error: 'Choose a month.' }, { status: 400 })
    const db = supabaseAdmin()
    const { data: plans, error } = await db.from('account_plans').select('account_id, commission_bps')
    if (error) throw error
    const ids = (plans ?? []).map((p) => p.account_id as string)
    const [{ data: accounts }, { data: invoices }] = await Promise.all([
      db.from('accounts').select('id, name').in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']),
      db.from('commission_invoices').select(INVOICE_COLUMNS).eq('period', period),
    ])
    const rows = []
    for (const p of plans ?? []) {
      const id = p.account_id as string
      const bps = Number(p.commission_bps)
      const mc = await monthCommission(db, id, month, bps)
      rows.push({
        account_id: id,
        name: (accounts ?? []).find((a) => a.id === id)?.name ?? '',
        commission_bps: bps,
        ended: mc.ended,
        truncated: mc.truncated,
        lines: mc.lines,
        invoices: (invoices ?? []).filter((i) => i.account_id === id),
      })
    }
    rows.sort((a, b) => a.name.localeCompare(b.name))
    return NextResponse.json({ data: { month, rows } })
  } catch (err) {
    return platformErrorResponse(err, 'invoices GET')
  }
}

/** POST /api/platform/invoices { month }: issue that month's invoices. */
export async function POST(request: Request) {
  try {
    const { userId } = await requirePlatformAdmin()
    const body = ((await request.json().catch(() => null)) ?? {}) as { month?: unknown }
    const month = typeof body.month === 'string' ? body.month : ''
    if (!monthStart(month)) return NextResponse.json({ error: 'Choose a month.' }, { status: 400 })
    const results = await issueMonth(supabaseAdmin(), month, userId)
    return NextResponse.json({ data: { month, results } })
  } catch (err) {
    return platformErrorResponse(err, 'invoices POST')
  }
}
