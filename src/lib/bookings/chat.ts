/**
 * WhatsApp appointment booking.
 *
 * Runs after ordering and before Flows in the webhook. When the account
 * has booking switched on it owns:
 *   - every interactive tap whose reply id starts with "bk:"
 *   - a message that is exactly one of the opening words ("book")
 * Anything else is left for Flows, automations, the AI agent and the team.
 *
 * Free times are worked out from the account's hours and bookings every
 * time (src/lib/bookings/slots.ts), and the database function book_slot
 * checks once more under a lock, so a time can never be double booked.
 */
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { engineSendInteractiveButtons, engineSendInteractiveList, engineSendText } from '@/lib/flows/meta-send'
import type { ParsedInbound } from '@/lib/flows/types'
import { INTERACTIVE_LIMITS } from '@/lib/whatsapp/meta-api'
import { formatMinor } from '@/lib/payments/format'
import { clip, matchesKeyword } from '@/lib/ordering/logic'
import { isValidTimeZone, localDate, startOfLocalDay, addDays } from '@/lib/ordering/hours'
import {
  dayLabel,
  freeDays,
  freeSlots,
  staffFreeDays,
  staffFreeSlots,
  timeLabel,
  whenLabel,
  type SlotRules,
  type StaffBusy,
  type StaffRule,
} from './slots'
import { WEEKDAYS, type Weekday } from '@/lib/ordering/hours'
import { readHours, type BookingSettings } from './validate'
import { depositFor } from './deposit'
import { createOrderPaymentLink, onlinePaymentAvailable } from '@/lib/ordering/payment'
import { loadPaymentOptions, transferAvailable, transferText } from '@/lib/payments/options'

export const BOOKING_PREFIX = 'bk:'
/** WhatsApp shows at most 10 rows in a list (INTERACTIVE_LIMITS.maxListRowsTotal). */
const ROWS = 10
const YMD = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Db = ReturnType<typeof supabaseAdmin>

export interface BookingDispatchInput {
  accountId: string
  /** Sender-of-record for bot messages (the WhatsApp config owner). */
  userId: string
  contactId: string
  conversationId: string
  message: ParsedInbound
}

interface Ctx extends BookingDispatchInput {
  db: Db
  settings: BookingSettings
  rules: SlotRules
}

interface ServiceRow {
  id: string
  name: string
  description: string
  duration_minutes: number
  price_minor: number | null
}

interface ChatRow {
  service_id: string | null
  day: string | null
  starts_at: string | null
  /** A staff id, 'any', or null when not asked. */
  staff_pick?: string | null
}

export interface StaffRow {
  id: string
  name: string
  work_days: string[]
  service_ids: string[]
}

/** Who may do this service: everyone without a service list, or listed for it. */
export function eligibleStaff(staff: readonly StaffRow[], serviceId: string): string[] {
  return staff.filter((s) => !s.service_ids?.length || s.service_ids.includes(serviceId)).map((s) => s.id)
}

export function staffRules(staff: readonly StaffRow[]): StaffRule[] {
  return staff.map((s) => ({
    id: s.id,
    name: s.name,
    days: (s.work_days ?? []).filter((d): d is Weekday => (WEEKDAYS as readonly string[]).includes(d)),
  }))
}

export async function loadStaff(db: Db, accountId: string): Promise<StaffRow[]> {
  const { data, error } = await db
    .from('booking_staff')
    .select('id, name, work_days, service_ids')
    .eq('account_id', accountId)
    .eq('is_active', true)
    .order('sort_order')
    .order('name')
  if (error) throw error
  return (data ?? []) as StaffRow[]
}

/** How times are found for one service: shared capacity, or per person. */
interface Avail {
  staff: StaffRow[]
  eligible: string[]
  pick: string | null
}

export interface BookingRow {
  id: string
  booking_number: number
  service_name: string
  starts_at: string
  ends_at: string
  status: 'pending' | 'confirmed' | 'cancelled' | 'completed' | 'no_show' | 'awaiting_deposit' | 'expired'
  hold_expires_at: string | null
  payment_request_id: string | null
  staff_name?: string
  deposit_minor?: number
  deposit_method?: DepositMethod | null
}

export type DepositMethod = 'card' | 'transfer'

const BOOKING_COLUMNS =
  'id, booking_number, service_name, starts_at, ends_at, status, hold_expires_at, payment_request_id, staff_name, deposit_minor, deposit_method'

