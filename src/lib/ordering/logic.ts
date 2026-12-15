/**
 * Pure helpers for WhatsApp ordering: no database, no network. Shared by
 * the chat engine, the kitchen routes and the tests.
 */
import { orderingVocab, type OrderingVocab } from './vocab'
import { formatMinor } from '@/lib/payments/format'

export type OrderStatus =
  | 'cart'
  | 'awaiting_payment'
  | 'placed'
  | 'accepted'
  | 'ready'
  | 'out_for_delivery'
  | 'completed'
  | 'cancelled'

export type ChatStep =
  | 'browsing'
  | 'option'
  | 'quantity'
  | 'upsell'
  | 'fulfilment'
  | 'address'
  | 'address_detail'
  | 'phone'
  | 'payment'
  | 'done'

export type Fulfilment = 'delivery' | 'pickup'
export type PaymentMethod = 'online' | 'cash' | 'transfer'

export interface OrderLine {
  name: string
  unit_price_minor: number
  quantity: number
}

/** Reply ids carry this prefix so the dispatcher knows a tap is ours. */
export const REPLY_PREFIX = 'ord:'

export const MAX_QUANTITY = 50

/** Lines → subtotal, then the delivery fee when the order is delivered. */
export function computeTotals(
  lines: readonly OrderLine[],
  fulfilment: Fulfilment | null,
  deliveryFeeMinor: number,
): { subtotal: number; deliveryFee: number; total: number } {
  const subtotal = lines.reduce((sum, l) => sum + Number(l.unit_price_minor) * l.quantity, 0)
  const deliveryFee = fulfilment === 'delivery' ? Math.max(0, deliveryFeeMinor) : 0
  return { subtotal, deliveryFee, total: subtotal + deliveryFee }
}

export function itemCount(lines: readonly OrderLine[]): number {
  return lines.reduce((n, l) => n + l.quantity, 0)
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
}

/** "2", "2 please", "two", "x3" → the number; anything else → null. */
export function parseQuantity(text: string): number | null {
  const s = text.trim().toLowerCase()
  if (s.startsWith('-')) return null
  const digits = s.match(/^[^\d-]{0,3}(\d{1,3})\b/)
  let n: number | null = digits ? Number(digits[1]) : null
  if (n === null) {
    const word = s.match(/^([a-z]+)/)?.[1]
    n = word && NUMBER_WORDS[word] ? NUMBER_WORDS[word] : null
  }
  if (n === null || !Number.isInteger(n) || n < 1 || n > MAX_QUANTITY) return null
  return n
}

