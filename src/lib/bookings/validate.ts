/**
 * Validation for the booking settings form and the services editor.
 * Server routes run these before any write; the form's own checks are
 * only a convenience.
 */
import { toMinorUnits } from '@/lib/payments/format'
import { isValidTimeZone, parseOpeningHours, WEEKDAYS, type OpeningHours } from '@/lib/ordering/hours'

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const int = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)

export const DEFAULT_HOURS: OpeningHours = {
  mon: [['09:00', '17:00']],
  tue: [['09:00', '17:00']],
  wed: [['09:00', '17:00']],
  thu: [['09:00', '17:00']],
  fri: [['09:00', '17:00']],
}

export interface BookingSettings {
  is_enabled: boolean
  business_name: string
  welcome_text: string
  trigger_keywords: string[]
  timezone: string
  opening_hours: OpeningHours
  slot_step_minutes: number
  capacity: number
  min_notice_minutes: number
  max_days_ahead: number
  auto_confirm: boolean
  currency: string
  reminder_hours: number
  reminder_template: string
  reminder_language: string
  deposit_kind: DepositKind
  deposit_percent: number
  deposit_fixed_minor: number
  deposit_hold_minutes: number
}

export type DepositKind = 'none' | 'percent' | 'fixed'
export const DEPOSIT_KINDS: DepositKind[] = ['none', 'percent', 'fixed']

export const DEFAULT_BOOKING_SETTINGS: BookingSettings = {
  is_enabled: false,
  business_name: '',
  welcome_text: '',
  trigger_keywords: ['book', 'appointment', 'booking'],
  timezone: 'UTC',
  opening_hours: DEFAULT_HOURS,
  slot_step_minutes: 30,
  capacity: 1,
  min_notice_minutes: 120,
  max_days_ahead: 14,
  auto_confirm: true,
  currency: 'USD',
  reminder_hours: 24,
  reminder_template: '',
  reminder_language: 'en',
  deposit_kind: 'none',
  deposit_percent: 0,
  deposit_fixed_minor: 0,
  deposit_hold_minutes: 30,
}

export const SETTINGS_COLUMNS =
  'is_enabled, business_name, welcome_text, trigger_keywords, timezone, opening_hours, slot_step_minutes, capacity, min_notice_minutes, max_days_ahead, auto_confirm, currency, reminder_hours, reminder_template, reminder_language, deposit_kind, deposit_percent, deposit_fixed_minor, deposit_hold_minutes'

/** Stored value, read defensively: bad or missing hours fall back to weekdays 9 to 5. */
export function readHours(raw: unknown): OpeningHours {
  try {
    const h = parseOpeningHours(raw)
    return h && WEEKDAYS.some((d) => (h[d]?.length ?? 0) > 0) ? h : DEFAULT_HOURS
  } catch {
    return DEFAULT_HOURS
  }
}

function inRange(n: number, lo: number, hi: number): boolean {
  return Number.isInteger(n) && n >= lo && n <= hi
}

export function parseBookingSettings(body: Record<string, unknown>): Result<BookingSettings> {
  const business_name = str(body.business_name)
  if (business_name.length > 60) return { ok: false, error: 'The business name can be 60 characters at most.' }
  const welcome_text = str(body.welcome_text)
  if (welcome_text.length > 600) return { ok: false, error: 'The welcome message can be 600 characters at most.' }

  const rawKeywords = Array.isArray(body.trigger_keywords) ? body.trigger_keywords : str(body.trigger_keywords).split(',')
  const trigger_keywords = [...new Set(rawKeywords.map((k) => str(k).toLowerCase()).filter(Boolean))].slice(0, 20)
  if (!trigger_keywords.length) return { ok: false, error: 'Add at least one word that opens booking, like "book".' }
  if (trigger_keywords.some((k) => k.length > 30)) return { ok: false, error: 'Each opening word can be 30 characters at most.' }

  const timezone = str(body.timezone) || 'UTC'
  if (!isValidTimeZone(timezone)) return { ok: false, error: 'Choose a valid timezone.' }

  let opening_hours: OpeningHours
  try {
    const h = parseOpeningHours(body.opening_hours)
    if (!h || !WEEKDAYS.some((d) => (h[d]?.length ?? 0) > 0)) return { ok: false, error: 'Open on at least one day.' }
    opening_hours = h
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }

  const slot_step_minutes = int(body.slot_step_minutes)
  if (!inRange(slot_step_minutes, 5, 240)) return { ok: false, error: 'Times between appointments must be 5 to 240 minutes.' }
  const capacity = int(body.capacity)
  if (!inRange(capacity, 1, 50)) return { ok: false, error: 'Appointments at the same time must be 1 to 50.' }
  const min_notice_minutes = int(body.min_notice_minutes)
  if (!inRange(min_notice_minutes, 0, 10080)) return { ok: false, error: 'Notice must be between 0 minutes and 7 days.' }
  const max_days_ahead = int(body.max_days_ahead)
  if (!inRange(max_days_ahead, 1, 90)) return { ok: false, error: 'People can book 1 to 90 days ahead.' }
  const currency = (str(body.currency) || 'USD').toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: 'Currency must be a 3-letter code such as GHS or USD.' }
  const reminder_hours = int(body.reminder_hours)
  if (!inRange(reminder_hours, 0, 168)) return { ok: false, error: 'Reminders can go 0 to 168 hours before.' }
  const reminder_template = str(body.reminder_template)
  if (reminder_template.length > 512 || (reminder_template && !/^[a-z0-9_]+$/.test(reminder_template))) {
    return { ok: false, error: 'The reminder template name uses lowercase letters, numbers and underscores.' }
  }
  const reminder_language = str(body.reminder_language) || 'en'
  if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(reminder_language)) return { ok: false, error: 'Template language looks like en or en_US.' }

  const deposit_kind = DEPOSIT_KINDS.find((k) => k === body.deposit_kind) ?? 'none'
  let deposit_percent = 0
  let deposit_fixed_minor = 0
  if (deposit_kind === 'percent') {
    deposit_percent = int(body.deposit_percent)
    if (!inRange(deposit_percent, 1, 100)) return { ok: false, error: 'The deposit must be 1 to 100 percent of the price.' }
  }
  if (deposit_kind === 'fixed') {
    const m = toMinorUnits(body.deposit_fixed)
    if (m === null || m <= 0) return { ok: false, error: 'Enter the deposit amount, like 20 or 20.50.' }
    deposit_fixed_minor = m
  }
  const deposit_hold_minutes = body.deposit_hold_minutes === undefined ? 30 : int(body.deposit_hold_minutes)
  if (!inRange(deposit_hold_minutes, 10, 1440)) return { ok: false, error: 'Hold a time for 10 to 1440 minutes while the customer pays.' }

  return {
    ok: true,
    value: {
      is_enabled: body.is_enabled === true,
      business_name,
      welcome_text,
      trigger_keywords,
      timezone,
      opening_hours,
      slot_step_minutes,
      capacity,
      min_notice_minutes,
      max_days_ahead,
      auto_confirm: body.auto_confirm !== false,
      currency,
      reminder_hours,
      reminder_template,
      reminder_language,
      deposit_kind,
      deposit_percent,
      deposit_fixed_minor,
      deposit_hold_minutes,
    },
  }
}