/** Still the customer's: pending, confirmed, or a deposit hold that has not run out. */
export function isLive(b: Pick<BookingRow, 'status' | 'hold_expires_at'>, now = Date.now()): boolean {
  if (b.status === 'pending' || b.status === 'confirmed') return true
  return b.status === 'awaiting_deposit' && !!b.hold_expires_at && Date.parse(b.hold_expires_at) > now
}

export function slotRules(s: BookingSettings): SlotRules {
  return {
    hours: readHours(s.opening_hours),
    tz: isValidTimeZone(s.timezone) ? s.timezone : 'UTC',
    step: s.slot_step_minutes,
    capacity: s.capacity,
    minNoticeMinutes: s.min_notice_minutes,
    maxDaysAhead: s.max_days_ahead,
  }
}

export const bookingRef = (n: number) => `B${n}`

/** The word to send to come back: the first opening word. */
export function openingWord(s: Pick<BookingSettings, 'trigger_keywords'>): string {
  return s.trigger_keywords.find((k) => k.trim())?.trim() ?? 'book'
}

/** Never throws: a failure here must not stop the rest of the webhook. */
export async function dispatchInboundToBookings(input: BookingDispatchInput): Promise<{ consumed: boolean }> {
  try {
    const db = supabaseAdmin()
    const { data } = await db.from('booking_settings').select('*').eq('account_id', input.accountId).maybeSingle()
    const settings = data as BookingSettings | null
    if (!settings?.is_enabled) return { consumed: false }
    const ctx: Ctx = { ...input, db, settings, rules: slotRules(settings) }

    if (input.message.kind === 'interactive_reply') {
      const id = input.message.reply_id
      if (!id.startsWith(BOOKING_PREFIX)) return { consumed: false }
      await guarded(ctx, () => handleTap(ctx, id.slice(BOOKING_PREFIX.length)))
      return { consumed: true }
    }
    if (matchesKeyword(input.message.text, settings.trigger_keywords)) {
      await guarded(ctx, () => sendWelcome(ctx))
      return { consumed: true }
    }
    return { consumed: false }
  } catch (err) {
    console.error('[bookings] dispatch failed:', err)
    return { consumed: false }
  }
}

async function guarded(ctx: Ctx, run: () => Promise<unknown>): Promise<void> {
  try {
    await run()
  } catch (err) {
    console.error('[bookings] step failed:', err)
    try {
      await say(ctx, 'Sorry, something went wrong with your booking. Someone from our team will help you here shortly.')
      await markHandoff(ctx)
    } catch (sendErr) {
      console.error('[bookings] could not tell the customer:', sendErr)
    }
  }
}

async function handleTap(ctx: Ctx, tap: string): Promise<void> {
  const [action, ...rest] = tap.split(':')
  const arg = rest.join(':')
  switch (action) {
    case 'book':
      return sendServices(ctx, 0)
    case 'svcp':
      return sendServices(ctx, Number(arg) || 0)
    case 'svc':
      return chooseService(ctx, arg)
    case 'days':
      return sendDays(ctx, Number(arg) || 0)
    case 'day': {
      const [day, offset] = arg.split(':')
      return chooseDay(ctx, day, Number(offset) || 0)
    }
    case 'slot':
      return chooseSlot(ctx, Number(arg))
    case 'ok':
      return confirmBooking(ctx, arg === 'transfer' ? 'transfer' : arg === 'card' ? 'card' : null)
    case 'stf':
      return chooseStaff(ctx, arg)
    case 'pay':
      return resendPayLink(ctx, arg)
    case 'stop':
      await ctx.db.from('booking_chats').delete().eq('account_id', ctx.accountId).eq('contact_id', ctx.contactId)
      return say(ctx, `No problem. Send "${openingWord(ctx.settings)}" any time to start again.`)
    case 'mine':
      return sendMine(ctx)
    case 'view':
      return sendBooking(ctx, arg)
    case 'cx':
      return askCancel(ctx, arg)
    case 'cxy':
      return cancelBooking(ctx, arg)
    case 'keep':
      return say(ctx, 'Great, see you then! 👋')
    case 'team':
      await say(ctx, 'Sure! Someone from our team will reply here shortly. 🙋')
      return markHandoff(ctx)
    default:
      return sendWelcome(ctx)
  }
}

// ------------------------------------------------------------------
// Steps
// ------------------------------------------------------------------

async function sendWelcome(ctx: Ctx): Promise<void> {
  const name = ctx.settings.business_name.trim()
  const body =
    ctx.settings.welcome_text.trim() ||
    (name ? `Welcome to ${name}! 📅 What would you like to do?` : 'Welcome! 📅 What would you like to do?')
  await buttons(ctx, body, [
    ['book', '📅 Book a time'],
    ['mine', '🗓️ My bookings'],
    ['team', '💬 Talk to us'],
  ])
}

