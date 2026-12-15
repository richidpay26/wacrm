import { TRIAL_DAYS } from './subscription-status'

const DAY = 86_400_000

/** What the platform owner can change about a business's subscription. */
export type SubscriptionChange =
  | { action: 'extend_trial'; days: number }
  | { action: 'add_months'; months: number }
  | { action: 'set_mode'; mode: 'managed' | 'subscription' }

export interface PlanDates {
  billing_mode?: string | null
  trial_ends_at?: string | null
  paid_until?: string | null
}

const int = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN)

/** Validate the request body's `subscription` object. Returns an error message on bad input. */
export function parseSubscriptionChange(raw: unknown): SubscriptionChange | string {
  const b = (raw ?? {}) as Record<string, unknown>
  if (b.action === 'extend_trial') {
    const days = int(b.days)
    return Number.isInteger(days) && days >= 1 && days <= 90 ? { action: 'extend_trial', days } : 'Extend the trial by 1 to 90 days.'
  }
  if (b.action === 'add_months') {
    const months = int(b.months)
    return Number.isInteger(months) && months >= 1 && months <= 12 ? { action: 'add_months', months } : 'Add 1 to 12 months.'
  }
  if (b.action === 'set_mode') {
    return b.mode === 'managed' || b.mode === 'subscription' ? { action: 'set_mode', mode: b.mode } : 'Choose managed or subscription.'
  }
  return 'Unknown subscription change.'
}

const t = (v: string | null | undefined) => {
  const n = v ? Date.parse(v) : NaN
  return Number.isFinite(n) ? n : -Infinity
}

function addMonths(ms: number, months: number): number {
  const d = new Date(ms)
  const day = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(day, last))
  return d.getTime()
}

/** The account_plans fields to write for a change, or an error message. Pure. */
export function planPatchFor(change: SubscriptionChange, plan: PlanDates | null, now = new Date()): Record<string, string> | string {
  const n = now.getTime()
  const onSubscription = plan?.billing_mode === 'subscription'
  if (change.action === 'set_mode') {
    if (change.mode === 'managed') return { billing_mode: 'managed' }
    const patch: Record<string, string> = { billing_mode: 'subscription' }
    // Give a fresh trial when there is no current access to run on.
    if (Math.max(t(plan?.trial_ends_at), t(plan?.paid_until)) < n) {
      patch.trial_ends_at = new Date(n + TRIAL_DAYS * DAY).toISOString()
    }
    return patch
  }
  if (!onSubscription) return 'This business is managed. Move it to a subscription first.'
  if (change.action === 'extend_trial') {
    const base = Math.max(n, t(plan?.trial_ends_at))
    return { trial_ends_at: new Date(base + change.days * DAY).toISOString() }
  }
  const base = Math.max(n, t(plan?.paid_until), t(plan?.trial_ends_at))
  return { paid_until: new Date(addMonths(base, change.months)).toISOString() }
}
