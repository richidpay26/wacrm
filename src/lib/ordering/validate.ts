/**
 * Server-side checks for what the menu editor and settings form send.
 * Each returns either a clean patch to write or a message to show.
 */
import { toMinorUnits } from '@/lib/payments/format'
import { CHOICE_NAME_MAX, MAX_CHOICES, type ItemOptions } from './logic'
import { isValidTimeZone, parseOpeningHours, type OpeningHours } from './hours'
import { MEDICINE_NOT_OFFERED } from './medicine'

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID.test(v)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

/** "9", "9.50" or 950 (already minor) are not mixed up: the editor always sends a decimal string. */
function money(v: unknown, allowZero: boolean): number | null {
  if (allowZero && (v === '0' || v === 0 || v === '0.00' || v === '' || v === null || v === undefined)) return 0
  return toMinorUnits(v)
}

export interface CategoryInput {
  name: string
  description: string
  sort_order: number
  is_active: boolean
}

export function parseCategory(body: Record<string, unknown>, partial = false): Result<Partial<CategoryInput>> {
  const out: Partial<CategoryInput> = {}
  if (!partial || 'name' in body) {
    const name = str(body.name)
    if (!name) return { ok: false, error: 'Give the category a name.' }
    if (Array.from(name).length > 24) return { ok: false, error: 'Category names can be 24 characters at most (a WhatsApp limit).' }
    out.name = name
  }
  if ('description' in body) {
    const d = str(body.description)
    if (Array.from(d).length > 72) return { ok: false, error: 'Descriptions can be 72 characters at most.' }
    out.description = d
  }
  if ('sort_order' in body) out.sort_order = Math.max(0, Math.min(10_000, Math.round(Number(body.sort_order)) || 0))
  if ('is_active' in body) out.is_active = body.is_active !== false
  return { ok: true, value: out }
}

export interface ItemInput {
  category_id: string
  name: string
  description: string
  price_minor: number
  image_url: string | null
  options: ItemOptions | null
  sort_order: number
  is_active: boolean
  is_medicine: boolean
  /** null = stock not tracked. */
  stock_qty: number | null
}

/** Choices like "Choose your protein: Chicken, Tilapia +6, Goat +8". null clears them. */
export function parseOptions(v: unknown): Result<ItemOptions | null> {
  if (v === null || v === undefined || v === '') return { ok: true, value: null }
  if (typeof v !== 'object') return { ok: false, error: 'Set the choices again.' }
  const o = v as { label?: unknown; choices?: unknown }
  const raw = Array.isArray(o.choices) ? o.choices : []
  const choices: ItemOptions['choices'] = []
  const seen = new Set<string>()
  for (const c of raw) {
    const name = str((c as { name?: unknown } | null)?.name)
    if (!name) continue
    if (Array.from(name).length > CHOICE_NAME_MAX) {
      return { ok: false, error: `Choice names can be ${CHOICE_NAME_MAX} characters at most.` }
    }
    const key = name.toLowerCase()
    if (seen.has(key)) return { ok: false, error: `"${name}" is listed twice.` }
    seen.add(key)
    const extra = money((c as { extra?: unknown }).extra, true)
    if (extra === null) return { ok: false, error: `Enter the extra price for ${name}, e.g. 6 or 0.` }
    choices.push({ name, extra_minor: extra })
  }
  if (!choices.length) return { ok: true, value: null }
  if (choices.length < 2) return { ok: false, error: 'Add at least two choices, or remove the choice.' }
  if (choices.length > MAX_CHOICES) return { ok: false, error: `Up to ${MAX_CHOICES} choices (a WhatsApp limit).` }
  const label = str(o.label) || 'Choose one'
  if (Array.from(label).length > 60) return { ok: false, error: 'The choice question can be 60 characters at most.' }
  return { ok: true, value: { label, choices } }
}

