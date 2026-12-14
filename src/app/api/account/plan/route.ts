import { NextResponse } from 'next/server'
import { presetFor } from '@/lib/platform/presets'
import { vocabForBusinessType } from '@/lib/ordering/vocab'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { isPlatformAdmin } from '@/lib/platform/admin'

/**
 * GET /api/account/plan: how this account's menus should look, and
 * whether the caller runs the platform (to show the Platform link).
 * Accounts without a plan are the full CRM, and their order screens
 * keep the restaurant words (the same rule the WhatsApp bot uses).
 * needs_setup sends a new owner to /welcome.
 */
export async function GET() {
  try {
    const { supabase, accountId, userId, role } = await getCurrentAccount()
    const [{ data: plan }, admin] = await Promise.all([
      supabase.from('account_plans').select('business_type').eq('account_id', accountId).maybeSingle(),
      isPlatformAdmin(userId),
    ])
    return NextResponse.json({
      data: {
        business_type: presetFor(plan?.business_type).type,
        ordering_vocab: vocabForBusinessType(plan?.business_type ?? null).key,
        is_platform_admin: admin,
        // A new owner who has not chosen their kind of business yet.
        needs_setup: !plan && role === 'owner',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
