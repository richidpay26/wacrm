/**
 * What the team does with bookings from the schedule screen, and the
 * reminder sweep. Customer messages are best effort: a booking still
 * changes when WhatsApp refuses the message (usually because the
 * customer's 24-hour reply window has closed), and the caller is told.
 */
import { accountBotsAllowed } from '@/lib/platform/subscription'
import { engineSendText } from '@/lib/flows/meta-send'
import { engineSendTemplate } from '@/lib/automations/meta-send'
import { isValidTimeZone } from '@/lib/ordering/hours'
import { bookingRef, eligibleStaff, loadStaff, openingWord } from './chat'
import { whenLabel } from './slots'
import type { BookingSettings } from './validate'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export type BookingAction = 'confirm' | 'cancel' | 'complete' | 'no_show'
export const BOOKING_ACTIONS: BookingAction[] = ['confirm', 'cancel', 'complete', 'no_show']

const FROM: Record<BookingAction, string[]> = {
  confirm: ['pending', 'awaiting_deposit'],
  cancel: ['pending', 'confirmed', 'awaiting_deposit'],
  complete: ['pending', 'confirmed', 'no_show'],
  no_show: ['pending', 'confirmed', 'completed'],
}
const TO: Record<BookingAction, string> = {
  confirm: 'confirmed',
  cancel: 'cancelled',
  complete: 'completed',
  no_show: 'no_show',
}

export class BookingError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message)
  }
}

const WINDOW_MS = 24 * 3600_000

interface Row {
  id: string
  booking_number: number
  contact_id: string | null
  conversation_id: string | null
  service_name: string
  starts_at: string
  status: string
  customer_name: string
}

async function settingsFor(db: Db, accountId: string): Promise<BookingSettings | null> {
  const { data } = await db.from('booking_settings').select('*').eq('account_id', accountId).maybeSingle()
  return (data as BookingSettings | null) ?? null
}

const tzOf = (s: BookingSettings | null) => (s && isValidTimeZone(s.timezone) ? s.timezone : 'UTC')

/** The latest conversation with this contact, for bookings made by the team. */
async function conversationFor(db: Db, accountId: string, row: Row): Promise<string | null> {
  if (row.conversation_id) return row.conversation_id
  if (!row.contact_id) return null
  const { data } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', row.contact_id)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return (data?.id as string | undefined) ?? null
}

export function customerText(action: BookingAction, row: Pick<Row, 'booking_number' | 'service_name' | 'starts_at'>, tz: string, word: string): string | null {
  const ref = bookingRef(row.booking_number)
  const when = whenLabel(row.starts_at, tz)
  if (action === 'confirm') return `✅ Your booking ${ref} is confirmed: ${row.service_name}, ${when}. See you then!`
  if (action === 'cancel') {
    return `Sorry, your booking ${ref} for ${row.service_name} on ${when} has been cancelled. Send "${word}" to choose another time, or reply here.`
  }
  return null
}

export async function applyBookingAction(
  db: Db,
  a: { accountId: string; bookingId: string; action: BookingAction; actorUserId: string },
): Promise<{ id: string; status: string; warning?: string }> {
  const { data: row } = await db
    .from('bookings')
    .select('id, booking_number, contact_id, conversation_id, service_name, starts_at, status, customer_name')
    .eq('id', a.bookingId)
    .eq('account_id', a.accountId)
    .maybeSingle()
  if (!row) throw new BookingError('Booking not found.', 404)
  if (!FROM[a.action].includes(row.status)) throw new BookingError('This booking has already moved on. Refresh to see it.', 409)

  const patch: Record<string, unknown> = { status: TO[a.action], hold_expires_at: null }
  if (a.action === 'cancel') patch.cancelled_by = 'staff'
  const { data: moved, error } = await db
    .from('bookings')
    .update(patch)
    .eq('id', row.id)
    .eq('account_id', a.accountId)
    .eq('status', row.status)
    .select('id')
  if (error) throw error
  if (!moved?.length) throw new BookingError('This booking has already moved on. Refresh to see it.', 409)

  const result: { id: string; status: string; warning?: string } = { id: row.id, status: TO[a.action] }
  const settings = await settingsFor(db, a.accountId)
  const text = customerText(a.action, row, tzOf(settings), openingWord(settings ?? { trigger_keywords: ['book'] }))
  const conversationId = text ? await conversationFor(db, a.accountId, row) : null
  if (text && row.contact_id && conversationId) {
    try {
      await engineSendText({ accountId: a.accountId, userId: a.actorUserId, conversationId, contactId: row.contact_id, text })
    } catch (err) {
      console.warn('[bookings] customer update not sent:', err instanceof Error ? err.message : err)
      result.warning = "The booking changed, but the customer wasn't messaged. Their 24-hour reply window may have closed."
    }
  } else if (text) {
    result.warning = 'The booking changed. This customer has no WhatsApp chat, so they were not messaged.'
  }
  return result
}

/** Digits only, for matching a typed phone number to a contact. */
export function phoneDigits(v: string): string {
  return v.replace(/\D/g, '')
}

/**
 * A booking the team adds (a phone call, a walk-in). Uses the same lock
 * and capacity as the WhatsApp chat, but not the opening hours or the
 * notice: the team may book outside them on purpose.
 */
