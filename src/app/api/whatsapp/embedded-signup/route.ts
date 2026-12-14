import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt } from '@/lib/whatsapp/encryption'
import {
  embeddedSignupConfig,
  exchangeCodeForToken,
  getCoexistence,
  parseFinishBody,
  randomPin,
  requestSmbSync,
} from '@/lib/whatsapp/embedded-signup'
import { listWabaPhoneNumbers, registerPhoneNumber, subscribeWabaToApp, verifyPhoneNumber } from '@/lib/whatsapp/meta-api'
import { explainMetaError, metaErrorPayload, type MetaConnectStep, type MetaErrorContext } from '@/lib/whatsapp/meta-error-explain'
import { describeWabaPhoneMismatch, phoneNumberBelongsToWaba } from '@/lib/whatsapp/waba-pairing'

export const maxDuration = 60

function metaFailure(err: unknown, step: MetaConnectStep, ctx: MetaErrorContext) {
  const explained = explainMetaError(err, step, ctx)
  console.error(`[embedded-signup] Meta ${step} failed:`, explained.metaMessage, {
    code: explained.code,
    subcode: explained.subcode,
    fbtrace_id: explained.fbtraceId,
  })
  return NextResponse.json({ error: explained.summary, meta: metaErrorPayload(explained) }, { status: explained.httpStatus })
}

