import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { platformErrorResponse, requirePlatformAdmin } from '@/lib/platform/admin'
import { BusinessExists, createBusiness, parseNewBusiness } from '@/lib/platform/businesses'
import { loadBusinesses } from '@/lib/platform/overview'

/** GET /api/platform/businesses: every business on the platform. Platform admins only. */
export async function GET() {
  try {
    await requirePlatformAdmin()
    return NextResponse.json({ data: await loadBusinesses(supabaseAdmin()) })
  } catch (err) {
    return platformErrorResponse(err, 'businesses GET')
  }
}

/**
 * POST /api/platform/businesses: create a business and its owner's
 * login. Returns a one-time setup link for the owner (shown once).
 */
export async function POST(request: Request) {
  try {
    const { userId } = await requirePlatformAdmin()
    const input = parseNewBusiness(await request.json().catch(() => null))
    if (typeof input === 'string') return NextResponse.json({ error: input }, { status: 400 })
    try {
      const { accountId, link } = await createBusiness(supabaseAdmin(), input, userId)
      return NextResponse.json({ data: { id: accountId, setup_link: link } }, { status: 201 })
    } catch (err) {
      if (err instanceof BusinessExists) {
        return NextResponse.json({ error: 'That email already has a login here. Use a different email for the owner.' }, { status: 409 })
      }
      throw err
    }
  } catch (err) {
    return platformErrorResponse(err, 'businesses POST')
  }
}
