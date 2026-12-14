import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { isPlatformAdmin } from '@/lib/platform/admin'

/**
 * GET /api/account/plan: how this account's menus should look, and
 * whether the caller runs the platform (to show the Platform link).
 * Accounts without a plan are the full CRM.
 */
export async function GET() {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()
    const [{ data: plan }, admin] = await Promise.all([
      supabase.from('account_plans').select('business_type').eq('account_id', accountId).maybeSingle(),
      isPlatformAdmin(userId),
    ])
    return NextResponse.json({
      data: { business_type: plan?.business_type === 'restaurant' ? 'restaurant' : 'crm', is_platform_admin: admin },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