/** GET /api/whatsapp/embedded-signup: what the Connect WhatsApp button needs, or enabled: false. Admin+. */
export async function GET() {
  try {
    await requireRole('admin')
    const config = embeddedSignupConfig()
    return NextResponse.json({ data: config ? { enabled: true, ...config } : { enabled: false } })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/whatsapp/embedded-signup — finish a Connect WhatsApp popup.
 * Body: { code, event, phone_number_id, messaging_account_ids | waba_id, business_id, is_on_biz_app }
 *
 * The ids come from the browser, so nothing is trusted until the
 * customer's own token (from the code, which only Meta can mint) proves
 * it can read that number and that the number sits under that WABA.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)
    if (!embeddedSignupConfig()) {
      return NextResponse.json({ error: 'Connect WhatsApp is not set up on this server yet.' }, { status: 503 })
    }

    const input = parseFinishBody(await request.json().catch(() => null))
    if (typeof input === 'string') return NextResponse.json({ error: input }, { status: 400 })
    const ctx: MetaErrorContext = { phoneNumberId: input.phone_number_id, wabaId: input.waba_id }
    const db = supabaseAdmin()

    const { data: claimed } = await db
      .from('whatsapp_config')
      .select('account_id')
      .eq('phone_number_id', input.phone_number_id)
      .neq('account_id', accountId)
      .maybeSingle()
    if (claimed) {
      return NextResponse.json({ error: 'This number is already connected to another business here.' }, { status: 409 })
    }

    // 1. The code is good for 5 minutes and only once.
    let token: string
    let tokenExpiresAt: string | null
    try {
      ;({ token, expiresAt: tokenExpiresAt } = await exchangeCodeForToken(input.code))
    } catch (err) {
      console.error('[embedded-signup] code exchange failed:', err instanceof Error ? err.message : err)
      return NextResponse.json(
        { error: 'Meta did not accept the sign-in. It may have taken more than 5 minutes. Try Connect WhatsApp again.' },
        { status: 400 },
      )
    }

    // 2. Prove the token reaches this number, under this WABA.
    let phoneInfo
    try {
      phoneInfo = await verifyPhoneNumber({ phoneNumberId: input.phone_number_id, accessToken: token })
    } catch (err) {
      return metaFailure(err, 'verify_number', ctx)
    }
    try {
      const numbers = await listWabaPhoneNumbers({ wabaId: input.waba_id, accessToken: token })
      if (!phoneNumberBelongsToWaba(numbers, input.phone_number_id)) {
        return NextResponse.json(
          { error: describeWabaPhoneMismatch(numbers, input.phone_number_id, input.waba_id) },
          { status: 400 },
        )
      }
    } catch (err) {
      return metaFailure(err, 'waba_phone_numbers', ctx)
    }

    // 3. Coexistence: Meta's event says so; double-check with the number itself.
    let coexistence = input.is_on_biz_app
    try {
      coexistence = coexistence || (await getCoexistence(input.phone_number_id, token)).is_on_biz_app
    } catch (err) {
      console.warn('[embedded-signup] is_on_biz_app check failed:', err instanceof Error ? err.message : err)
    }

    // 4. Deliver this WABA's webhooks to our app (idempotent).
    try {
      await subscribeWabaToApp({ wabaId: input.waba_id, accessToken: token })
    } catch (err) {
      return metaFailure(err, 'subscribe_waba', ctx)
    }

    // 5. Register for Cloud API, except coexistence numbers (already registered).
    const { data: existing } = await db
      .from('whatsapp_config')
      .select('id, phone_number_id, registered_at, es_onboarded_at, contacts_sync_requested_at, history_sync_requested_at')
      .eq('account_id', accountId)
      .maybeSingle()
    const now = new Date().toISOString()
    let pin: string | null = null
    let registeredAt: string | null = coexistence ? now : null
    let registrationError: string | null = null
    if (!coexistence) {
      pin = randomPin()
      try {
        await registerPhoneNumber({ phoneNumberId: input.phone_number_id, accessToken: token, pin })
        registeredAt = now
      } catch (err) {
        const explained = explainMetaError(err, 'register', ctx)
        registrationError = explained.summary
        console.error('[embedded-signup] /register failed:', explained.metaMessage)
      }
    }

    const sameNumber = existing?.phone_number_id === input.phone_number_id
    const row = {
      phone_number_id: input.phone_number_id,
      waba_id: input.waba_id,
      access_token: encrypt(token),
      // Embedded Signup tokens expire (60 days); see migration 077.
      token_expires_at: tokenExpiresAt,
      status: registrationError ? 'disconnected' : 'connected',
      connected_at: registrationError ? null : now,
      registered_at: registeredAt,
      subscribed_apps_at: now,
      last_registration_error: registrationError,
      connected_via: 'embedded_signup',
      meta_business_id: input.business_id,
      two_step_pin: pin ? encrypt(pin) : null,
      is_coexistence: coexistence,
      es_onboarded_at: existing?.es_onboarded_at ?? now,
      // A new number gets its own one-time imports.
      contacts_sync_requested_at: sameNumber ? (existing?.contacts_sync_requested_at ?? null) : null,
      history_sync_requested_at: sameNumber ? (existing?.history_sync_requested_at ?? null) : null,
      updated_at: now,
    }
    const write = existing
      ? db.from('whatsapp_config').update(row).eq('account_id', accountId)
      : db.from('whatsapp_config').insert({ account_id: accountId, user_id: userId, ...row })
    const { error: saveErr } = await write
    if (saveErr) {
      console.error('[embedded-signup] save failed:', saveErr)
      return NextResponse.json({ error: 'Connected with Meta, but saving failed. Try again.' }, { status: 500 })
    }

    // 6. Coexistence: ask once for contacts, then chat history (Meta allows each once, within 24h).
    const imports: Record<string, string> = {}
    if (coexistence) {
      if (!row.contacts_sync_requested_at) {
        try {
          await requestSmbSync(input.phone_number_id, token, 'smb_app_state_sync')
          await db.from('whatsapp_config').update({ contacts_sync_requested_at: new Date().toISOString() }).eq('account_id', accountId)
          imports.contacts = 'requested'
        } catch (err) {
          imports.contacts = 'failed'
          console.error('[embedded-signup] contacts sync request failed:', err instanceof Error ? err.message : err)
        }
      }
      if (!row.history_sync_requested_at) {
        try {
          await requestSmbSync(input.phone_number_id, token, 'history')
          await db
            .from('whatsapp_config')
            .update({ history_sync_requested_at: new Date().toISOString(), history_sync_status: 'pending' })
            .eq('account_id', accountId)
          imports.history = 'requested'
        } catch (err) {
          imports.history = 'failed'
          await db.from('whatsapp_config').update({ history_sync_status: 'failed' }).eq('account_id', accountId)
          console.error('[embedded-signup] history sync request failed:', err instanceof Error ? err.message : err)
        }
      }
    }

    return NextResponse.json({
      success: !registrationError,
      coexistence,
      registration_error: registrationError,
      imports,
      phone_info: phoneInfo,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
