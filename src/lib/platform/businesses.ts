import type { SupabaseClient } from '@supabase/supabase-js'
import { isValidTimeZone } from '@/lib/ordering/hours'
import { percentToBps } from './commission'
import { siteUrl } from './billing'
import { isBusinessType, presetFor, type BusinessType } from './presets'
import { getFlowTemplate } from '@/lib/flows/templates'
import { cloneFlowTemplate } from '@/lib/flows/clone-template'

export type { BusinessType }

export interface NewBusinessInput {
  business_name: string
  owner_name: string
  owner_email: string
  business_type: BusinessType
  commission_bps: number
  currency: string
  timezone: string
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/

/** Validate the create-business form; returns the input or a message for the form. */
export function parseNewBusiness(body: unknown): NewBusinessInput | string {
  const b = (body ?? {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const business_name = str(b.business_name)
  const owner_name = str(b.owner_name)
  const owner_email = str(b.owner_email).toLowerCase()
  const business_type = isBusinessType(b.business_type) ? b.business_type : null
  const commission_bps = percentToBps(b.commission_percent ?? '0')
  const currency = str(b.currency).toUpperCase() || 'USD'
  const timezone = str(b.timezone) || 'UTC'
  if (!business_name || business_name.length > 60) return 'Enter the business name (up to 60 characters).'
  if (!owner_name || owner_name.length > 80) return "Enter the owner's name (up to 80 characters)."
  if (!EMAIL.test(owner_email)) return "Enter the owner's email address."
  if (!business_type) return 'Choose the kind of business.'
  if (commission_bps === null) return 'Commission must be a percent between 0 and 50, with up to 2 decimals.'
  if (!/^[A-Z]{3}$/.test(currency)) return 'Currency must be a 3-letter code such as GHS or USD.'
  if (!isValidTimeZone(timezone)) return 'Choose a valid timezone.'
  return { business_name, owner_name, owner_email, business_type, commission_bps, currency, timezone }
}

/**
 * A one-time link that signs the owner in and takes them to "set your
 * password". Built on our own domain from the hashed token, so it
 * works without Supabase sending any email; the callback route
 * verifies it. Links expire after the project's OTP lifetime (1 hour
 * by default): make a fresh one if it lapses.
 */
export async function setupLink(db: SupabaseClient, email: string): Promise<string> {
  const base = siteUrl()
  if (!base) throw new Error('NEXT_PUBLIC_SITE_URL is not set')
  const { data, error } = await db.auth.admin.generateLink({ type: 'recovery', email })
  if (error) throw error
  const hashed = data.properties?.hashed_token
  if (!hashed) throw new Error('no hashed token in generateLink response')
  const qs = new URLSearchParams({ token_hash: hashed, type: 'recovery', next: '/reset-password' })
  return `${base}/auth/callback?${qs}`
}

export class BusinessExists extends Error {}

/**
 * Create the owner's login (their account is created with it by the
 * handle_new_user trigger), name the account, attach the plan, and
 * prefill ordering or booking settings for the preset,
 * and add the preset's starter flows as drafts. Rolls back on failure.
 */
export async function createBusiness(
  db: SupabaseClient,
  input: NewBusinessInput,
  createdBy: string,
): Promise<{ accountId: string; link: string }> {
  const { data: created, error: userErr } = await db.auth.admin.createUser({
    email: input.owner_email,
    email_confirm: true,
    user_metadata: { full_name: input.owner_name },
  })
  if (userErr || !created.user) {
    const msg = userErr?.message ?? ''
    if (/already|registered|exists/i.test(msg)) throw new BusinessExists()
    throw userErr ?? new Error('createUser returned no user')
  }
  const userId = created.user.id
  let accountId: string | null = null
  try {
    const { data: profile, error: pErr } = await db.from('profiles').select('account_id').eq('user_id', userId).maybeSingle()
    if (pErr) throw pErr
    accountId = (profile?.account_id as string | null) ?? null
    if (!accountId) throw new Error('the new user has no account (handle_new_user did not run)')

    await setUpAccount(db, { accountId, userId, createdBy, input })
    return { accountId, link: await setupLink(db, input.owner_email) }
  } catch (err) {
    // accounts.owner_user_id is ON DELETE RESTRICT: remove the account
    // (profiles cascade) before the login.
    if (accountId) await db.from('accounts').delete().eq('id', accountId)
    await db.auth.admin.deleteUser(userId)
    throw err
  }
}

export interface AccountSetup {
  business_name: string
  business_type: BusinessType
  commission_bps: number
  currency: string
  timezone: string
}

/**
 * Name the account, attach its plan and prefill the preset's ordering or
 * booking settings and starter flows. Used by the platform console and by
 * self-serve sign-up. The plan row goes in first, so a second run fails
 * on it instead of doubling the setup.
 */
export async function setUpAccount(
  db: SupabaseClient,
  a: {
    accountId: string
    userId: string
    createdBy: string | null
    input: AccountSetup
    /** Self sign-up only: start the free trial (see selfSignupBilling). */
    billing?: { billing_mode: 'subscription'; trial_ends_at: string } | null
  },
): Promise<void> {
  const { input, accountId, userId } = a
  const { error: planErr } = await db.from('account_plans').insert({
    account_id: accountId,
    business_type: input.business_type,
    commission_bps: input.commission_bps,
    created_by: a.createdBy,
    ...(a.billing ?? {}),
  })
  if (planErr) throw planErr
  const { error: aErr } = await db
    .from('accounts')
    .update({ name: input.business_name, default_currency: input.currency })
    .eq('id', accountId)
  if (aErr) throw aErr
  const preset = presetFor(input.business_type)
  if (preset.ordering) {
    const { error: oErr } = await db.from('ordering_settings').upsert(
      {
        account_id: accountId,
        business_name: input.business_name,
        currency: input.currency,
        timezone: input.timezone,
        trigger_keywords: preset.triggerKeywords,
        is_enabled: false,
      },
      { onConflict: 'account_id', ignoreDuplicates: true },
    )
    if (oErr) throw oErr
  }
  if (preset.bookings) {
    const { error: bErr } = await db.from('booking_settings').upsert(
      {
        account_id: accountId,
        business_name: input.business_name,
        currency: input.currency,
        timezone: input.timezone,
        is_enabled: false,
      },
      { onConflict: 'account_id', ignoreDuplicates: true },
    )
    if (bErr) throw bErr
  }
  for (const slug of preset.starterFlows) {
    const template = getFlowTemplate(slug)
    if (!template) continue
    const res = await cloneFlowTemplate(db, { userId, accountId, template })
    if ('error' in res) throw new Error(`starter flow ${slug}: ${res.error}`)
  }
}

/** The sign-up form: like the platform form without the owner or commission. */
export function parseSelfSetup(body: unknown): Omit<AccountSetup, 'commission_bps'> | string {
  const b = (body ?? {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const business_name = str(b.business_name)
  const business_type = isBusinessType(b.business_type) ? b.business_type : null
  const currency = str(b.currency).toUpperCase() || 'USD'
  const timezone = str(b.timezone) || 'UTC'
  if (!business_name || business_name.length > 60) return 'Enter your business name (up to 60 characters).'
  if (!business_type) return 'Choose the kind of business.'
  if (!/^[A-Z]{3}$/.test(currency)) return 'Currency must be a 3-letter code such as USD or GHS.'
  if (!isValidTimeZone(timezone)) return 'Choose a valid timezone.'
  return { business_name, business_type, currency, timezone }
}

/** Commission for businesses that sign themselves up: PLATFORM_SIGNUP_COMMISSION_PERCENT, default 0. */
export function signupCommissionBps(): number {
  const raw = process.env.PLATFORM_SIGNUP_COMMISSION_PERCENT?.trim()
  if (!raw) return 0
  return percentToBps(raw) ?? 0
}
