import type { SupabaseClient } from '@supabase/supabase-js'
import { emailConfigured, sendEmail, simpleEmail, type EmailMessage, type SendResult } from '@/lib/email/send'
import { GRACE_DAYS } from './subscription-status'
import { subscriptionPrice } from './subscription'
import { formatMonthlyAmount } from './home-price'

const DAY = 86_400_000
/** The first reminder goes out this long before the trial ends. */
export const TRIAL_SOON_DAYS = 3

export type TrialNotice = 'soon' | 'ended'

export interface TrialPlan {
  billing_mode?: string | null
  trial_ends_at?: string | null
  paid_until?: string | null
  trial_notice_sent?: string | null
}

/** Which trial email is due for this plan now, if any. Pure. */
export function trialNoticeDue(plan: TrialPlan, now = new Date()): { kind: TrialNotice; key: string } | null {
  if (plan.billing_mode !== 'subscription' || !plan.trial_ends_at || plan.paid_until) return null
  const ends = Date.parse(plan.trial_ends_at)
  if (!Number.isFinite(ends)) return null
  const t = now.getTime()
  let kind: TrialNotice | null = null
  if (t < ends && ends - t <= TRIAL_SOON_DAYS * DAY) kind = 'soon'
  else if (t >= ends && t < ends + GRACE_DAYS * DAY) kind = 'ended'
  if (!kind) return null
  const key = `${kind}:${new Date(ends).toISOString()}`
  return plan.trial_notice_sent === key ? null : { kind, key }
}

/** The email for one notice. */
export function trialNoticeEmail(
  kind: TrialNotice,
  opts: { businessName: string; trialEndsAt: string; now: Date; siteUrl: string; price: string | null },
): Omit<EmailMessage, 'to'> {
  const ends = Date.parse(opts.trialEndsAt)
  const day = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Accra' })
  const billing = `${opts.siteUrl}/settings?tab=billing`
  const pay = opts.price ? `The plan is ${opts.price} a month, paid by card.` : 'You can pay by card from the Billing tab.'
  if (kind === 'soon') {
    const days = Math.max(1, Math.ceil((ends - opts.now.getTime()) / DAY))
    const subject = `Your free trial ends in ${days} ${days === 1 ? 'day' : 'days'}`
    return {
      subject,
      ...simpleEmail({
        heading: subject,
        paragraphs: [
          `The free trial for ${opts.businessName} ends on ${day.format(ends)}.`,
          `Add a card before then to keep your WhatsApp ordering and booking running without a break. ${pay}`,
        ],
        button: { label: 'Add a card', url: billing },
      }),
    }
  }
  const pauses = ends + GRACE_DAYS * DAY
  const subject = 'Your free trial has ended'
  return {
    subject,
    ...simpleEmail({
      heading: subject,
      paragraphs: [
        `The free trial for ${opts.businessName} ended. Your bots keep answering customers until ${day.format(pauses)}, then they pause.`,
        `Your inbox, customers and orders stay, and everything starts again as soon as you pay. ${pay}`,
      ],
      button: { label: 'Pay and keep my bots on', url: billing },
    }),
  }
}

export interface TrialReminderResult {
  sent: number
  failed: number
}

/**
 * Email business owners whose trial is ending or has just ended. Runs
 * from the billing cron. Each notice is claimed before it is sent, so
 * overlapping runs cannot email twice; a failed send releases the claim
 * so the next run tries again.
 */
export async function sendTrialReminders(
  db: SupabaseClient,
  now = new Date(),
  send: (m: EmailMessage) => Promise<SendResult> = (m) => sendEmail(m),
): Promise<TrialReminderResult> {
  const out: TrialReminderResult = { sent: 0, failed: 0 }
  if (!emailConfigured()) return out
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? '').trim().replace(/\/$/, '')
  if (!siteUrl) return out
  const p = subscriptionPrice()
  const price = p ? formatMonthlyAmount(p.amount_minor, p.currency) : null

  const { data: plans } = await db
    .from('account_plans')
    .select('account_id, billing_mode, trial_ends_at, paid_until, trial_notice_sent')
    .eq('billing_mode', 'subscription')
    .is('paid_until', null)
    .gt('trial_ends_at', new Date(now.getTime() - GRACE_DAYS * DAY).toISOString())
    .lte('trial_ends_at', new Date(now.getTime() + TRIAL_SOON_DAYS * DAY).toISOString())
    .limit(200)

  for (const plan of (plans ?? []) as (TrialPlan & { account_id: string })[]) {
    const due = trialNoticeDue(plan, now)
    if (!due) continue
    const prev = plan.trial_notice_sent ?? null

    const claim = db.from('account_plans').update({ trial_notice_sent: due.key }).eq('account_id', plan.account_id)
    const { data: claimed } = await (prev === null
      ? claim.is('trial_notice_sent', null)
      : claim.eq('trial_notice_sent', prev)
    ).select('account_id')
    if (!claimed?.length) continue

    const release = () =>
      db.from('account_plans').update({ trial_notice_sent: prev }).eq('account_id', plan.account_id).eq('trial_notice_sent', due.key)

    const { data: account } = await db.from('accounts').select('name, owner_user_id').eq('id', plan.account_id).maybeSingle()
    const owner = account?.owner_user_id ? await db.auth.admin.getUserById(account.owner_user_id as string) : null
    const to = owner?.data?.user?.email
    if (!account || !to) {
      // No address to write to: leave the notice claimed so it is not retried every hour.
      out.failed++
      continue
    }

    const email = trialNoticeEmail(due.kind, {
      businessName: (account.name as string) || 'your business',
      trialEndsAt: plan.trial_ends_at as string,
      now,
      siteUrl,
      price,
    })
    const r = await send({ to, ...email })
    if (r.sent) out.sent++
    else {
      out.failed++
      console.error('[trial-reminders] send failed', plan.account_id, r.reason)
      await release()
    }
  }
  return out
}