async function activeServices(ctx: Ctx): Promise<ServiceRow[]> {
  const { data, error } = await ctx.db
    .from('booking_services')
    .select('id, name, description, duration_minutes, price_minor')
    .eq('account_id', ctx.accountId)
    .eq('is_active', true)
    .order('sort_order')
    .order('name')
  if (error) throw error
  return ((data ?? []) as ServiceRow[]).map((s) => ({ ...s, price_minor: s.price_minor === null ? null : Number(s.price_minor) }))
}

export function serviceLine(s: Pick<ServiceRow, 'duration_minutes' | 'price_minor'>, currency: string): string {
  const len = `${s.duration_minutes} min`
  return s.price_minor === null ? len : `${len}, ${s.price_minor === 0 ? 'free' : formatMinor(s.price_minor, currency)}`
}

async function sendServices(ctx: Ctx, page: number): Promise<void> {
  const services = await activeServices(ctx)
  if (!services.length) {
    await say(ctx, 'Online booking is not ready yet. Someone from our team will help you here shortly.')
    return markHandoff(ctx)
  }
  if (services.length === 1) return chooseService(ctx, services[0].id)
  const start = Math.max(0, page) * (ROWS - 1)
  const pageRows = services.slice(start, start + ROWS)
  const more = services.length > start + ROWS
  const shown = more ? pageRows.slice(0, ROWS - 1) : pageRows
  const rows = shown.map((s) => ({ id: `svc:${s.id}`, title: s.name, description: serviceLine(s, ctx.settings.currency) }))
  if (more) rows.push({ id: `svcp:${page + 1}`, title: 'More services', description: '' })
  await list(ctx, 'Which service would you like to book?', 'Choose a service', rows)
}

async function loadService(ctx: Ctx, id: string | null): Promise<ServiceRow | null> {
  if (!id || !UUID.test(id)) return null
  const { data } = await ctx.db
    .from('booking_services')
    .select('id, name, description, duration_minutes, price_minor')
    .eq('id', id)
    .eq('account_id', ctx.accountId)
    .eq('is_active', true)
    .maybeSingle()
  return (data as ServiceRow | null) ?? null
}

async function loadChat(ctx: Ctx): Promise<ChatRow | null> {
  const { data } = await ctx.db
    .from('booking_chats')
    .select('service_id, day, starts_at, staff_pick')
    .eq('account_id', ctx.accountId)
    .eq('contact_id', ctx.contactId)
    .maybeSingle()
  return (data as ChatRow | null) ?? null
}

async function saveChat(ctx: Ctx, patch: Partial<ChatRow>): Promise<void> {
  const { error } = await ctx.db
    .from('booking_chats')
    .upsert(
      { account_id: ctx.accountId, contact_id: ctx.contactId, updated_at: new Date().toISOString(), ...patch },
      { onConflict: 'account_id,contact_id' },
    )
  if (error) throw error
}

/** Pending, confirmed and still-held bookings from today to the last bookable day. */
export async function loadBusy(db: Db, accountId: string, rules: SlotRules, now: Date): Promise<StaffBusy[]> {
  const from = startOfLocalDay(localDate(now, rules.tz), rules.tz)
  const to = startOfLocalDay(addDays(localDate(now, rules.tz), rules.maxDaysAhead + 1), rules.tz)
  const { data, error } = await db
    .from('bookings')
    .select('starts_at, ends_at, status, hold_expires_at, staff_id')
    .eq('account_id', accountId)
    .in('status', ['pending', 'confirmed', 'awaiting_deposit'])
    .lt('starts_at', to.toISOString())
    .gt('ends_at', from.toISOString())
  if (error) throw error
  return ((data ?? []) as (StaffBusy & Pick<BookingRow, 'status' | 'hold_expires_at'>)[])
    .filter((b) => isLive(b, now.getTime()))
    .map((b) => ({ starts_at: b.starts_at, ends_at: b.ends_at, staff_id: b.staff_id ?? null }))
}

async function availFor(ctx: Ctx, service: ServiceRow, pick: string | null | undefined): Promise<Avail> {
  const staff = await loadStaff(ctx.db, ctx.accountId)
  const eligible = eligibleStaff(staff, service.id)
  const chosen = pick && pick !== 'any' && eligible.includes(pick) ? pick : eligible.length === 1 ? eligible[0] : null
  return { staff, eligible, pick: chosen }
}