/** Lower-case, strip accents and punctuation, collapse spaces. */
export function normalizeWords(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** True when the whole message is one of the words that open the menu ("Hi!", "menu please" is not). */
export function matchesKeyword(text: string, keywords: readonly string[]): boolean {
  const t = normalizeWords(text)
  if (!t) return false
  return keywords.some((k) => normalizeWords(k) === t)
}

const YES = /^(yes|yeah|yea|yep|yup|ya|sure|ok|okay|alright|add it|add|please do|go ahead|why not|definitely|of course|y)\b/
const NO = /^(no|nope|nah|no thanks|no thank you|not now|skip|n)\b/

/**
 * Read a typed answer to a yes/no question, keeping anything after the
 * yes/no as a kitchen note: "Yes please! And no onions" → yes + "no onions".
 * `answer` is null when the text is neither.
 */
export function parseYesNo(text: string): { answer: boolean | null; note: string } {
  const raw = text.trim()
  const words = normalizeWords(raw)
  let answer: boolean | null = null
  if (NO.test(words) && !/^no (onion|salt|sugar|ice|pepper|cheese|mayo|sauce|spice)/.test(words)) answer = false
  else if (YES.test(words)) answer = true

  if (answer === null) return { answer, note: '' }

  // Drop the leading yes/no phrase (and "please", "thanks") from the original text.
  const note = raw
    .replace(/^\s*(yes|yeah|yea|yep|yup|ya|sure|ok(ay)?|alright|no thanks|no thank you|nope|nah|no|not now|skip)\b[\s,!.]*/i, '')
    .replace(/^\s*(please|pls|thanks|thank you)\b[\s,!.]*/i, '')
    .replace(/^\s*(and|but|also)\b[\s,]*/i, '')
    .trim()
  return { answer, note: note.slice(0, 300) }
}

/** Short order reference shown to customers and on the kitchen board. */
export function orderRef(orderNumber: number | null): string {
  return orderNumber ? `#${orderNumber}` : ''
}

export function cartSummaryText(
  lines: readonly OrderLine[],
  currency: string,
  opts: { fulfilment?: Fulfilment | null; deliveryFeeMinor?: number; note?: string | null } = {},
): string {
  const { subtotal, deliveryFee, total } = computeTotals(lines, opts.fulfilment ?? null, opts.deliveryFeeMinor ?? 0)
  const rows = lines.map((l) => `${l.quantity} x ${l.name}  ${formatMinor(Number(l.unit_price_minor) * l.quantity, currency)}`)
  const out = [...rows]
  if (opts.note) out.push(`Note: ${opts.note}`)
  out.push('')
  if (deliveryFee > 0) {
    out.push(`Subtotal: ${formatMinor(subtotal, currency)}`)
    out.push(`Delivery: ${formatMinor(deliveryFee, currency)}`)
    out.push(`Total: ${formatMinor(total, currency)}`)
  } else {
    out.push(`${opts.fulfilment ? 'Total' : 'Subtotal'}: ${formatMinor(total, currency)}`)
  }
  return out.join('\n')
}

/** What a kitchen action does to an order, and which actions each status allows. */
export type KitchenAction = 'accept' | 'ready' | 'dispatch' | 'complete' | 'cancel'

export function nextStatus(
  current: OrderStatus,
  action: KitchenAction,
  fulfilment: Fulfilment | null,
): OrderStatus | null {
  switch (action) {
    case 'accept':
      return current === 'placed' ? 'accepted' : null
    case 'ready':
      return current === 'accepted' ? 'ready' : null
    case 'dispatch':
      return current === 'ready' && fulfilment === 'delivery' ? 'out_for_delivery' : null
    case 'complete':
      if (current === 'out_for_delivery') return 'completed'
      if (current === 'ready' && fulfilment !== 'delivery') return 'completed'
      return null
    case 'cancel':
      return ['awaiting_payment', 'placed', 'accepted', 'ready', 'out_for_delivery'].includes(current)
        ? 'cancelled'
        : null
  }
}

/** The WhatsApp message a customer gets when the kitchen moves their order. */
export function customerUpdateText(
  status: OrderStatus,
  o: { order_number: number | null; fulfilment: Fulfilment | null; ready_minutes?: number | null },
  extra: { businessName?: string | null; riderName?: string | null; riderPhone?: string | null } = {},
  vocab: OrderingVocab = orderingVocab(),
): string | null {
  const ref = orderRef(o.order_number)
  const from = extra.businessName?.trim() ? ` from ${extra.businessName.trim()}` : ''
  switch (status) {
    case 'accepted':
      return vocab.accepted(ref, o.ready_minutes ?? 25)
    case 'ready':
      return o.fulfilment === 'delivery'
        ? `${vocab.readyEmoji} Your order ${ref} is ready! A rider will pick it up shortly.`
        : `${vocab.readyEmoji} Your order ${ref} is ready for pickup!`
    case 'out_for_delivery': {
      const rider = extra.riderName?.trim()
      if (!rider) return `🛵 Your rider is on the way with order ${ref}!`
      const call = extra.riderPhone ? ` You can reach them on ${displayPhone(extra.riderPhone)}.` : ''
      return `🛵 ${rider} is on the way with order ${ref}!${call}`
    }
    case 'completed':
      return o.fulfilment === 'delivery'
        ? `✅ Order ${ref} has been delivered. Thank you for ordering${from}!${vocab.enjoy}`
        : `✅ Thanks for picking up order ${ref}${from}.${vocab.enjoy}`
    case 'cancelled':
      return `We're sorry, order ${ref} has been cancelled. Reply here if you have any questions.`
    default:
      return null
  }
}

export function reviewRequestText(reviewUrl: string, vocab: OrderingVocab = orderingVocab()): string {
  return `${vocab.reviewAsk} We'd love a quick review:\n${reviewUrl}`
}

/** Plain-language status for "Track my order". */
export function trackingText(o: {
  status: OrderStatus
  order_number: number | null
  fulfilment: Fulfilment | null
  ready_minutes: number | null
  accepted_at: string | null
}, now = Date.now(), vocab: OrderingVocab = orderingVocab(), restart = vocab.restartWord): string {
  const ref = orderRef(o.order_number)
  switch (o.status) {
    case 'awaiting_payment':
      return `Order ${ref} is waiting for payment. It goes to ${vocab.team} as soon as the payment is confirmed.`
    case 'placed':
      return `Order ${ref} has been sent to ${vocab.team}. We'll tell you as soon as they start it.`
    case 'accepted': {
      if (o.accepted_at && o.ready_minutes) {
        const left = Math.round((new Date(o.accepted_at).getTime() + o.ready_minutes * 60_000 - now) / 60_000)
        if (left > 0) return vocab.preparing(ref, left)
      }
      return vocab.preparing(ref, null)
    }
    case 'ready':
      return o.fulfilment === 'delivery'
        ? `Order ${ref} is ready and waiting for a rider.`
        : `Order ${ref} is ready for pickup.`
    case 'out_for_delivery':
      return `🛵 Order ${ref} is on the way to you.`
    case 'completed':
      return `Order ${ref} was completed. Send "${restart}" to order again.`
    case 'cancelled':
      return `Order ${ref} was cancelled.`
    default:
      return `You have no open orders. Send "${restart}" to start one.`
  }
}

/** Trim to Meta's limits without cutting mid-character. */
/**
 * Shorten to at most `max` UTF-16 units, the way the WhatsApp validator
 * counts (an emoji like 🛵 is 2), without splitting an emoji in half.
 */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text
  let out = ''
  for (const ch of text) {
    if (out.length + ch.length > max - 1) break
    out += ch
  }
  return out + '…'
}

