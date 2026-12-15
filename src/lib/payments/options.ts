/**
 * How a business takes money in the WhatsApp chat, beside its card
 * gateway: bank transfer details, and whether card links go out from the
 * bot or from the team (migration 088, payment_options).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export interface PaymentOptions {
  transfer_enabled: boolean
  transfer_details: string
  card_link_by_staff: boolean
}

export const TRANSFER_DETAILS_MAX = 600

export const DEFAULT_PAYMENT_OPTIONS: PaymentOptions = {
  transfer_enabled: false,
  transfer_details: '',
  card_link_by_staff: true,
}

export async function loadPaymentOptions(db: SupabaseClient, accountId: string): Promise<PaymentOptions> {
  const { data } = await db
    .from('payment_options')
    .select('transfer_enabled, transfer_details, card_link_by_staff')
    .eq('account_id', accountId)
    .maybeSingle()
  if (!data) return { ...DEFAULT_PAYMENT_OPTIONS }
  return {
    transfer_enabled: !!data.transfer_enabled,
    transfer_details: String(data.transfer_details ?? ''),
    card_link_by_staff: data.card_link_by_staff !== false,
  }
}

/** Bank transfer is offered only when it is on and there are details to send. */
export function transferAvailable(o: Pick<PaymentOptions, 'transfer_enabled' | 'transfer_details'>): boolean {
  return o.transfer_enabled && o.transfer_details.trim().length > 0
}

/** The message a customer gets after choosing bank transfer. */
export function transferText(a: { details: string; amount: string; reference: string; what: string }): string {
  return (
    `🏦 *Pay by bank transfer*\n${a.details.trim()}\n\n` +
    `Amount: ${a.amount}\nReference: ${a.reference}\n\n` +
    `Please use the reference so we can match your payment, and send a screenshot here once you've paid. ` +
    `${a.what}`
  )
}

/** Validates a settings body. Unknown fields are ignored. */
export function parsePaymentOptions(body: unknown): { ok: true; value: PaymentOptions } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>
  const details = typeof b.transfer_details === 'string' ? b.transfer_details.replace(/\r\n/g, '\n').trim() : ''
  if (details.length > TRANSFER_DETAILS_MAX) {
    return { ok: false, error: `Keep the bank details under ${TRANSFER_DETAILS_MAX} characters.` }
  }
  const enabled = b.transfer_enabled === true
  if (enabled && !details) return { ok: false, error: 'Add your bank details before turning on bank transfer.' }
  return {
    ok: true,
    value: { transfer_enabled: enabled, transfer_details: details, card_link_by_staff: b.card_link_by_staff !== false },
  }
}