async function daysFor(ctx: Ctx, service: ServiceRow, a: Avail, now: Date) {
  const busy = await loadBusy(ctx.db, ctx.accountId, ctx.rules, now)
  if (!a.eligible.length) return freeDays(ctx.rules, service.duration_minutes, busy, now)
  return staffFreeDays(ctx.rules, service.duration_minutes, staffRules(a.staff), a.eligible, busy, now, a.pick)
}

/** Free starts on a day, each with who can take it (empty without staff). */
async function timesFor(ctx: Ctx, service: ServiceRow, a: Avail, day: string, now: Date) {
  const busy = await loadBusy(ctx.db, ctx.accountId, ctx.rules, now)
  if (!a.eligible.length) return freeSlots(ctx.rules, day, service.duration_minutes, busy, now).map((start) => ({ start, staffIds: [] as string[] }))
  return staffFreeSlots(ctx.rules, day, service.duration_minutes, staffRules(a.staff), a.eligible, busy, now, a.pick)
}

async function timeAt(ctx: Ctx, service: ServiceRow, a: Avail, start: Date, now: Date) {
  const times = await timesFor(ctx, service, a, localDate(start, ctx.rules.tz), now)
  return times.find((t) => t.start.getTime() === start.getTime()) ?? null
}

async function chooseService(ctx: Ctx, id: string): Promise<void> {
  const service = await loadService(ctx, id)
  if (!service) return sendServices(ctx, 0)
  const chat = await loadChat(ctx)
  // "Another time" keeps the person already chosen for this service.
  const keep = chat?.service_id === service.id ? (chat.staff_pick ?? null) : null
  await saveChat(ctx, { service_id: service.id, day: null, starts_at: null, staff_pick: keep })
  const a = await availFor(ctx, service, keep)
  if (a.eligible.length > 1 && !keep) return askStaff(ctx, service, a)
  return showDays(ctx, service, 0)
}

async function askStaff(ctx: Ctx, service: ServiceRow, a: Avail): Promise<void> {
  const people = a.staff.filter((s) => a.eligible.includes(s.id)).slice(0, ROWS - 1)
  await list(ctx, `${service.name}. Who would you like to see?`, 'Choose', [
    { id: 'stf:any', title: 'Anyone available', description: 'The most free times' },
    ...people.map((s) => ({ id: `stf:${s.id}`, title: s.name, description: '' })),
  ])
}

async function chooseStaff(ctx: Ctx, pick: string): Promise<void> {
  const chat = await loadChat(ctx)
  const service = await loadService(ctx, chat?.service_id ?? null)
  if (!service) return sendServices(ctx, 0)
  const a = await availFor(ctx, service, pick)
  await saveChat(ctx, { service_id: service.id, day: null, starts_at: null, staff_pick: a.pick ?? 'any' })
  return showDays(ctx, service, 0, a)
}

function staffName(a: Avail, id: string | null | undefined): string | null {
  return a.staff.find((s) => s.id === id)?.name ?? null
}

async function sendDays(ctx: Ctx, offset: number): Promise<void> {
  const chat = await loadChat(ctx)
  const service = await loadService(ctx, chat?.service_id ?? null)
  if (!service) return sendServices(ctx, 0)
  return showDays(ctx, service, offset)
}

async function showDays(ctx: Ctx, service: ServiceRow, offset: number, given?: Avail): Promise<void> {
  const now = new Date()
  const a = given ?? (await availFor(ctx, service, (await loadChat(ctx))?.staff_pick))
  const days = await daysFor(ctx, service, a, now)
  const withWho = a.pick && a.eligible.length > 1 ? ` with ${staffName(a, a.pick)}` : ''
  if (!days.length) {
    return buttons(ctx, `Sorry, there are no free times for ${service.name}${withWho} in the next ${ctx.rules.maxDaysAhead} days.`, [
      ['book', '📅 Other service'],
      ['team', '💬 Talk to us'],
    ])
  }
  const page = days.slice(offset, offset + ROWS)
  const more = days.length > offset + ROWS
  const shown = more ? page.slice(0, ROWS - 1) : page
  const rows = shown.map((d) => ({
    id: `day:${d.day}`,
    title: dayLabel(d.day),
    description: d.count === 1 ? '1 time free' : `${d.count} times free`,
  }))
  if (more) rows.push({ id: `days:${offset + ROWS - 1}`, title: 'Later dates', description: '' })
  await list(ctx, `${service.name}${withWho} (${serviceLine(service, ctx.settings.currency)}). Which day suits you?`, 'Choose a day', rows)
}

