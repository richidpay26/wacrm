/**
 * Booking deposits.
 *
 * When an account asks for a deposit, the WhatsApp chat books the time as
 * awaiting_deposit with a hold (booking_settings.deposit_hold_minutes) and
 * offers card (a gateway link, sent by the bot or by the team) or bank
 * transfer (the team marks it paid). The time counts as taken only while the hold
 * lasts, so an unpaid hold frees itself.
 *
 * The deposit is confirmed by the same path as every other payment
 * (src/lib/payments/confirm.ts): nothing is marked paid until Paystack
 * says so. confirm_booking_deposit (migration 081) then confirms the
 * held time under the booking lock, rebooking it if the hold had already
 * ended and there is still room, or reporting 'late' so the team can
 * refund or rebook.
 */
import { engineSendText } from '@/lib/flows/meta-send'
import { isValidTimeZone } from '@/lib/ordering/hours'
import { formatMinor } from '@/lib/payments/format'
import { createOrderPaymentLink } from '@/lib/ordering/payment'
import { whenLabel } from './slots'
import type { BookingSettings } from './validate'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

const ref = (n: number) => `B${n}`
const wordOf = (s: Pick<BookingSettings, 'trigger_keywords'> | null) =>
  s?.trigger_keywords?.find((k) => k.trim())?.trim() ?? 'book'
const tzOf = (s: Pick<BookingSettings, 'timezone'> | null) => (s && isValidTimeZone(s.timezone) ? s.timezone : 'UTC')

/**
 * The deposit for one service, in minor units. 0 means no deposit.
 * percent: a share of the price, so services without a price (or free
 * ones) need none. fixed: the same amount for every service that is not
 * free, never more than the service's own price.
 */
export function depositFor(
  s: Pick<BookingSettings, 'deposit_kind' | 'deposit_percent' | 'deposit_fixed_minor'>,
  priceMinor: number | null,
): number {
  if (priceMinor === 0) return 0
  if (s.deposit_kind === 'percent') {
    if (priceMinor === null || s.deposit_percent <= 0) return 0
    return Math.max(0, Math.round((priceMinor * Math.min(s.deposit_percent, 100)) / 100))
  }
  if (s.deposit_kind === 'fixed') {
    const fixed = Math.max(0, Number(s.deposit_fixed_minor) || 0)
    return priceMinor === null ? fixed : Math.min(fixed, priceMinor)
  }
  return 0
}

export function depositText(amountMinor: number, currency: string): string {
  return formatMinor(amountMinor, currency)
}

interface PaidRequest {
  id: string
  account_id: string
  contact_id: string
  conversation_id: string | null
}

/**
 * Called from confirmPayment's follow-ups when a payment request flips
 * to paid. Does nothing when no booking uses this payment. Never throws.
 */
export async function onBookingDepositReceived(db: Db, p: PaidRequest, systemUser: string | null): Promise<void> {
  try {
    const { data, error } = await db.rpc('confirm_booking_deposit', {
      p_account_id: p.account_id,
      p_payment_request_id: p.id,
    })
    if (error) throw error
    const result = (Array.isArray(data) ? data[0] : data) as DepositResult | undefined
    if (!result) return
    if (p.conversation_id && systemUser) {
      await announceDeposit(db, result, {
        accountId: p.account_id,
        userId: systemUser,
        conversationId: p.conversation_id,
        contactId: p.contact_id,
      }).catch((err) => console.warn('[bookings] deposit message not sent:', err instanceof Error ? err.message : err))
    } else if (result.outcome !== 'booked' && p.conversation_id) {
      await flagForTeam(db, p.account_id, p.conversation_id)
    }
  } catch (err) {
    console.error('[bookings] onBookingDepositReceived failed:', err)
  }
}

interface DepositResult {
  booking_id: string
  outcome: string
  new_status: string
}

async function flagForTeam(db: Db, accountId: string, conversationId: string): Promise<void> {
  await db
    .from('conversations')
    .update({ status: 'pending', updated_at: new Date().toISOString() })
    .eq('id', conversationId)
    .eq('account_id', accountId)
}

