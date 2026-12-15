/**
 * Server side of receipts: loads an order in the shape receipt.ts prints,
 * and sends the WhatsApp receipt once money is taken.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { engineSendText } from '@/lib/flows/meta-send'
import { loadOrderingVocab } from './vocab'
import { isPaid, receiptText, type PrintBusiness, type PrintOrder } from './receipt'

export interface PrintData {
  order: PrintOrder & { id: string; receipt_printed_at: string | null }
  business: PrintBusiness
  vocab: 'restaurant' | 'retail'
  receiptWhatsapp: boolean
}

type Joined<T> = T | T[] | null
const one = <T,>(v: Joined<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v)

const COLUMNS =
  'id, order_number, status, fulfilment, payment_method, payment_status, currency, subtotal_minor, delivery_fee_minor, total_minor, note, address, contact_phone, placed_at, created_at, completed_at, cancelled_at, receipt_printed_at, contacts(name, phone), payment_requests(reference)'

export async function loadPrintData(db: SupabaseClient, accountId: string, orderId: string): Promise<PrintData | null> {
  const { data: o } = await db.from('orders').select(COLUMNS).eq('id', orderId).eq('account_id', accountId).maybeSingle()
  if (!o || o.status === 'cart') return null
  const [{ data: lines }, { data: s }, vocab] = await Promise.all([
    db.from('order_items').select('name, quantity, unit_price_minor').eq('order_id', orderId).eq('account_id', accountId).order('created_at'),
    db
      .from('ordering_settings')
      .select('business_name, business_phone, business_address, receipt_footer, receipt_whatsapp, timezone')
      .eq('account_id', accountId)
      .maybeSingle(),
    loadOrderingVocab(db, accountId),
  ])
  const contact = one(o.contacts as Joined<{ name: string | null; phone: string | null }>)
  const pay = one(o.payment_requests as Joined<{ reference: string }>)
  return {
    order: {
      id: o.id as string,
      order_number: (o.order_number as number | null) ?? null,
      status: o.status as string,
      fulfilment: o.fulfilment as PrintOrder['fulfilment'],
      payment_method: o.payment_method as PrintOrder['payment_method'],
      payment_status: o.payment_status as PrintOrder['payment_status'],
      currency: o.currency as string,
      subtotal_minor: Number(o.subtotal_minor),
      delivery_fee_minor: Number(o.delivery_fee_minor),
      total_minor: Number(o.total_minor),
      note: (o.note as string | null) ?? null,
      address: (o.address as string | null) ?? null,
      contact_phone: (o.contact_phone as string | null) ?? contact?.phone ?? null,
      customer_name: contact?.name ?? null,
      placed_at: (o.placed_at as string | null) ?? null,
      created_at: o.created_at as string,
      completed_at: (o.completed_at as string | null) ?? null,
      cancelled_at: (o.cancelled_at as string | null) ?? null,
      payment_reference: o.payment_method === 'online' ? (pay?.reference ?? null) : null,
      receipt_printed_at: (o.receipt_printed_at as string | null) ?? null,
      lines: (lines ?? []).map((l) => ({ name: l.name as string, quantity: Number(l.quantity), unit_price_minor: Number(l.unit_price_minor) })),
    },
    business: {
      name: (s?.business_name as string | undefined) ?? '',
      phone: (s?.business_phone as string | undefined) ?? '',
      address: (s?.business_address as string | undefined) ?? '',
      footer: (s?.receipt_footer as string | undefined) ?? '',
      timezone: (s?.timezone as string | undefined) || 'UTC',
    },
    vocab: vocab.key === 'retail' ? 'retail' : 'restaurant',
    receiptWhatsapp: (s?.receipt_whatsapp as boolean | undefined) ?? true,
  }
}

/**
 * Sends the customer their receipt on WhatsApp, at most once per order.
 * Claims receipt_sent_at first so two callers cannot both send it, and
 * gives the claim back if WhatsApp refuses. Never throws.
 */
export async function sendWhatsAppReceipt(
  db: SupabaseClient,
  a: { accountId: string; orderId: string; userId: string; conversationId: string; contactId: string },
): Promise<boolean> {
  try {
    const data = await loadPrintData(db, a.accountId, a.orderId)
    if (!data || !data.receiptWhatsapp || !isPaid(data.order) || data.order.status === 'cancelled') return false
    const { data: claimed } = await db
      .from('orders')
      .update({ receipt_sent_at: new Date().toISOString() })
      .eq('id', a.orderId)
      .eq('account_id', a.accountId)
      .is('receipt_sent_at', null)
      .select('id')
      .maybeSingle()
    if (!claimed) return false
    try {
      await engineSendText({
        accountId: a.accountId,
        userId: a.userId,
        conversationId: a.conversationId,
        contactId: a.contactId,
        text: receiptText(data.order, data.business),
      })
      return true
    } catch (err) {
      await db.from('orders').update({ receipt_sent_at: null }).eq('id', a.orderId).eq('account_id', a.accountId)
      console.warn('[ordering] receipt not sent:', err instanceof Error ? err.message : err)
      return false
    }
  } catch (err) {
    console.error('[ordering] sendWhatsAppReceipt failed:', err)
    return false
  }
}
