import crypto from 'node:crypto'
import { metaApiBase } from './meta-version'
import { MetaApiError } from './meta-api'
import { isNumericMetaId } from './waba-pairing'

/**
 * Meta WhatsApp Embedded Signup (v5): the "Connect WhatsApp" popup.
 *
 * The browser runs FB.login with our Login for Business configuration;
 * Meta returns a short-lived code (5 minutes) and, through a window
 * message, the ids the business picked. The server swaps the code for
 * a business token scoped to that one customer, subscribes our app to
 * the customer's webhooks and registers the number (except for
 * coexistence numbers, which stay on the WhatsApp Business app and are
 * already registered).
 *
 * Server configuration (Plesk Node.js environment, then restart):
 *   META_APP_ID            the Meta app (already used for webhooks)
 *   META_APP_SECRET        already set
 *   META_ES_CONFIG_ID      Facebook Login for Business configuration id
 *   META_ES_SDK_VERSION    optional, Graph version for the JS SDK (v27.0)
 */

export const ES_FINISH_EVENTS = ['FINISH', 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'] as const
export type EsFinishEvent = (typeof ES_FINISH_EVENTS)[number]

export interface EsClientConfig {
  app_id: string
  config_id: string
  sdk_version: string
}

export function embeddedSignupConfig(): EsClientConfig | null {
  const appId = process.env.META_APP_ID?.trim()
  const configId = process.env.META_ES_CONFIG_ID?.trim()
  if (!appId || !configId || !/^\d+$/.test(appId) || !/^\d+$/.test(configId)) return null
  const v = process.env.META_ES_SDK_VERSION?.trim()
  return { app_id: appId, config_id: configId, sdk_version: v && /^v\d+\.\d+$/.test(v) ? v : 'v27.0' }
}

export interface EsSessionInfo {
  event: EsFinishEvent
  phone_number_id: string
  waba_id: string
  business_id: string | null
  is_on_biz_app: boolean
}

/**
 * Read Meta's WA_EMBEDDED_SIGNUP window message. v5 sends
 * messaging_account_ids (the WABA ids) where v4 sent waba_id; accept
 * both. Returns null for anything that is not a finished signup.
 */
export function parseEsMessage(raw: unknown): EsSessionInfo | null {
  if (!raw || typeof raw !== 'object') return null
  const msg = raw as { type?: unknown; event?: unknown; data?: Record<string, unknown> }
  if (msg.type !== 'WA_EMBEDDED_SIGNUP') return null
  if (!ES_FINISH_EVENTS.includes(msg.event as EsFinishEvent)) return null
  const d = msg.data ?? {}
  const ids = Array.isArray(d.messaging_account_ids) ? d.messaging_account_ids : []
  const waba = (ids[0] ?? d.waba_id) as unknown
  const phone = d.phone_number_id as unknown
  const business = d.business_id as unknown
  if (!isNumericMetaId(phone) || !isNumericMetaId(waba)) return null
  return {
    event: msg.event as EsFinishEvent,
    phone_number_id: phone,
    waba_id: waba,
    business_id: isNumericMetaId(business) ? business : null,
    is_on_biz_app: d.is_on_biz_app === true || msg.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
  }
}

/** What the browser posts back once both the code and the session info are in. */
export function parseFinishBody(body: unknown): (EsSessionInfo & { code: string }) | string {
  const b = (body ?? {}) as Record<string, unknown>
  const code = typeof b.code === 'string' ? b.code.trim() : ''
  if (!code || code.length > 2048 || /\s/.test(code)) return 'The Meta sign-in did not finish. Try Connect WhatsApp again.'
  const info = parseEsMessage({ type: 'WA_EMBEDDED_SIGNUP', event: b.event, data: b })
  if (!info) return 'Meta did not send back the number you picked. Try Connect WhatsApp again.'
  return { ...info, code }
}

async function metaJson<T>(response: Response): Promise<T> {
  const json = (await response.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number; error_subcode?: number; fbtrace_id?: string } }
  if (!response.ok || json.error) {
    const e = json.error ?? {}
    throw new MetaApiError(e.message ?? `Meta API error: ${response.status}`, {
      httpStatus: response.status,
      code: typeof e.code === 'number' ? e.code : null,
      subcode: typeof e.error_subcode === 'number' ? e.error_subcode : null,
      fbtraceId: e.fbtrace_id ?? null,
    })
  }
  return json
}

