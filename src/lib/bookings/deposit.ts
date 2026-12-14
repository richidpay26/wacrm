/**
 * Booking deposits.
 *
 * When an account asks for a deposit, the WhatsApp chat books the time as
 * awaiting_deposit with a hold (booking_settings.deposit_hold_minutes) and
 * sends a Paystack link. The time counts as taken only while the hold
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
    const result = (Array.isArray(data) ? data[0] : data) as { booking_id: string; outcome: string; new_status: string } | undefined
    if (!result) return

    const [{ data: booking }, { data: settings }] = await Promise.all([
      db.from('bookings').select('booking_number, service_name, starts_at').eq('id', result.booking_id).maybeSingle(),
      db.from('booking_settings').select('timezone, trigger_keywords').eq('account_id', p.account_id).maybeSingle(),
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
      if (p.conversation_id) {
        await db
          .from('conversations')
          .update({ status: 'pending', updated_at: new Date().toISOString() })
          .eq('id', p.conversation_id)
          .eq('account_id', p.account_id)
      }
    }
    if (p.conversation_id && systemUser) {
      await engineSendText({
        accountId: p.account_id,
        userId: systemUser,
        conversationId: p.conversation_id,
        contactId: p.contact_id,
        text,
      }).catch((err) => console.warn('[bookings] deposit message not sent:', err instanceof Error ? err.message : err))
    }
  } catch (err) {
    console.error('[bookings] onBookingDepositReceived failed:', err)
  }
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