/** A choice group on a menu item, e.g. protein. */
export interface ItemChoice {
  name: string
  extra_minor: number
}
export interface ItemOptions {
  label: string
  choices: ItemChoice[]
}

export const MAX_CHOICES = 10
export const CHOICE_NAME_MAX = 20

/** Read menu_items.options defensively; null when the item has no usable choices. */
export function readOptions(raw: unknown): ItemOptions | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as { label?: unknown; choices?: unknown }
  if (!Array.isArray(o.choices)) return null
  const choices = o.choices
    .filter((c): c is { name: string; extra_minor?: unknown } => !!c && typeof (c as { name?: unknown }).name === 'string')
    .map((c) => ({ name: c.name.trim(), extra_minor: Math.max(0, Math.round(Number(c.extra_minor) || 0)) }))
    .filter((c) => c.name)
    .slice(0, MAX_CHOICES)
  if (!choices.length) return null
  return { label: typeof o.label === 'string' && o.label.trim() ? o.label.trim() : 'Choose one', choices }
}

/** "goat", "Goat please", "2" (the 2nd choice) → index; null when unclear. */
export function matchChoice(text: string, choices: readonly ItemChoice[]): number | null {
  const t = normalizeWords(text)
  if (!t) return null
  if (/^\d{1,2}$/.test(t)) {
    const n = Number(t)
    return n >= 1 && n <= choices.length ? n - 1 : null
  }
  const exact = choices.findIndex((c) => normalizeWords(c.name) === t)
  if (exact !== -1) return exact
  const hits = choices
    .map((c, i) => ({ i, w: normalizeWords(c.name) }))
    .filter(({ w }) => w && ` ${t} `.includes(` ${w} `))
  return hits.length === 1 ? hits[0].i : null
}