export function parseItem(body: Record<string, unknown>, partial = false): Result<Partial<ItemInput>> {
  const out: Partial<ItemInput> = {}
  if (!partial || 'category_id' in body) {
    if (!isUuid(body.category_id)) return { ok: false, error: 'Choose a category.' }
    out.category_id = body.category_id
  }
  if (!partial || 'name' in body) {
    const name = str(body.name)
    if (!name) return { ok: false, error: 'Give the item a name.' }
    if (Array.from(name).length > 24) return { ok: false, error: 'Item names can be 24 characters at most (a WhatsApp limit).' }
    out.name = name
  }
  if ('description' in body) {
    const d = str(body.description)
    if (Array.from(d).length > 60) return { ok: false, error: 'Descriptions can be 60 characters at most, so the price still fits.' }
    out.description = d
  }
  if (!partial || 'price' in body) {
    const p = money(body.price, false)
    if (!p) return { ok: false, error: 'Enter a price, e.g. 9 or 9.50.' }
    out.price_minor = p
  }
  if ('image_url' in body) {
    const u = str(body.image_url)
    // Only our own uploads (the private media route) or a public https image.
    if (u && !u.startsWith('/api/media/flow-media/') && !/^https:\/\/\S+$/.test(u)) {
      return { ok: false, error: 'Upload the photo again.' }
    }
    out.image_url = u || null
  }
  if ('options' in body) {
    const o = parseOptions(body.options)
    if (!o.ok) return o
    out.options = o.value
  }
  if ('sort_order' in body) out.sort_order = Math.max(0, Math.min(10_000, Math.round(Number(body.sort_order)) || 0))
  if ('is_active' in body) out.is_active = body.is_active !== false
  if ('is_medicine' in body) out.is_medicine = body.is_medicine === true
  if ('stock_qty' in body) {
    const raw = body.stock_qty
    if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) out.stock_qty = null
    else {
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim())
      if (!Number.isInteger(n) || n < 0 || n > 1000000) return { ok: false, error: 'Stock must be a whole number from 0, or empty to not count it.' }
      out.stock_qty = n
    }
  }
  // A medicine is never offered in WhatsApp (see ./medicine.ts).
  if (out.is_medicine && out.is_active) return { ok: false, error: MEDICINE_NOT_OFFERED }
  return { ok: true, value: out }
}

export interface SettingsInput {
  is_enabled: boolean
  business_name: string
  welcome_text: string
  trigger_keywords: string[]
  currency: string
  delivery_enabled: boolean
  pickup_enabled: boolean
  delivery_fee_minor: number
  cash_enabled: boolean
  online_enabled: boolean
  upsell_item_id: string | null
  upsell_text: string
  review_url: string
  default_ready_minutes: number
  timezone: string
  opening_hours: OpeningHours | null
  closed_message: string
  /** Receipt details. Left out when the request does not send them, so an older screen cannot blank them. */
  business_phone?: string
  business_address?: string
  receipt_footer?: string
  receipt_whatsapp?: boolean
}

export function parseSettings(body: Record<string, unknown>): Result<SettingsInput> {
  const business_name = str(body.business_name)
  if (Array.from(business_name).length > 60) return { ok: false, error: 'The business name can be 60 characters at most.' }
  const welcome_text = str(body.welcome_text)
  if (welcome_text.length > 600) return { ok: false, error: 'The welcome message can be 600 characters at most.' }

  const rawKeywords = Array.isArray(body.trigger_keywords)
    ? body.trigger_keywords
    : str(body.trigger_keywords).split(',')
  const trigger_keywords = [...new Set(rawKeywords.map((k) => str(k).toLowerCase()).filter(Boolean))].slice(0, 20)
  if (!trigger_keywords.length) return { ok: false, error: 'Add at least one word that opens the menu, like "menu".' }
  if (trigger_keywords.some((k) => k.length > 30)) return { ok: false, error: 'Each opening word can be 30 characters at most.' }

  const currency = str(body.currency).toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: 'Choose a currency.' }

  const delivery_enabled = body.delivery_enabled === true
  const pickup_enabled = body.pickup_enabled === true
  if (!delivery_enabled && !pickup_enabled) return { ok: false, error: 'Offer delivery, pickup or both.' }
  const delivery_fee_minor = money(body.delivery_fee, true)
  if (delivery_fee_minor === null) return { ok: false, error: 'Enter the delivery fee, e.g. 3 or 0.' }

  const cash_enabled = body.cash_enabled === true
  const online_enabled = body.online_enabled === true
  if (!cash_enabled && !online_enabled) return { ok: false, error: 'Accept cash, online payment or both.' }

  const upsell_item_id = body.upsell_item_id ? (isUuid(body.upsell_item_id) ? body.upsell_item_id : null) : null
  if (body.upsell_item_id && !upsell_item_id) return { ok: false, error: 'Choose the suggested add-on again.' }
  const upsell_text = str(body.upsell_text)
  if (upsell_text.length > 300) return { ok: false, error: 'The add-on message can be 300 characters at most.' }

  const review_url = str(body.review_url)
  if (review_url && !/^https:\/\/\S+$/.test(review_url)) return { ok: false, error: 'The review link must start with https://' }
  if (review_url.length > 500) return { ok: false, error: 'The review link is too long.' }

  const default_ready_minutes = Math.round(Number(body.default_ready_minutes))
  if (!Number.isFinite(default_ready_minutes) || default_ready_minutes < 1 || default_ready_minutes > 240) {
    return { ok: false, error: 'The usual ready time must be 1 to 240 minutes.' }
  }

  const timezone = str(body.timezone) || 'UTC'
  if (!isValidTimeZone(timezone)) return { ok: false, error: 'Choose your timezone.' }
  let opening_hours: OpeningHours | null
  try {
    opening_hours = parseOpeningHours(body.opening_hours)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Opening hours are not valid.' }
  }
  const closed_message = str(body.closed_message)
  if (closed_message.length > 300) return { ok: false, error: 'The closed message can be 300 characters at most.' }

  const receipt: Pick<SettingsInput, 'business_phone' | 'business_address' | 'receipt_footer' | 'receipt_whatsapp'> = {}
  if ('business_phone' in body) {
    const v = str(body.business_phone)
    if (v.length > 30) return { ok: false, error: 'The phone number can be 30 characters at most.' }
    if (v && !/^[+\d][\d\s()-]{5,29}$/.test(v)) return { ok: false, error: 'Enter the phone number in digits, e.g. +233 24 000 0000.' }
    receipt.business_phone = v
  }
  if ('business_address' in body) {
    const v = str(body.business_address)
    if (v.length > 200) return { ok: false, error: 'The address can be 200 characters at most.' }
    receipt.business_address = v
  }
  if ('receipt_footer' in body) {
    const v = str(body.receipt_footer)
    if (v.length > 200) return { ok: false, error: 'The receipt message can be 200 characters at most.' }
    receipt.receipt_footer = v
  }
  if ('receipt_whatsapp' in body) receipt.receipt_whatsapp = body.receipt_whatsapp === true

  return {
    ok: true,
    value: {
      ...receipt,
      is_enabled: body.is_enabled === true,
      business_name,
      welcome_text,
      trigger_keywords,
      currency,
      delivery_enabled,
      pickup_enabled,
      delivery_fee_minor,
      cash_enabled,
      online_enabled,
      upsell_item_id,
      upsell_text,
      review_url,
      default_ready_minutes,
      timezone,
      opening_hours,
      closed_message,
    },
  }
}

