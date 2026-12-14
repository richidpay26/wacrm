import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { parseRider } from '@/lib/ordering/validate'

const MAX_RIDERS = 100
const RIDER_COLUMNS = 'id, name, phone, is_active, on_duty, created_at'

/** GET /api/ordering/riders — any member. Active riders first, on duty first. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase
      .from('riders')
      .select(RIDER_COLUMNS)
      .eq('account_id', accountId)
      .order('is_active', { ascending: false })
      .order('on_duty', { ascending: false })
      .order('name')
    if (error) {
      console.error('[ordering/riders GET]', error)
      return NextResponse.json({ error: 'Could not load riders.' }, { status: 500 })
    }
    return NextResponse.json({ data: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST /api/ordering/riders — admin+. Body: { name, phone } */
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseRider(body)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const db = supabaseAdmin()
    const { count } = await db.from('riders').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    if ((count ?? 0) >= MAX_RIDERS) return NextResponse.json({ error: `You can have up to ${MAX_RIDERS} riders.` }, { status: 400 })
    const { data, error } = await db
      .from('riders')
      .insert({ account_id: accountId, ...parsed.value })
      .select(RIDER_COLUMNS)
      .single()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'A rider with this number already exists.' }, { status: 409 })
      console.error('[ordering/riders POST]', error)
      return NextResponse.json({ error: 'Could not add the rider.' }, { status: 500 })
    }
    return NextResponse.json({ data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
