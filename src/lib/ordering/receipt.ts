/**
 * Kitchen tickets, bills and receipts. Browser-safe and pure.
 *
 * One document model (PrintLine[]) feeds every way out of the app:
 * the print screen preview and browser printing (HTML), Bluetooth and
 * RawBT (ESC/POS bytes, see escpos.ts) and Star PassPRNT on iPhone (HTML).
 * The WhatsApp receipt is plain text built from the same facts.
 *
 * When each document exists:
 *   ticket   every order that reached the kitchen. No prices.
 *   bill     an order not yet paid (cash on delivery or pickup): what to collect.
 *   receipt  once money is taken: paid online, or a cash order completed.
 *
 * Printed in English, like the bot's WhatsApp messages. Not a tax invoice:
 * every bill and receipt says so.
 */
import { formatMinor } from '@/lib/payments/format'

export type DocKind = 'ticket' | 'bill' | 'receipt'

export type PrintLine =
  | { kind: 'text'; text: string; align?: 'left' | 'center' | 'right'; bold?: boolean; big?: boolean }
  | { kind: 'row'; left: string; right: string; bold?: boolean; big?: boolean }
  | { kind: 'rule' }
  | { kind: 'gap' }

export interface PrintOrderLine {
  name: string
  quantity: number
  unit_price_minor: number
}

export interface PrintOrder {
  order_number: number | null
  status: string
  fulfilment: 'delivery' | 'pickup' | null
  payment_method: 'online' | 'cash' | 'transfer' | null
  payment_status: 'unpaid' | 'paid'
  currency: string
  subtotal_minor: number
  delivery_fee_minor: number
  total_minor: number
  note: string | null
  address: string | null
  contact_phone: string | null
  customer_name: string | null
  placed_at: string | null
  created_at: string
  completed_at: string | null
  cancelled_at: string | null
  /** Paystack reference for online payments. */
  payment_reference: string | null
  lines: PrintOrderLine[]
}

export interface PrintBusiness {
  name: string
  phone: string
  address: string
  footer: string
  timezone: string
}

export const NOT_VAT = 'Not a VAT invoice'

/** Money was taken: paid online, or a cash order handed over (completed). */
export function isPaid(o: Pick<PrintOrder, 'payment_status' | 'payment_method' | 'status'>): boolean {
  return o.payment_status === 'paid' || (o.payment_method === 'cash' && o.status === 'completed')
}

/** The documents that make sense for an order right now, most useful first. */
export function docsFor(o: Pick<PrintOrder, 'payment_status' | 'payment_method' | 'status'>): DocKind[] {
  if (o.status === 'cart' || o.status === 'awaiting_payment') return []
  const paid = isPaid(o)
  if (o.status === 'cancelled') return paid ? ['receipt'] : []
  const out: DocKind[] = []
  if (o.status !== 'completed') out.push('ticket')
  out.push(paid ? 'receipt' : 'bill')
  return out
}

export function docAllowed(kind: DocKind, o: Pick<PrintOrder, 'payment_status' | 'payment_method' | 'status'>): boolean {
  if (kind === 'ticket') return !['cart', 'awaiting_payment', 'cancelled'].includes(o.status)
  return docsFor(o).includes(kind)
}

export function ref(n: number | null): string {
  return n ? `#${n}` : ''
}

/** "15 Dec 2026, 14:05" in the business's time zone. Falls back to UTC on a bad zone. */
export function formatWhen(iso: string | null, timeZone: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const opts: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }
  try {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: timeZone || 'UTC' }).format(d)
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(d)
  }
}

function phoneOut(p: string): string {
  const s = p.trim()
  return /^[1-9]\d{9,14}$/.test(s) ? `+${s}` : s
}

function header(b: PrintBusiness): PrintLine[] {
  const out: PrintLine[] = []
  if (b.name.trim()) out.push({ kind: 'text', text: b.name.trim(), align: 'center', bold: true, big: true })
  if (b.address.trim()) out.push({ kind: 'text', text: b.address.trim(), align: 'center' })
  if (b.phone.trim()) out.push({ kind: 'text', text: `Tel ${b.phone.trim()}`, align: 'center' })
  return out
}

function moneyLines(o: PrintOrder, money: (m: number) => string): PrintLine[] {
  const out: PrintLine[] = []
  for (const l of o.lines) {
    out.push({ kind: 'row', left: `${l.quantity} x ${l.name}`, right: money(l.unit_price_minor * l.quantity) })
    if (l.quantity > 1) out.push({ kind: 'text', text: `  ${money(l.unit_price_minor)} each` })
  }
  out.push({ kind: 'rule' })
  if (o.delivery_fee_minor > 0) {
    out.push({ kind: 'row', left: 'Subtotal', right: money(o.subtotal_minor) })
    out.push({ kind: 'row', left: 'Delivery', right: money(o.delivery_fee_minor) })
  }
  out.push({ kind: 'row', left: 'Total', right: money(o.total_minor), bold: true, big: true })
  return out
}

function footer(b: PrintBusiness): PrintLine[] {
  const out: PrintLine[] = [{ kind: 'gap' }]
  if (b.footer.trim()) out.push({ kind: 'text', text: b.footer.trim(), align: 'center' })
  out.push({ kind: 'text', text: NOT_VAT, align: 'center' })
  return out
}

export interface BuildOptions {
  /** A reprint of a receipt already printed once. */
  copy?: boolean
  /** 'retail' prints "Packing slip" instead of "Kitchen ticket". */
  vocab?: 'restaurant' | 'retail'
  /** Money formatter. ESC/POS passes an ASCII one (no ₵ on the printer). */
  money?: (minor: number) => string
}