/** Name stored on the order line and shown in chat and on the kitchen ticket. */
export function lineName(itemName: string, option: string | null | undefined): string {
  return option ? `${itemName} (${option})` : itemName
}

/** Choice label for buttons and lists: "Tilapia +AED 6.00". */
export function choiceTitle(c: ItemChoice, currency: string): string {
  return c.extra_minor > 0 ? `${c.name} +${formatMinor(c.extra_minor, currency)}` : c.name
}

// ------------------------------------------------------------------
// Delivery details: phone numbers, map pins, the rider's job message
// ------------------------------------------------------------------

/** Digits stored without "+" (contacts.phone, riders.phone) shown as "+971501234567". */
export function displayPhone(phone: string): string {
  const p = phone.trim()
  return /^[1-9]\d{9,14}$/.test(p) ? `+${p}` : p
}

/**
 * A phone number typed by a customer for the rider to call. Keeps a
 * leading "+" (international) or the local form as typed ("0501234567"),
 * since a local rider can dial either. Null when it isn't a number.
 */
export function parseContactPhone(text: string): string | null {
  const t = text.trim()
  if (!/^\+?[\d\s().-]{6,24}$/.test(t)) return null
  const plus = t.startsWith('+')
  const digits = t.replace(/\D/g, '')
  if (digits.length < 6 || digits.length > 15) return null
  return plus ? `+${digits}` : digits
}

export function mapsLink(lat: number, lng: number): string {
  return `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`
}

/** What a dropped pin says about itself: "Marina Mall, Dubai" or "Pinned location". */
export function pinLabel(loc: { name?: string | null; address?: string | null }): string {
  const parts = [loc.name, loc.address].map((p) => p?.trim()).filter((p): p is string => !!p)
  const uniq = parts.filter((p, i) => parts.indexOf(p) === i)
  return (uniq.join(', ') || 'Pinned location').slice(0, 200)
}

/** A rider's "start" / "stop" message, or null. */
export function parseRiderCommand(text: string): 'start' | 'stop' | null {
  const w = normalizeWords(text)
  if (/^(start|start shift|on|on duty|online|available)$/.test(w)) return 'start'
  if (/^(stop|stop shift|off|off duty|offline|done for today|end shift)$/.test(w)) return 'stop'
  return null
}

/** The delivery job a rider gets on WhatsApp. */
export function riderJobText(o: {
  order_number: number | null
  business_name: string
  lines: readonly OrderLine[]
  note: string | null
  currency: string
  total_minor: number
  payment_status: 'unpaid' | 'paid'
  customer_name: string | null
  contact_phone: string | null
  address: string | null
  location_lat: number | null
  location_lng: number | null
}): string {
  const ref = orderRef(o.order_number)
  const out = [`🛵 *New delivery: order ${ref}*`]
  if (o.business_name.trim()) out.push(o.business_name.trim())
  out.push('')
  for (const l of o.lines) out.push(`${l.quantity} x ${l.name}`)
  if (o.note) out.push(`Note: ${o.note}`)
  out.push('')
  out.push(
    o.payment_status === 'paid'
      ? '✅ Already paid. Collect nothing.'
      : `💵 Collect ${formatMinor(o.total_minor, o.currency)} cash`,
  )
  const who = [o.customer_name?.trim(), o.contact_phone ? displayPhone(o.contact_phone) : null].filter(Boolean).join(', ')
  if (who) out.push(`👤 ${who}`)
  if (o.address) out.push(`📍 ${o.address}`)
  if (o.location_lat !== null && o.location_lng !== null) out.push(mapsLink(o.location_lat, o.location_lng))
  out.push('')
  out.push('Tap *Delivered* when the customer has the food.')
  return out.join('\n')
}
