import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'

/**
 * Platform console access. The platform admin list lives in
 * `platform_admins`, readable only by the service role. Anyone else
 * gets a plain 404 so the console's existence is not confirmed.
 */
export class PlatformNotFound extends Error {
  readonly status = 404 as const
  constructor() {
    super('Not found')
    this.name = 'PlatformNotFound'
  }
}

export async function isPlatformAdmin(userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin()
    .from('platform_admins')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) {
    // Table missing (migration not run) or a blip: fail closed.
    console.error('[platform] admin lookup failed:', error.message)
    return false
  }
  return !!data
}

/** The signed-in user's id if they run the platform; throws PlatformNotFound otherwise. */
export async function requirePlatformAdmin(): Promise<{ userId: string; email: string }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !(await isPlatformAdmin(user.id))) throw new PlatformNotFound()
  return { userId: user.id, email: user.email ?? '' }
}

export function platformErrorResponse(err: unknown, scope: string): NextResponse {
  if (err instanceof PlatformNotFound) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  console.error(`[platform ${scope}]`, err)
  return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 })
}