export function buildDoc(kind: DocKind, o: PrintOrder, b: PrintBusiness, opts: BuildOptions = {}): PrintLine[] {
  const money = opts.money ?? ((m: number) => formatMinor(m, o.currency))
  const when = formatWhen(o.placed_at ?? o.created_at, b.timezone)
  const how = o.fulfilment === 'delivery' ? 'Delivery' : o.fulfilment === 'pickup' ? 'Pickup' : ''

  if (kind === 'ticket') {
    const out: PrintLine[] = [
      { kind: 'text', text: opts.vocab === 'retail' ? 'Packing slip' : 'Kitchen ticket', align: 'center' },
      { kind: 'text', text: `Order ${ref(o.order_number)}`, align: 'center', bold: true, big: true },
      { kind: 'row', left: when, right: how, bold: true },
      { kind: 'rule' },
    ]
    for (const l of o.lines) out.push({ kind: 'text', text: `${l.quantity} x ${l.name}`, bold: true, big: true })
    if (o.note?.trim()) {
      out.push({ kind: 'rule' })
      out.push({ kind: 'text', text: `Note: ${o.note.trim()}`, bold: true })
    }
    out.push({ kind: 'rule' })
    if (o.customer_name?.trim()) out.push({ kind: 'text', text: o.customer_name.trim() })
    if (o.fulfilment === 'delivery' && o.address?.trim()) out.push({ kind: 'text', text: o.address.trim() })
    out.push({
      kind: 'text',
      text: isPaid(o) ? 'Paid' : `Not paid: ${money(o.total_minor)} to collect`,
      bold: true,
    })
    return out
  }

  const out: PrintLine[] = header(b)
  out.push({ kind: 'gap' })
  if (kind === 'receipt') {
    out.push({ kind: 'text', text: opts.copy ? 'Receipt (copy)' : 'Receipt', align: 'center', bold: true })
  } else {
    out.push({ kind: 'text', text: 'Bill', align: 'center', bold: true })
  }
  out.push({ kind: 'row', left: `Order ${ref(o.order_number)}`, right: how })
  out.push({ kind: 'text', text: when })
  if (o.customer_name?.trim()) out.push({ kind: 'text', text: o.customer_name.trim() })
  if (o.contact_phone?.trim()) out.push({ kind: 'text', text: phoneOut(o.contact_phone) })
  if (o.fulfilment === 'delivery' && o.address?.trim()) out.push({ kind: 'text', text: o.address.trim() })
  out.push({ kind: 'rule' })
  out.push(...moneyLines(o, money))

  if (kind === 'receipt') {
    if (o.payment_method === 'online') {
      out.push({ kind: 'row', left: 'Paid online', right: money(o.total_minor) })
      if (o.payment_reference) out.push({ kind: 'text', text: `Ref ${o.payment_reference}` })
    } else if (o.payment_method === 'transfer') {
      out.push({ kind: 'row', left: 'Paid by bank transfer', right: money(o.total_minor) })
    } else {
      out.push({ kind: 'row', left: 'Paid in cash', right: money(o.total_minor) })
    }
    const paidAt = formatWhen(o.payment_method === 'cash' ? o.completed_at : null, b.timezone)
    if (paidAt) out.push({ kind: 'text', text: `Paid ${paidAt}` })
    if (o.status === 'cancelled') {
      out.push({ kind: 'gap' })
      out.push({ kind: 'text', text: `Order cancelled. Refund owed: ${money(o.total_minor)}`, bold: true })
    }
  } else {
    out.push({ kind: 'gap' })
    out.push({
      kind: 'text',
      text: o.fulfilment === 'delivery' ? 'Pay the rider on delivery' : 'Pay when you collect',
      align: 'center',
      bold: true,
    })
  }
  out.push(...footer(b))
  return out
}

/** The receipt sent on WhatsApp. Plain text with WhatsApp *bold*. */
export function receiptText(o: PrintOrder, b: PrintBusiness): string {
  const money = (m: number) => formatMinor(m, o.currency)
  const out: string[] = [`🧾 *Receipt for order ${ref(o.order_number)}*`]
  if (b.name.trim()) out.push(b.name.trim())
  if (b.address.trim()) out.push(b.address.trim())
  if (b.phone.trim()) out.push(`Tel ${b.phone.trim()}`)
  out.push(formatWhen(o.payment_method === 'cash' ? (o.completed_at ?? o.placed_at) : (o.placed_at ?? o.created_at), b.timezone))
  out.push('')
  for (const l of o.lines) out.push(`${l.quantity} x ${l.name}  ${money(l.unit_price_minor * l.quantity)}`)
  out.push('')
  if (o.delivery_fee_minor > 0) {
    out.push(`Subtotal: ${money(o.subtotal_minor)}`)
    out.push(`Delivery: ${money(o.delivery_fee_minor)}`)
  }
  out.push(`*Total: ${money(o.total_minor)}*`)
  if (o.payment_method === 'online') {
    out.push(`Paid online${o.payment_reference ? `, ref ${o.payment_reference}` : ''}`)
  } else if (o.payment_method === 'transfer') {
    out.push('Paid by bank transfer')
  } else {
    out.push('Paid in cash')
  }
  out.push('')
  if (b.footer.trim()) out.push(b.footer.trim())
  out.push(`_${NOT_VAT}_`)
  return out.join('\n')
}
