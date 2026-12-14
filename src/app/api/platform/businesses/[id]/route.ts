import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { platformErrorResponse, requirePlatformAdmin } from '@/lib/platform/admin'
import { INVOICE_COLUMNS, canPayOnline } from '@/lib/platform/billing'
import { percentToBps } from '@/lib/platform/commission'
import { loadBusinesses } from '@/lib/platform/overview'
import { isUuid } from '@/lib/ordering/validate'

const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })

/** GET /api/platform/businesses/:id: one business with its invoices. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await requirePlatformAdmin()
    const { id } = await context.params
    if (!isUuid(id)) return notFound()
    const db = supabaseAdmin()
    const [business] = await loadBusinesses(db, id)
    if (!business) return notFound()
    const { data: invoices, error } = await db
      .from('commission_invoices')
      .select(INVOICE_COLUMNS)
      .eq('account_id', id)
      .order('period', { ascending: false })
      .limit(60)
    if (error) throw error
    return NextResponse.json({
      data: { business, invoices: (invoices ?? []).map((i) => ({ ...i, pay_online: canPayOnline(i.currency as string) })) },
    })
  } catch (err) {
    return platformErrorResponse(err, 'business GET')
  }
}

/** PATCH /api/platform/businesses/:id: { name?, business_type?, commission_percent? } */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { userId } = await requirePlatformAdmin()
    const { id } = await context.params
    if (!isUuid(id)) return notFound()
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const db = supabaseAdmin()
    const { data: account } = await db.from('accounts').select('id').eq('id', id).maybeSingle()
    if (!account) return notFound()

    if (body.name !== undefined) {
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!name || name.length > 60) return NextResponse.json({ error: 'Enter the business name (up to 60 characters).' }, { status: 400 })
      const { error } = await db.from('accounts').update({ name }).eq('id', id)
      if (error) throw error
    }

    const plan: Record<string, unknown> = {}
    if (body.business_type !== undefined) {
      if (body.business_type !== 'crm' && body.business_type !== 'restaurant') {
        return NextResponse.json({ error: 'Choose the kind of business.' }, { status: 400 })
      }
      plan.business_type = body.business_type
    }
    if (body.commission_percent !== undefined) {
      const bps = percentToBps(body.commission_percent)
      if (bps === null) return NextResponse.json({ error: 'Commission must be a percent between 0 and 50, with up to 2 decimals.' }, { status: 400 })
      plan.commission_bps = bps
    }
    if (Object.keys(plan).length) {
      const { error } = await db
        .from('account_plans')
        .upsert({ account_id: id, created_by: userId, ...plan }, { onConflict: 'account_id', ignoreDuplicates: false })
      if (error) throw error
    }
    const [business] = await loadBusinesses(db, id)
    return NextResponse.json({ data: business })
  } catch (err) {
    return platformErrorResponse(err, 'business PATCH')
  }
}
