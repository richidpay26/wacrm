import type { SupabaseClient } from '@supabase/supabase-js'
import { isPaystackCurrency } from '@/lib/payments/paystack'

/**
 * Where businesses pay the platform. Set on the server (Plesk Node.js
 * environment, then restart the app):
 *
 *   PLATFORM_PAYSTACK_SECRET_KEY   your own Paystack secret key; turns on
 *                                  the Pay button for currencies Paystack
 *                                  takes (GHS, NGN, USD, ZAR, KES, XOF)
 *   PLATFORM_BILLING_INSTRUCTIONS  how to pay otherwise, e.g. bank details;
 *                                  shown on every unpaid invoice
 */
export function platformPaystackKey(): string | null {
  const key = process.env.PLATFORM_PAYSTACK_SECRET_KEY?.trim()
  return key && /^sk_(live|test)_\w+$/.test(key) ? key : null
}

export function billingInstructions(): string {
  return (process.env.PLATFORM_BILLING_INSTRUCTIONS ?? '').trim().slice(0, 1000)
}

export function canPayOnline(currency: string): boolean {
  return !!platformPaystackKey() && isPaystackCurrency(currency)
}

/** Billing references are prefixed so the shared Paystack webhook can tell them apart. */
export const BILLING_REF_PREFIX = 'wcb_'

export function siteUrl(): string | null {
  const url = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, '')
  return url && /^https?:\/\//.test(url) ? url : null
}

export interface InvoiceRow {
  id: string
  account_id: string
  number: string
  period: string
  currency: string
  orders_count: number
  base_minor: number
  rate_bps: number
  amount_minor: number
  status: 'open' | 'paid' | 'void'
  due_on: string
  paid_at: string | null
  paid_method: 'paystack' | 'manual' | null
  paid_note: string | null
  paystack_reference: string | null
  created_at: string
}

export const INVOICE_COLUMNS =
  'id, account_id, number, period, currency, orders_count, base_minor, rate_bps, amount_minor, status, due_on, paid_at, paid_method, paid_note, paystack_reference, created_at'

export type ConfirmResult = 'paid' | 'already_paid' | 'pending' | 'mismatch' | 'not_found' | 'unavailable'

/**
 * Ask Paystack about a billing reference and mark the invoice paid when
 * the charge succeeded for exactly the invoice's amount and currency.
 * Safe to call any number of times (return page, webhook, re-check).
 */
export async function confirmInvoicePayment(
  db: SupabaseClient,
  reference: string,
  verify: (key: string, ref: string) => Promise<{ status: string; amount: number; currency: string; paid_at: string | null } | null>,
): Promise<{ result: ConfirmResult; invoice?: InvoiceRow }> {
  const key = platformPaystackKey()
  if (!key) return { result: 'unavailable' }
  if (!reference.startsWith(BILLING_REF_PREFIX)) return { result: 'not_found' }
  const { data } = await db.from('commission_invoices').select(INVOICE_COLUMNS).eq('paystack_reference', reference).maybeSingle()
  const invoice = data as InvoiceRow | null
  if (!invoice) return { result: 'not_found' }
  if (invoice.status === 'paid') return { result: 'already_paid', invoice }

  const tx = await verify(key, reference)
  if (!tx || tx.status !== 'success') return { result: 'pending', invoice }
  if (Number(tx.amount) !== Number(invoice.amount_minor) || tx.currency !== invoice.currency) {
    console.error('[billing] amount or currency mismatch for', invoice.number)
    return { result: 'mismatch', invoice }
  }
  const { data: updated } = await db
    .from('commission_invoices')
    .update({ status: 'paid', paid_at: tx.paid_at ?? new Date().toISOString(), paid_method: 'paystack' })
    .eq('id', invoice.id)
    .eq('status', 'open')
    .select(INVOICE_COLUMNS)
    .maybeSingle()
  return { result: updated ? 'paid' : 'already_paid', invoice: (updated as InvoiceRow | null) ?? invoice }
}
