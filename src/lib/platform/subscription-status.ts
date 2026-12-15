/**
 * Trial and subscription state from a plan row. Pure and browser-safe:
 * the dashboard banner and the server use the same rules.
 */
export const TRIAL_DAYS = 14
export const GRACE_DAYS = 3
const DAY = 86_400_000

export type SubscriptionState = 'managed' | 'trialing' | 'active' | 'grace' | 'lapsed'

export interface PlanBilling {
  billing_mode?: string | null
  trial_ends_at?: string | null
  paid_until?: string | null
}

export interface SubscriptionStatus {
  state: SubscriptionState
  /** When the trial or paid month ends (before grace). */
  ends_at: string | null
  /** When the bots stop if nothing is paid. */
  grace_ends_at: string | null
  /** Whole days until ends_at, never below 0. */
  days_left: number | null
}

function ms(v: string | null | undefined): number | null {
  if (!v) return null
  const n = Date.parse(v)
  return Number.isFinite(n) ? n : null
}

export function subscriptionStatus(plan: PlanBilling | null | undefined, now = new Date()): SubscriptionStatus {
  if (!plan || plan.billing_mode !== 'subscription') {
    return { state: 'managed', ends_at: null, grace_ends_at: null, days_left: null }
  }
  const trial = ms(plan.trial_ends_at)
  const paid = ms(plan.paid_until)
  const ends = Math.max(trial ?? -Infinity, paid ?? -Infinity)
  if (!Number.isFinite(ends)) return { state: 'lapsed', ends_at: null, grace_ends_at: null, days_left: 0 }
  const graceEnds = ends + GRACE_DAYS * DAY
  const t = now.getTime()
  const state: SubscriptionState =
    t < ends ? (paid !== null && paid > t ? 'active' : 'trialing') : t < graceEnds ? 'grace' : 'lapsed'
  return {
    state,
    ends_at: new Date(ends).toISOString(),
    grace_ends_at: new Date(graceEnds).toISOString(),
    days_left: Math.max(0, Math.ceil((ends - t) / DAY)),
  }
}

export function botsAllowedFor(plan: PlanBilling | null | undefined, now = new Date()): boolean {
  return subscriptionStatus(plan, now).state !== 'lapsed'
}