/** Tells the customer what their deposit did. Throws when WhatsApp refuses the message. */
async function announceDeposit(
  db: Db,
  result: DepositResult,
  t: { accountId: string; userId: string; conversationId: string; contactId: string },
): Promise<void> {
  const [{ data: booking }, { data: settings }] = await Promise.all([
    db.from('bookings').select('booking_number, service_name, starts_at').eq('id', result.booking_id).maybeSingle(),
    db.from('booking_settings').select('timezone, trigger_keywords').eq('account_id', t.accountId).maybeSingle(),
  ])
  if (!booking) return
  const when = whenLabel(booking.starts_at, tzOf(settings))
  const r = ref(Number(booking.booking_number))

  let text: string
  if (result.outcome === 'booked') {
    text =
      result.new_status === 'pending'
        ? `📨 Deposit received. We have your request for ${booking.service_name} on ${when} (reference ${r}) and will confirm it here shortly.`
        : `✅ Deposit received. You're booked!\n\n${booking.service_name}\n${when}\nReference ${r}\n\nSend "${wordOf(settings)}" any time to see your booking.`
  } else {
    text = `We received your deposit for ${booking.service_name} on ${when} (reference ${r}), but that time is no longer held for you. Someone from our team will reply here to book another time or refund you.`
    await flagForTeam(db, t.accountId, t.conversationId)
  }
  await engineSendText({ ...t, text })
}

export class DepositError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message)
  }
}

const WINDOW_WARNING = "The customer wasn't messaged. Their 24-hour reply window may have closed: open the chat to reach them."

interface DepositBooking {
  id: string
  booking_number: number
  status: string
  contact_id: string | null
  conversation_id: string | null
  service_name: string
  starts_at: string
  deposit_minor: number
  deposit_paid_at: string | null
  deposit_method: string | null
  payment_request_id: string | null
}

async function depositBooking(db: Db, accountId: string, bookingId: string): Promise<DepositBooking> {
  const { data } = await db
    .from('bookings')
    .select(
      'id, booking_number, status, contact_id, conversation_id, service_name, starts_at, deposit_minor, deposit_paid_at, deposit_method, payment_request_id',
    )
    .eq('id', bookingId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!data) throw new DepositError('Booking not found.', 404)
  if (data.deposit_paid_at || Number(data.deposit_minor) <= 0) throw new DepositError('This booking has no deposit waiting.', 409)
  return data as DepositBooking
}

/**
 * The team sends the card link for a deposit the customer chose to pay by
 * card, and the hold starts again so they have time to pay.
 */
export async function sendDepositLink(
  db: Db,
  a: { accountId: string; bookingId: string; userId: string },
): Promise<{ id: string; warning?: string }> {
  const b = await depositBooking(db, a.accountId, a.bookingId)
  if (b.status !== 'awaiting_deposit') throw new DepositError('This booking is no longer waiting for its deposit. Refresh to see it.', 409)
  if (b.deposit_method === 'transfer') throw new DepositError('This customer chose bank transfer.', 409)
  if (!b.contact_id || !b.conversation_id) throw new DepositError('This booking has no WhatsApp chat to send the link to.', 409)
  const { data: settings } = await db
    .from('booking_settings')
    .select('currency, timezone, deposit_hold_minutes')
    .eq('account_id', a.accountId)
    .maybeSingle()
  const currency = String(settings?.currency ?? 'USD')
  const when = whenLabel(b.starts_at, tzOf(settings))
  const r = ref(b.booking_number)

  let url: string | null = null
  if (b.payment_request_id) {
    const { data: req } = await db
      .from('payment_requests')
      .select('authorization_url, status')
      .eq('id', b.payment_request_id)
      .eq('account_id', a.accountId)
      .maybeSingle()
    if (req?.status === 'pending') url = String(req.authorization_url)
  }
  if (!url) {
    const link = await createOrderPaymentLink(db, {
      accountId: a.accountId,
      contactId: b.contact_id,
      conversationId: b.conversation_id,
      createdBy: a.userId,
      amountMinor: Number(b.deposit_minor),
      currency,
      description: `Deposit for ${String(b.service_name).slice(0, 60)}, ${when} (${r})`,
      source: 'wacrm-booking',
    })
    if (!link) {
      throw new DepositError('No card link could be made. Check Settings, Payments: the gateway must be connected and use this currency.', 409)
    }
    url = link.url
    const hold = Number(settings?.deposit_hold_minutes) || 30
    const { data: moved } = await db
      .from('bookings')
      .update({
        payment_request_id: link.id,
        deposit_method: 'card',
        hold_expires_at: new Date(Date.now() + hold * 60_000).toISOString(),
      })
      .eq('id', b.id)
      .eq('status', 'awaiting_deposit')
      .select('id')
    if (!moved?.length) throw new DepositError('This booking is no longer waiting for its deposit. Refresh to see it.', 409)
  }

  try {
    await engineSendText({
      accountId: a.accountId,
      userId: a.userId,
      conversationId: b.conversation_id,
      contactId: b.contact_id,
      text: `💳 Here is your secure link to pay the deposit of ${formatMinor(Number(b.deposit_minor), currency)} for ${b.service_name} on ${when} (reference ${r}):\n${url}`,
    })
  } catch (err) {
    console.warn('[bookings] deposit link not sent:', err instanceof Error ? err.message : err)
    return { id: b.id, warning: WINDOW_WARNING }
  }
  return { id: b.id }
}