export async function createStaffBooking(
  db: Db,
  a: { accountId: string; serviceId: string; startsAt: Date; name: string; phone: string; note: string; staffId?: string | null },
): Promise<{ id: string; booking_number: number }> {
  const { data: service } = await db
    .from('booking_services')
    .select('id, name, duration_minutes')
    .eq('id', a.serviceId)
    .eq('account_id', a.accountId)
    .maybeSingle()
  if (!service) throw new BookingError('Choose a service.')
  const settings = await settingsFor(db, a.accountId)

  let contactId: string | null = null
  const digits = phoneDigits(a.phone)
  if (digits.length >= 7) {
    const { data: contacts } = await db
      .from('contacts')
      .select('id, phone')
      .eq('account_id', a.accountId)
      .ilike('phone', `%${digits.slice(-9)}%`)
      .limit(5)
    const match = ((contacts ?? []) as { id: string; phone: string }[]).find((c) => phoneDigits(c.phone).endsWith(digits.slice(-9)))
    contactId = match?.id ?? null
  }

  // With staff, book the chosen person (or the first free one who does the service).
  const people = await loadStaff(db, a.accountId)
  const eligible = eligibleStaff(people, service.id)
  if (a.staffId && !eligible.includes(a.staffId)) throw new BookingError('Choose someone who does this service.')
  const common = {
    p_account_id: a.accountId,
    p_contact_id: contactId,
    p_conversation_id: null,
    p_service_id: service.id,
    p_service_name: String(service.name).slice(0, 60),
    p_duration: service.duration_minutes,
    p_starts_at: a.startsAt.toISOString(),
    p_status: 'confirmed',
    p_customer_name: a.name,
    p_customer_phone: a.phone,
    p_note: a.note,
    p_source: 'staff',
  }
  const { data: id, error } = eligible.length
    ? await db.rpc('book_staff_slot', {
        ...common,
        p_staff_ids: a.staffId ? [a.staffId] : eligible,
        p_deposit_minor: 0,
        p_hold_minutes: null,
      })
    : await db.rpc('book_slot', { ...common, p_capacity: settings?.capacity ?? 1 })
  if (error) throw error
  if (!id) throw new BookingError('That time is already full.', 409)
  const { data: row } = await db.from('bookings').select('booking_number').eq('id', id).maybeSingle()
  return { id, booking_number: Number(row?.booking_number ?? 0) }
}

export function reminderText(row: Pick<Row, 'booking_number' | 'service_name' | 'starts_at'>, tz: string): string {
  return `⏰ Reminder: ${row.service_name}, ${whenLabel(row.starts_at, tz)} (reference ${bookingRef(row.booking_number)}). Reply here if you need to change it.`
}

/**
 * Send reminders that are due. Inside the 24-hour reply window a plain
 * message goes out; outside it only an approved template can, so the
 * account's reminder template is used when set, and the reminder is
 * marked skipped when it is not. Each booking is claimed before sending,
 * so overlapping runs never send twice.
 */
export async function sendDueReminders(db: Db, now = new Date()): Promise<{ sent: number; skipped: number; failed: number }> {
  const out = { sent: 0, skipped: 0, failed: 0 }
  const { data: accounts } = await db
    .from('booking_settings')
    .select('*')
    .eq('is_enabled', true)
    .gt('reminder_hours', 0)
  for (const s of (accounts ?? []) as (BookingSettings & { account_id: string })[]) {
    // Trial or subscription over: no reminders (they stay unsent, not failed).
    if (!(await accountBotsAllowed(db, s.account_id))) continue
    const until = new Date(now.getTime() + s.reminder_hours * 3600_000)
    const { data: due } = await db
      .from('bookings')
      .select('id, booking_number, contact_id, conversation_id, service_name, starts_at, status, customer_name')
      .eq('account_id', s.account_id)
      .in('status', ['pending', 'confirmed'])
      .is('reminder_status', null)
      .gt('starts_at', now.toISOString())
      .lte('starts_at', until.toISOString())
      .limit(200)
    if (!due?.length) continue
    const { data: cfg } = await db.from('whatsapp_config').select('user_id').eq('account_id', s.account_id).maybeSingle()
    const tz = tzOf(s)
    for (const row of due as Row[]) {
      const { data: claimed } = await db
        .from('bookings')
        .update({ reminder_status: 'skipped', reminder_at: now.toISOString() })
        .eq('id', row.id)
        .is('reminder_status', null)
        .select('id')
      if (!claimed?.length) continue
      const conversationId = await conversationFor(db, s.account_id, row)
      if (!cfg?.user_id || !row.contact_id || !conversationId) {
        out.skipped++
        continue
      }
      const { data: conv } = await db.from('conversations').select('last_inbound_at').eq('id', conversationId).maybeSingle()
      const lastInbound = conv?.last_inbound_at ? Date.parse(conv.last_inbound_at) : 0
      const inWindow = now.getTime() - lastInbound < WINDOW_MS - 5 * 60_000
      const target = { accountId: s.account_id, userId: cfg.user_id, conversationId, contactId: row.contact_id }
      try {
        if (inWindow) {
          await engineSendText({ ...target, text: reminderText(row, tz) })
        } else if (s.reminder_template) {
          await engineSendTemplate({
            ...target,
            templateName: s.reminder_template,
            language: s.reminder_language || 'en',
            params: [row.customer_name || 'there', row.service_name, whenLabel(row.starts_at, tz)],
          })
        } else {
          out.skipped++
          continue
        }
        await db.from('bookings').update({ reminder_status: 'sent' }).eq('id', row.id)
        out.sent++
      } catch (err) {
        console.warn('[bookings] reminder not sent:', err instanceof Error ? err.message : err)
        await db.from('bookings').update({ reminder_status: 'failed' }).eq('id', row.id)
        out.failed++
      }
    }
  }
  return out
}
