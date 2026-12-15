import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendTrialReminders, trialNoticeDue, trialNoticeEmail } from './trial-reminders'

const DAY = 86_400_000
const NOW = new Date('2027-01-10T12:00:00Z')
const iso = (d: number) => new Date(NOW.getTime() + d * DAY).toISOString()

describe('trialNoticeDue', () => {
  const plan = (o: Record<string, unknown>) => ({ billing_mode: 'subscription', paid_until: null, trial_notice_sent: null, ...o })
  it('is quiet early in the trial', () => {
    expect(trialNoticeDue(plan({ trial_ends_at: iso(5) }), NOW)).toBeNull()
  })
  it('sends the soon notice inside the last 3 days, once', () => {
    const due = trialNoticeDue(plan({ trial_ends_at: iso(2) }), NOW)
    expect(due?.kind).toBe('soon')
    expect(trialNoticeDue(plan({ trial_ends_at: iso(2), trial_notice_sent: due!.key }), NOW)).toBeNull()
  })
  it('sends the ended notice after a soon notice', () => {
    const ends = iso(-1)
    const due = trialNoticeDue(plan({ trial_ends_at: ends, trial_notice_sent: `soon:${ends}` }), NOW)
    expect(due?.kind).toBe('ended')
  })
  it('stops after grace, and never for paid or managed plans', () => {
    expect(trialNoticeDue(plan({ trial_ends_at: iso(-4) }), NOW)).toBeNull()
    expect(trialNoticeDue(plan({ trial_ends_at: iso(1), paid_until: iso(30) }), NOW)).toBeNull()
    expect(trialNoticeDue(plan({ billing_mode: 'managed', trial_ends_at: iso(1) }), NOW)).toBeNull()
  })
  it('sends again when the trial is extended', () => {
    const due = trialNoticeDue(plan({ trial_ends_at: iso(2), trial_notice_sent: `soon:${iso(-5)}` }), NOW)
    expect(due?.kind).toBe('soon')
  })
})

describe('trialNoticeEmail', () => {
  it('names the business, the day and the price, and escapes html', () => {
    const e = trialNoticeEmail('soon', { businessName: 'Ama <b>Hair</b>', trialEndsAt: iso(2), now: NOW, siteUrl: 'https://x.test', price: 'GH₵290' })
    expect(e.subject).toBe('Your free trial ends in 2 days')
    expect(e.html).toContain('Ama &lt;b&gt;Hair&lt;/b&gt;')
    expect(e.html).toContain('https://x.test/settings?tab=billing')
    expect(e.text).toContain('GH₵290 a month')
    expect(e.text).not.toMatch(/—|·|→/)
  })
})

// ---- minimal fake for the queries sendTrialReminders makes ----
function fakeDb(plans: Record<string, unknown>[], email: string | null = 'owner@example.com') {
  const db = {
    from(table: string) {
      const filters: ((r: Record<string, unknown>) => boolean)[] = []
      let patch: Record<string, unknown> | null = null
      const rows = () => (table === 'account_plans' ? plans : [{ id: 'a1', name: 'Ama Hair', owner_user_id: 'u1' }])
      const run = () => {
        const hit = rows().filter((r) => filters.every((f) => f(r)))
        if (patch) hit.forEach((r) => Object.assign(r, patch))
        return { data: hit, error: null }
      }
      const q: Record<string, unknown> = {
        select: () => q,
        update: (p: Record<string, unknown>) => ((patch = p), q),
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
        gt: () => q,
        lte: () => q,
        limit: () => q,
        maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
      }
      return q
    },
    auth: { admin: { getUserById: async () => ({ data: { user: email ? { email } : null } }) } },
  }
  return db as unknown as SupabaseClient
}

describe('sendTrialReminders', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', 're_test')
    vi.stubEnv('EMAIL_FROM', 'CRM <hi@example.com>')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://crm.example.com')
    vi.stubEnv('PLATFORM_PAYSTACK_SECRET_KEY', '')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('sends once, then not again on the next run', async () => {
    const plans = [{ account_id: 'a1', billing_mode: 'subscription', trial_ends_at: iso(2), paid_until: null, trial_notice_sent: null }]
    const send = vi.fn(async () => ({ sent: true as const, id: 'e1' }))
    expect(await sendTrialReminders(fakeDb(plans), NOW, send)).toEqual({ sent: 1, failed: 0 })
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'owner@example.com' }))
    expect(await sendTrialReminders(fakeDb(plans), NOW, send)).toEqual({ sent: 0, failed: 0 })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('releases the claim when the send fails', async () => {
    const plans = [{ account_id: 'a1', billing_mode: 'subscription', trial_ends_at: iso(2), paid_until: null, trial_notice_sent: null }]
    const send = vi.fn(async () => ({ sent: false as const, reason: 'down' }))
    expect(await sendTrialReminders(fakeDb(plans), NOW, send)).toEqual({ sent: 0, failed: 1 })
    expect(plans[0].trial_notice_sent).toBeNull()
  })

  it('does nothing while email is not configured', async () => {
    vi.stubEnv('RESEND_API_KEY', '')
    const send = vi.fn()
    const plans = [{ account_id: 'a1', billing_mode: 'subscription', trial_ends_at: iso(2), paid_until: null, trial_notice_sent: null }]
    expect(await sendTrialReminders(fakeDb(plans), NOW, send)).toEqual({ sent: 0, failed: 0 })
    expect(send).not.toHaveBeenCalled()
  })
})