/** Swap the popup's code for the customer's business integration system user token. */
export async function exchangeCodeForToken(code: string): Promise<{ token: string; expiresAt: string | null }> {
  const appId = process.env.META_APP_ID?.trim()
  const secret = process.env.META_APP_SECRET?.trim()
  if (!appId || !secret) throw new Error('META_APP_ID or META_APP_SECRET is not set')
  const qs = new URLSearchParams({ client_id: appId, client_secret: secret, code })
  const res = await fetch(`${metaApiBase()}/oauth/access_token?${qs}`, { cache: 'no-store' })
  const json = await metaJson<{ access_token?: string; expires_in?: number }>(res)
  if (!json.access_token) throw new Error('Meta returned no access token')
  const now = Date.now()
  let expiresAt = expiryFromSeconds(json.expires_in, now, 'relative')
  if (expiresAt === undefined) {
    expiresAt = await tokenExpiry(json.access_token, `${appId}|${secret}`).catch((err) => {
      console.error('[embedded-signup] could not read token expiry:', err instanceof Error ? err.message : err)
      return null
    })
  }
  return { token: json.access_token, expiresAt }
}

/**
 * Turn Meta's expiry number into an ISO date. `relative` is seconds
 * from now (expires_in), `absolute` a unix time (debug_token
 * expires_at). 0 means the token never expires (null); a missing or
 * bad value is undefined, meaning "ask Meta another way".
 */
export function expiryFromSeconds(value: unknown, nowMs: number, kind: 'relative' | 'absolute'): string | null | undefined {
  const n = Number(value)
  if (value === undefined || value === null || !Number.isFinite(n) || n < 0) return undefined
  if (n === 0) return null
  return new Date(kind === 'relative' ? nowMs + n * 1000 : n * 1000).toISOString()
}

/** When Meta will expire a token, from /debug_token. Null if it never does. */
async function tokenExpiry(token: string, appToken: string): Promise<string | null> {
  const qs = new URLSearchParams({ input_token: token, access_token: appToken })
  const res = await fetch(`${metaApiBase()}/debug_token?${qs}`, { cache: 'no-store' })
  const json = await metaJson<{ data?: { expires_at?: number; data_access_expires_at?: number } }>(res)
  return expiryFromSeconds(json.data?.expires_at, Date.now(), 'absolute') ?? null
}

/** Whether the number is also live in the WhatsApp Business app. */
export async function getCoexistence(phoneNumberId: string, token: string): Promise<{ is_on_biz_app: boolean; platform_type: string | null }> {
  const res = await fetch(`${metaApiBase()}/${phoneNumberId}?fields=is_on_biz_app,platform_type`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  })
  const json = await metaJson<{ is_on_biz_app?: boolean; platform_type?: string }>(res)
  return { is_on_biz_app: json.is_on_biz_app === true, platform_type: json.platform_type ?? null }
}

export type SmbSyncType = 'smb_app_state_sync' | 'history'

/**
 * Ask Meta to send a coexistence number's contacts (smb_app_state_sync)
 * or chat history (history) as webhooks. Allowed once each, within 24
 * hours of onboarding.
 */
export async function requestSmbSync(phoneNumberId: string, token: string, syncType: SmbSyncType): Promise<void> {
  const res = await fetch(`${metaApiBase()}/${phoneNumberId}/smb_app_data`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', sync_type: syncType }),
  })
  await metaJson<unknown>(res)
}

/** A random 6-digit two-step verification PIN (no leading-zero bias). */
export function randomPin(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
}