async function chooseDay(ctx: Ctx, day: string, offset: number): Promise<void> {
  const chat = await loadChat(ctx)
  const service = await loadService(ctx, chat?.service_id ?? null)
  if (!service) return sendServices(ctx, 0)
  if (!YMD.test(day)) return showDays(ctx, service, 0)
  const now = new Date()
  const a = await availFor(ctx, service, chat?.staff_pick)
  const slots = await timesFor(ctx, service, a, day, now)
  if (!slots.length) {
    await say(ctx, `Sorry, ${dayLabel(day)} just filled up.`)
    return showDays(ctx, service, 0, a)
  }
  await saveChat(ctx, { service_id: service.id, day, starts_at: null })
  const page = slots.slice(offset, offset + ROWS)
  const more = slots.length > offset + ROWS
  const shown = more ? page.slice(0, ROWS - 1) : page
  const rows = shown.map((s) => ({
    id: `slot:${s.start.getTime()}`,
    title: timeLabel(s.start, ctx.rules.tz),
    description: !a.pick && s.staffIds.length ? s.staffIds.map((id) => staffName(a, id)).filter(Boolean).join(', ') : '',
  }))
  if (more) rows.push({ id: `day:${day}:${offset + ROWS - 1}`, title: 'Later times', description: '' })
  await list(ctx, `Free times on ${dayLabel(day)}. Which one would you like?`, 'Choose a time', rows)
}

async function contactDetails(ctx: Ctx): Promise<{ name: string; phone: string }> {
  const { data } = await ctx.db
    .from('contacts')
    .select('name, phone')
    .eq('id', ctx.contactId)
    .eq('account_id', ctx.accountId)
    .maybeSingle()
  return { name: String(data?.name ?? '').trim().slice(0, 120), phone: String(data?.phone ?? '').slice(0, 32) }
}

async function chooseSlot(ctx: Ctx, ms: number): Promise<void> {
  const chat = await loadChat(ctx)
  const service = await loadService(ctx, chat?.service_id ?? null)
  if (!service) return sendServices(ctx, 0)
  if (!Number.isFinite(ms)) return showDays(ctx, service, 0)
  const start = new Date(ms)
  const now = new Date()
  const a = await availFor(ctx, service, chat?.staff_pick)
  const free = await timeAt(ctx, service, a, start, now)
  if (!free) {
    await say(ctx, 'Sorry, that time is no longer free.')
    return showDays(ctx, service, 0, a)
  }
  await saveChat(ctx, { service_id: service.id, day: localDate(start, ctx.rules.tz), starts_at: start.toISOString() })
  const { name } = await contactDetails(ctx)
  const lines = [service.name, whenLabel(start, ctx.rules.tz), serviceLine(service, ctx.settings.currency)]
  const who = a.pick ? staffName(a, a.pick) : free.staffIds.length === 1 ? staffName(a, free.staffIds[0]) : null
  if (who) lines.push(`With ${who}`)
  if (name) lines.push(`For ${name}`)
  const deposit = await depositDue(ctx, service)
  if (deposit > 0) lines.push(`Deposit to confirm: ${formatMinor(deposit, ctx.settings.currency)}`)
  const ways = deposit > 0 ? await depositWays(ctx) : { card: false, transfer: false }
  if (ways.card && ways.transfer) {
    // Three buttons at most: the two ways to pay and another time.
    await buttons(ctx, `Please check your booking:\n\n${lines.join('\n')}\n\nHow would you like to pay the deposit?`, [
      ['ok:card', '💳 Book, pay by card'],
      ['ok:transfer', '🏦 Book, transfer'],
      [`svc:${service.id}`, '🕑 Another time'],
    ])
    return
  }
  const okId = deposit > 0 ? (ways.transfer ? 'ok:transfer' : 'ok:card') : 'ok'
  await buttons(ctx, `Please check your booking:\n\n${lines.join('\n')}\n\nShall I book it?`, [
    [okId, deposit > 0 ? '✅ Book and pay' : '✅ Book it'],
    [`svc:${service.id}`, '🕑 Another time'],
    ['stop', '✖️ Cancel'],
  ])
}