/** Settings shown before an account has saved any. */
export const DEFAULT_ORDERING_SETTINGS = {
  is_enabled: false,
  business_name: '',
  welcome_text: '',
  trigger_keywords: ['hi', 'hello', 'menu', 'order'],
  currency: 'USD',
  delivery_enabled: true,
  pickup_enabled: true,
  delivery_fee_minor: 0,
  cash_enabled: true,
  online_enabled: false,
  upsell_item_id: null,
  upsell_text: '',
  review_url: '',
  default_ready_minutes: 25,
  timezone: 'UTC',
  opening_hours: null,
  closed_message: '',
  business_phone: '',
  business_address: '',
  receipt_footer: '',
  receipt_whatsapp: true,
}

export interface RiderInput {
  name: string
  /** E.164 digits without "+". */
  phone: string
  is_active: boolean
  on_duty: boolean
}

/**
 * A rider from the Riders page. The number must be international
 * (+ and country code): it is the WhatsApp number jobs are sent to.
 */
export function parseRider(body: Record<string, unknown>, partial = false): Result<Partial<RiderInput>> {
  const out: Partial<RiderInput> = {}
  if (!partial || body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) return { ok: false, error: "Enter the rider's name." }
    if (name.length > 40) return { ok: false, error: 'The name can be up to 40 characters.' }
    out.name = name
  }
  if (!partial || body.phone !== undefined) {
    const raw = typeof body.phone === 'string' ? body.phone.trim().replace(/[\s().-]/g, '') : ''
    if (!/^\+\d{7,15}$/.test(raw)) {
      return { ok: false, error: 'Enter the WhatsApp number with + and the country code, like +971501234567.' }
    }
    out.phone = raw.slice(1)
  }
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') return { ok: false, error: 'Invalid value.' }
    out.is_active = body.is_active
  }
  if (body.on_duty !== undefined) {
    if (typeof body.on_duty !== 'boolean') return { ok: false, error: 'Invalid value.' }
    out.on_duty = body.on_duty
  }
  return { ok: true, value: out }
}

export const EXPENSE_CATEGORIES = ['ingredients', 'packaging', 'rider', 'staff', 'rent', 'utilities', 'marketing', 'other'] as const

export interface ExpenseInput {
  spent_on: string
  category: (typeof EXPENSE_CATEGORIES)[number]
  description: string
  amount_minor: number
}

export function parseExpense(body: Record<string, unknown>): Result<ExpenseInput> {
  const spent_on = str(body.spent_on)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(spent_on) || Number.isNaN(Date.parse(`${spent_on}T00:00:00Z`))) {
    return { ok: false, error: 'Choose the date.' }
  }
  const category = EXPENSE_CATEGORIES.find((c) => c === body.category)
  if (!category) return { ok: false, error: 'Choose a category.' }
  const description = str(body.description)
  if (description.length > 200) return { ok: false, error: 'The description can be 200 characters at most.' }
  const amount_minor = money(body.amount, false)
  if (amount_minor === null) return { ok: false, error: 'Enter the amount, e.g. 45.50.' }
  return { ok: true, value: { spent_on, category, description, amount_minor } }
}