/**
 * The team saw a deposit transfer arrive. Confirms the held time, or books
 * it again when the hold ran out and there is still room; otherwise the
 * customer is told the team will rebook or refund.
 */
export async function markDepositPaid(
  db: Db,
  a: { accountId: string; bookingId: string; userId: string },
): Promise<{ id: string; status: string; late?: boolean; warning?: string }> {
  const b = await depositBooking(db, a.accountId, a.bookingId)
  if (b.deposit_method !== 'transfer') throw new DepositError('Only bank transfer deposits are marked as paid by hand.', 409)
  if (!['awaiting_deposit', 'expired'].includes(b.status)) {
    throw new DepositError('This booking is no longer waiting for its deposit. Refresh to see it.', 409)
  }
  const { data, error } = await db.rpc('mark_booking_deposit_paid', { p_account_id: a.accountId, p_booking_id: b.id })
  if (error) throw error
  const result = (Array.isArray(data) ? data[0] : data) as DepositResult | undefined
  if (!result) throw new DepositError('Booking not found.', 404)
  const out: { id: string; status: string; late?: boolean; warning?: string } = {
    id: b.id,
    status: result.new_status,
    late: result.outcome !== 'booked' || undefined,
  }
  if (!b.contact_id || !b.conversation_id) return out
  try {
    await announceDeposit(db, result, {
      accountId: a.accountId,
      userId: a.userId,
      conversationId: b.conversation_id,
      contactId: b.contact_id,
    })
  } catch (err) {
    console.warn('[bookings] deposit message not sent:', err instanceof Error ? err.message : err)
    out.warning = WINDOW_WARNING
  }
  return out
}

interface HeldRow {
  id: string
  account_id: string
  booking_number: number
  contact_id: string | null
  conversation_id: string | null
  service_name: string
  starts_at: string
  payment_request_id: string | null
}

/**
 * Holds that ran out unpaid. Each one is checked with Paystack first (the
 * customer may have paid without the webhook or return page reaching us),
 * then marked expired and the customer is told. Overlapping runs are safe:
 * the expired update only moves rows still awaiting a deposit.
 */
export async function expireDepositHolds(
  db: Db,
  confirm: (reference: string) => Promise<unknown>,
  now = new Date(),
): Promise<{ expired: number; paid: number }> {
  const out = { expired: 0, paid: 0 }
  const { data } = await db
    .from('bookings')
    .select('id, account_id, booking_number, contact_id, conversation_id, service_name, starts_at, payment_request_id')
    .eq('status', 'awaiting_deposit')
    .lte('hold_expires_at', now.toISOString())
    .limit(200)
  for (const row of (data ?? []) as HeldRow[]) {
    if (row.payment_request_id) {
      const { data: req } = await db.from('payment_requests').select('reference').eq('id', row.payment_request_id).maybeSingle()
      if (req?.reference) {
        try {
          await confirm(req.reference as string)
        } catch (err) {
          console.warn('[bookings] deposit re-check failed:', err instanceof Error ? err.message : err)
        }
      }
    }
    const { data: moved } = await db
      .from('bookings')
      .update({ status: 'expired' })
      .eq('id', row.id)
      .eq('status', 'awaiting_deposit')
      .select('id')
    if (!moved?.length) {
      out.paid++
      continue
    }
    out.expired++
    if (!row.contact_id || !row.conversation_id) continue
    const [{ data: cfg }, { data: settings }] = await Promise.all([
      db.from('whatsapp_config').select('user_id').eq('account_id', row.account_id).maybeSingle(),
      db.from('booking_settings').select('timezone, trigger_keywords').eq('account_id', row.account_id).maybeSingle(),
    ])
    if (!cfg?.user_id) continue
    await engineSendText({
      accountId: row.account_id,
      userId: cfg.user_id,
      conversationId: row.conversation_id,
      contactId: row.contact_id,
      text: `The time we held for ${row.service_name} on ${whenLabel(row.starts_at, tzOf(settings))} (reference ${ref(row.booking_number)}) has been released because the deposit wasn't paid. Send "${wordOf(settings)}" to choose a time again.`,
    }).catch((err) => console.warn('[bookings] hold expiry message not sent:', err instanceof Error ? err.message : err))
  }
  return out
}