export interface ServiceInput {
  name: string
  description: string
  duration_minutes: number
  price_minor: number | null
  is_active: boolean
  sort_order: number
}

export function parseService(body: Record<string, unknown>, partial = false): Result<Partial<ServiceInput>> {
  const out: Partial<ServiceInput> = {}
  if (!partial || 'name' in body) {
    const name = str(body.name)
    if (!name || name.length > 60) return { ok: false, error: 'Enter the service name (up to 60 characters).' }
    out.name = name
  }
  if (!partial || 'description' in body) {
    const description = str(body.description)
    if (description.length > 200) return { ok: false, error: 'The description can be 200 characters at most.' }
    out.description = description
  }
  if (!partial || 'duration_minutes' in body) {
    const d = int(body.duration_minutes)
    if (!inRange(d, 5, 480)) return { ok: false, error: 'Length must be 5 to 480 minutes.' }
    out.duration_minutes = d
  }
  if (!partial || 'price' in body) {
    const raw = body.price
    if (raw === null || raw === undefined || str(raw) === '') out.price_minor = null
    else if (str(raw) === '0' || raw === 0) out.price_minor = 0
    else {
      const m = toMinorUnits(raw)
      if (m === null) return { ok: false, error: 'Enter the price like 25 or 25.50, or leave it empty.' }
      out.price_minor = m
    }
  }
  if (!partial || 'is_active' in body) out.is_active = body.is_active !== false
  if ('sort_order' in body) {
    const s = int(body.sort_order)
    if (!inRange(s, 0, 10000)) return { ok: false, error: 'Order must be a whole number.' }
    out.sort_order = s
  } else if (!partial) out.sort_order = 0
  return { ok: true, value: out }
}

const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface StaffInput {
  name: string
  work_days: string[]
  service_ids: string[]
  is_active: boolean
  sort_order: number
}

/** A person or room that takes appointments. */
export function parseStaff(body: Record<string, unknown>, partial = false): Result<Partial<StaffInput>> {
  const out: Partial<StaffInput> = {}
  if (!partial || 'name' in body) {
    const name = str(body.name)
    if (!name || name.length > 40) return { ok: false, error: 'Enter a name (up to 40 characters).' }
    out.name = name
  }
  if (!partial || 'work_days' in body) {
    const raw = Array.isArray(body.work_days) ? body.work_days : []
    const days = DAY_KEYS.filter((d) => raw.includes(d))
    if (!days.length) return { ok: false, error: 'Choose at least one day they take bookings.' }
    out.work_days = [...days]
  }
  if (!partial || 'service_ids' in body) {
    const raw = Array.isArray(body.service_ids) ? body.service_ids : []
    if (raw.some((v) => typeof v !== 'string' || !UUID_RE.test(v))) return { ok: false, error: 'Choose services from the list.' }
    out.service_ids = [...new Set(raw as string[])].slice(0, 100)
  }
  if (!partial || 'is_active' in body) out.is_active = body.is_active !== false
  if ('sort_order' in body) {
    const s = int(body.sort_order)
    if (!inRange(s, 0, 10000)) return { ok: false, error: 'Order must be a whole number.' }
    out.sort_order = s
  } else if (!partial) out.sort_order = 0
  return { ok: true, value: out }
}
