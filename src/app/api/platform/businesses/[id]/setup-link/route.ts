import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { platformErrorResponse, requirePlatformAdmin } from '@/lib/platform/admin'
import { setupLink } from '@/lib/platform/businesses'
import { isUuid } from '@/lib/ordering/validate'

/**
 * POST /api/platform/businesses/:id/setup-link: a fresh one-time link
 * for the owner to set (or reset) their password. Shown once.
 */
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await requirePlatformAdmin()
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const [{ data: account }, { data: plan }] = await Promise.all([
      db.from('accounts').select('owner_user_id').eq('id', id).maybeSingle(),
      db.from('account_plans').select('account_id').eq('account_id', id).maybeSingle(),
    ])
    if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    // Signing in as an owner is only for businesses the platform manages,
    // never for people who signed up by themselves.
    if (!plan) return NextResponse.json({ error: 'Put this business on a plan first.' }, { status: 409 })
    const { data: owner } = await db.from('profiles').select('email').eq('user_id', account.owner_user_id).maybeSingle()
    if (!owner?.email) return NextResponse.json({ error: 'The owner has no email on file.' }, { status: 409 })
    return NextResponse.json({ data: { setup_link: await setupLink(db, owner.email as string) } })
  } catch (err) {
    return platformErrorResponse(err, 'setup-link')
  }
}