async function confirmBooking(ctx: Ctx, picked: DepositMethod | null): Promise<void> {
  const chat = await loadChat(ctx)
  const service = await loadService(ctx, chat?.service_id ?? null)
  if (!service || !chat?.starts_at) return sendServices(ctx, 0)
  const start = new Date(chat.starts_at)
  const now = new Date()
  const a = await availFor(ctx, service, chat.staff_pick)
  const free = await timeAt(ctx, service, a, start, now)
  if (!free) {
    await say(ctx, 'Sorry, that time was just taken.')
    return showDays(ctx, service, 0, a)
  }
  const who = await contactDetails(ctx)
  const deposit = await depositDue(ctx, service)
  const status = deposit > 0 ? 'awaiting_deposit' : ctx.settings.auto_confirm ? 'confirmed' : 'pending'
  const common = {
    p_account_id: ctx.accountId,
    p_contact_id: ctx.contactId,
    p_conversation_id: ctx.conversationId,
    p_service_id: service.id,
    p_service_name: service.name.slice(0, 60),
    p_duration: service.duration_minutes,
    p_starts_at: start.toISOString(),
    p_status: status,
    p_customer_name: who.name,
    p_customer_phone: who.phone,
    p_note: '',
    p_source: 'whatsapp',
    p_deposit_minor: deposit,
    p_hold_minutes: ctx.settings.deposit_hold_minutes ?? 30,
  }
  const { data: id, error } = a.eligible.length
    ? await ctx.db.rpc('book_staff_slot', { ...common, p_staff_ids: free.staffIds })
    : await ctx.db.rpc('book_slot', { ...common, p_capacity: ctx.rules.capacity })
  if (error) throw error
  if (!id) {
    await say(ctx, 'Sorry, that time was just taken.')
    return showDays(ctx, service, 0)
  }
  await ctx.db.from('booking_chats').delete().eq('account_id', ctx.accountId).eq('contact_id', ctx.contactId)
  const { data: row } = await ctx.db.from('bookings').select('booking_number, staff_name').eq('id', id).maybeSingle()
  const ref = bookingRef(Number(row?.booking_number ?? 0))
  const withWho = row?.staff_name ? ` with ${row.staff_name}` : ''
  const when = whenLabel(start, ctx.rules.tz) + withWho
  const word = openingWord(ctx.settings)
  if (status === 'awaiting_deposit') {
    const ways = await depositWays(ctx)
    const method: DepositMethod =
      picked === 'transfer' && ways.transfer ? 'transfer' : picked === 'card' && ways.card ? 'card' : ways.card ? 'card' : 'transfer'
    await ctx.db.from('bookings').update({ deposit_method: method }).eq('id', id)
    return askForDeposit(ctx, { id: id as string, ref, when, service, deposit, method, staffSendsCard: ways.staffSendsCard, details: ways.details })
  }
  await say(
    ctx,
    status === 'confirmed'
      ? `✅ You're booked!\n\n${service.name}\n${when}\nReference ${ref}\n\nSend "${word}" any time to see or cancel your booking.`
      : `📨 Thanks! We have your request for ${service.name} on ${when} (reference ${ref}). We'll confirm it here shortly.`,
  )
}

async function upcoming(ctx: Ctx): Promise<BookingRow[]> {
  const { data, error } = await ctx.db
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('account_id', ctx.accountId)
    .eq('contact_id', ctx.contactId)
    .in('status', ['pending', 'confirmed', 'awaiting_deposit'])
    .gte('starts_at', new Date().toISOString())
    .order('starts_at')
    .limit(ROWS)
  if (error) throw error
  return ((data ?? []) as BookingRow[]).filter((b) => isLive(b))
}

async function sendMine(ctx: Ctx): Promise<void> {
  const rows = await upcoming(ctx)
  if (!rows.length) {
    return buttons(ctx, 'You have no upcoming bookings.', [
      ['book', '📅 Book a time'],
      ['team', '💬 Talk to us'],
    ])
  }
  if (rows.length === 1) return sendBooking(ctx, rows[0].id)
  await list(
    ctx,
    'Your upcoming bookings. Choose one to see or cancel it.',
    'My bookings',
    rows.map((b) => ({
      id: `view:${b.id}`,
      title: whenLabel(b.starts_at, ctx.rules.tz),
      description: `${b.service_name}${STATE_NOTE[b.status] ?? ''}`,
    })),
  )
}

async function ownBooking(ctx: Ctx, id: string): Promise<BookingRow | null> {
  if (!UUID.test(id)) return null
  const { data } = await ctx.db
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('id', id)
    .eq('account_id', ctx.accountId)
    .eq('contact_id', ctx.contactId)
    .maybeSingle()
  return (data as BookingRow | null) ?? null
}

async function sendBooking(ctx: Ctx, id: string): Promise<void> {
  const b = await ownBooking(ctx, id)
  if (!b || !isLive(b)) return sendMine(ctx)
  const state =
    b.status === 'pending' ? 'Waiting for confirmation' : b.status === 'awaiting_deposit' ? 'Waiting for your deposit' : 'Confirmed'
  const opts: [string, string][] = [
    [`cx:${b.id}`, '✖️ Cancel booking'],
    ['keep', '👍 Keep it'],
  ]
  if (b.status === 'awaiting_deposit') opts.unshift([`pay:${b.id}`, '💳 Pay deposit'])
  await buttons(
    ctx,
    `${b.service_name}${b.staff_name ? ` with ${b.staff_name}` : ''}\n${whenLabel(b.starts_at, ctx.rules.tz)}\nReference ${bookingRef(b.booking_number)}\n${state}`,
    opts,
  )
}

async function askCancel(ctx: Ctx, id: string): Promise<void> {
  const b = await ownBooking(ctx, id)
  if (!b || !isLive(b)) return sendMine(ctx)
  await buttons(ctx, `Cancel ${b.service_name} on ${whenLabel(b.starts_at, ctx.rules.tz)}?`, [
    [`cxy:${b.id}`, 'Yes, cancel it'],
    ['keep', '👍 Keep it'],
  ])
}

async function cancelBooking(ctx: Ctx, id: string): Promise<void> {
  const b = await ownBooking(ctx, id)
  if (!b || !isLive(b)) return sendMine(ctx)
  const { data, error } = await ctx.db
    .from('bookings')
    .update({ status: 'cancelled', cancelled_by: 'customer', hold_expires_at: null })
    .eq('id', b.id)
    .eq('account_id', ctx.accountId)
    .in('status', ['pending', 'confirmed', 'awaiting_deposit'])
    .select('id')
  if (error) throw error
  if (!data?.length) return sendMine(ctx)
  await say(
    ctx,
    `Your booking ${bookingRef(b.booking_number)} on ${whenLabel(b.starts_at, ctx.rules.tz)} is cancelled. Send "${openingWord(ctx.settings)}" to book another time.`,
  )
}

// ------------------------------------------------------------------
// Deposits
// ------------------------------------------------------------------

const STATE_NOTE: Partial<Record<BookingRow['status'], string>> = {
  pending: ', waiting for confirmation',
  awaiting_deposit: ', waiting for your deposit',
}

/** The deposit this service needs, or 0 when none is asked or online payment is off. */
async function depositDue(ctx: Ctx, service: ServiceRow): Promise<number> {
  const amount = depositFor(ctx.settings, service.price_minor === null ? null : Number(service.price_minor))
  if (amount <= 0) return 0
  const ways = await depositWays(ctx)
  return ways.card || ways.transfer ? amount : 0
}

/** How a deposit can be paid: card through the gateway, bank transfer, or both. */
async function depositWays(
  ctx: Ctx,
): Promise<{ card: boolean; transfer: boolean; staffSendsCard: boolean; details: string }> {
  const options = await loadPaymentOptions(ctx.db, ctx.accountId)
  return {
    card: await onlinePaymentAvailable(ctx.db, ctx.accountId, ctx.settings.currency),
    transfer: transferAvailable(options),
    staffSendsCard: options.card_link_by_staff,
    details: options.transfer_details,
  }
}

async function askForDeposit(
  ctx: Ctx,
  b: {
    id: string
    ref: string
    when: string
    service: ServiceRow
    deposit: number
    method: DepositMethod
    staffSendsCard: boolean
    details: string
  },
): Promise<void> {
  const hold = ctx.settings.deposit_hold_minutes ?? 30
  const amount = formatMinor(b.deposit, ctx.settings.currency)
  const held = `⏳ ${b.service.name}\n${b.when}\nReference ${b.ref}\n\nWe're holding this time for you for ${holdLabel(hold)}.`
  if (b.method === 'transfer') {
    await say(
      ctx,
      `${held}\n\n${transferText({
        details: b.details,
        amount,
        reference: b.ref,
        what: 'Your booking is confirmed as soon as we see the deposit.',
      })}`,
    )
    return
  }
  if (b.staffSendsCard) {
    await say(ctx, `${held}\n\n💳 We'll send you a secure card link here shortly to pay the deposit of ${amount}.`)
    return
  }
  const link = await createOrderPaymentLink(ctx.db, {
    accountId: ctx.accountId,
    contactId: ctx.contactId,
    conversationId: ctx.conversationId,
    createdBy: ctx.userId,
    amountMinor: b.deposit,
    currency: ctx.settings.currency,
    description: `Deposit for ${b.service.name.slice(0, 60)}, ${b.when} (${b.ref})`,
    source: 'wacrm-booking',
  })
  if (!link) {
    // Keep the time, and let the team take the deposit another way.
    await ctx.db
      .from('bookings')
      .update({ status: 'pending', hold_expires_at: null })
      .eq('id', b.id)
      .eq('status', 'awaiting_deposit')
    await say(
      ctx,
      `📨 We have your request for ${b.service.name} on ${b.when} (reference ${b.ref}). Online payment isn't working right now, so someone from our team will confirm it and the deposit with you here.`,
    )
    return markHandoff(ctx)
  }
  await ctx.db.from('bookings').update({ payment_request_id: link.id }).eq('id', b.id)
  await say(ctx, `${held} Pay the deposit of ${amount} here to confirm it:\n${link.url}`)
}

export function holdLabel(minutes: number): string {
  if (minutes % 60 === 0) return minutes === 60 ? '1 hour' : `${minutes / 60} hours`
  return `${minutes} minutes`
}

async function resendPayLink(ctx: Ctx, id: string): Promise<void> {
  const b = await ownBooking(ctx, id)
  if (!b || !isLive(b)) return sendMine(ctx)
  if (b.status !== 'awaiting_deposit') return sendBooking(ctx, b.id)
  const amount = formatMinor(Number(b.deposit_minor ?? 0), ctx.settings.currency)
  if (b.deposit_method === 'transfer') {
    const options = await loadPaymentOptions(ctx.db, ctx.accountId)
    if (!transferAvailable(options)) return sendBooking(ctx, b.id)
    await say(
      ctx,
      transferText({
        details: options.transfer_details,
        amount,
        reference: bookingRef(b.booking_number),
        what: 'Your booking is confirmed as soon as we see the deposit.',
      }),
    )
    return
  }
  if (!b.payment_request_id) {
    await say(ctx, `💳 We'll send you a secure card link here shortly to pay the deposit of ${amount}.`)
    return
  }
  const { data: req } = await ctx.db
    .from('payment_requests')
    .select('authorization_url, status, amount_minor, currency')
    .eq('id', b.payment_request_id)
    .eq('account_id', ctx.accountId)
    .maybeSingle()
  if (!req || req.status !== 'pending') return sendBooking(ctx, b.id)
  await say(
    ctx,
    `Pay the deposit of ${formatMinor(Number(req.amount_minor), String(req.currency))} for ${b.service_name} on ${whenLabel(b.starts_at, ctx.rules.tz)} here:\n${req.authorization_url}`,
  )
}

// ------------------------------------------------------------------
// Senders
// ------------------------------------------------------------------

function target(ctx: Ctx) {
  return { accountId: ctx.accountId, userId: ctx.userId, conversationId: ctx.conversationId, contactId: ctx.contactId }
}

async function markHandoff(ctx: Ctx): Promise<void> {
  await ctx.db
    .from('conversations')
    .update({ status: 'pending', updated_at: new Date().toISOString() })
    .eq('id', ctx.conversationId)
    .eq('account_id', ctx.accountId)
}

async function say(ctx: Ctx, text: string): Promise<void> {
  await engineSendText({ ...target(ctx), text: clip(text, 4096) })
}

async function buttons(ctx: Ctx, body: string, opts: [string, string][]): Promise<void> {
  await engineSendInteractiveButtons({
    ...target(ctx),
    bodyText: clip(body, INTERACTIVE_LIMITS.bodyMaxLength),
    buttons: opts.map(([id, title]) => ({ id: BOOKING_PREFIX + id, title: clip(title, INTERACTIVE_LIMITS.buttonTitleMaxLength) })),
  })
}

async function list(ctx: Ctx, body: string, buttonLabel: string, rows: { id: string; title: string; description: string }[]): Promise<void> {
  await engineSendInteractiveList({
    ...target(ctx),
    bodyText: clip(body, INTERACTIVE_LIMITS.bodyMaxLength),
    buttonLabel: clip(buttonLabel, INTERACTIVE_LIMITS.buttonTitleMaxLength),
    sections: [
      {
        rows: rows.slice(0, ROWS).map((r) => ({
          id: BOOKING_PREFIX + r.id,
          title: clip(r.title, INTERACTIVE_LIMITS.listRowTitleMaxLength),
          description: r.description ? clip(r.description, INTERACTIVE_LIMITS.listRowDescriptionMaxLength) : undefined,
        })),
      },
    ],
  })
}
