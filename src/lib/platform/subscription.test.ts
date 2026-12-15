import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/whatsapp/encryption', () => ({
  encrypt: (s: string) => `enc:${s}`,
  decrypt: (s: string) => s.replace(/^enc:/, ''),
}))

import {
  accountBotsAllowed,
  confirmSubscriptionPayment,
  forgetBotsAllowed,
  renewSubscriptions,
  selfSignupBilling,
  subscriptionPrice,
  subscriptionStatus,
} from './subscription'
import type { VerifiedTransaction } from '@/lib/payments/paystack'

const DAY = 86_400_000
const NOW = new Date('2027-01-10T12:00:00Z')
const iso = (offsetDays: number) => new Date(NOW.getTime() + offsetDays * DAY).toISOString()

// ---- a small in-memory stand-in for the Supabase query builder ----
type Row = Record<string, unknown>
type Tables = Record<string, Row[]>

function fakeDb(tables: Tables, opts: { failPlans?: boolean } = {}) {
  let seq = 0
  const rpcCalls: string[] = []
  function query(table: string) {
    const rows = (tables[table] ??= [])
    const filters: ((r: Row) => boolean)[] = []
    let mode: 'select' | 'update' | 'insert' | 'upsert' = 'select'
    let patch: Row = {}
    let inserted: Row[] = []
    let order: { col: string; asc: boolean } | null = null
    let limit = Infinity
    let insertError: { code: string } | null = null
    const cmp = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? Date.parse(v) : (v as number))
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      lt: (c: string, v: unknown) => (filters.push((r) => r[c] != null && cmp(r[c]) < cmp(v)), q),
      lte: (c: string, v: unknown) => (filters.push((r) => r[c] != null && cmp(r[c]) <= cmp(v)), q),
      gt: (c: string, v: unknown) => (filters.push((r) => r[c] != null && cmp(r[c]) > cmp(v)), q),
      not: (c: string) => (filters.push((r) => r[c] != null), q),
      order: (col: string, o: { ascending: boolean }) => ((order = { col, asc: o.ascending }), q),
      limit: (n: number) => ((limit = n), q),
      update: (p: Row) => ((mode = 'update'), (patch = p), q),
      insert: (r: Row) => {
        mode = 'insert'
        const row: Row = { id: `id${++seq}`, status: "pending", attempt: 1, created_at: NOW.toISOString(), ...r }
        if (
          table === 'subscription_payments' &&
          row.kind === 'renewal' &&
          rows.some((x) => x.kind === 'renewal' && x.account_id === row.account_id && x.renews_from === row.renews_from && x.attempt === row.attempt)
        ) {
          insertError = { code: '23505' }
        } else {
          rows.push(row)
          inserted = [row]
        }
        return q
      },
      upsert: (r: Row) => {
        mode = 'upsert'
        const i = rows.findIndex((x) => x.account_id === r.account_id)
        if (i >= 0) rows[i] = { ...rows[i], ...r }
        else rows.push({ ...r })
        return q
      },
      run(): { data: unknown; error: unknown } {
        if (table === 'account_plans' && opts.failPlans) return { data: null, error: { message: 'down' } }
        if (mode === 'insert') return { data: insertError ? null : inserted, error: insertError }
        if (mode === 'upsert') return { data: null, error: null }
        let out = rows.filter((r) => filters.every((f) => f(r)))
        if (mode === 'update') {
          out.forEach((r) => Object.assign(r, patch))
          return { data: out, error: null }
        }
        if (order) {
          const { col, asc } = order
          out = [...out].sort((a, b) => (cmp(a[col]) - cmp(b[col])) * (asc ? 1 : -1))
        }
        return { data: out.slice(0, limit), error: null }
      },
      maybeSingle: async () => {
        const r = q.run()
        return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error }
      },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(q.run()).then(res, rej),
    }
    return q
  }
  const db = {
    from: query,
    // Mirrors extend_subscription() in 084_subscriptions.sql.
    rpc: async (name: string, args: { p_payment: string }) => {
      rpcCalls.push(name)
      const pay = tables.subscription_payments.find((p) => p.id === args.p_payment)
      if (!pay || !['pending', 'failed'].includes(pay.status as string)) return { data: null, error: null }
      pay.status = 'paid'
      const plan = tables.account_plans.find((p) => p.account_id === pay.account_id)!
      const base = Math.max(NOW.getTime(), Date.parse((plan.paid_until as string) ?? '1970-01-01'), Date.parse((plan.trial_ends_at as string) ?? '1970-01-01'))
      const d = new Date(base)
      d.setUTCMonth(d.getUTCMonth() + 1)
      plan.paid_until = d.toISOString()
      pay.period_end = plan.paid_until
      return { data: plan.paid_until, error: null }
    },
  }
  return { db: db as unknown as SupabaseClient, rpcCalls }
}

const tx = (over: Partial<VerifiedTransaction> = {}): VerifiedTransaction => ({
  id: 1,
  status: 'success',
  reference: 'x',
  amount: 2900,
  currency: 'USD',
  channel: 'card',
  paid_at: NOW.toISOString(),
  authorization: { authorization_code: 'AUTH_secret', reusable: true, last4: '4081', brand: 'visa', exp_month: '12', exp_year: '2030', channel: 'card' },
  customer: { email: 'owner@example.com' },
  ...over,
})

beforeEach(() => {
  vi.stubEnv('PLATFORM_PAYSTACK_SECRET_KEY', 'sk_test_abcdefghijklmnop')
  vi.stubEnv('PLATFORM_SUBSCRIPTION_PRICE', '')
  vi.stubEnv('PLATFORM_SUBSCRIPTION_CURRENCY', '')
  forgetBotsAllowed()
})
afterEach(() => vi.unstubAllEnvs())

describe('subscriptionStatus', () => {
  it('treats businesses without a subscription as managed', () => {
    expect(subscriptionStatus(null, NOW).state).toBe('managed')
    expect(subscriptionStatus({ billing_mode: 'managed' }, NOW).state).toBe('managed')
  })

  it('walks from trial to grace to lapsed', () => {
    const plan = { billing_mode: 'subscription', trial_ends_at: iso(2), paid_until: null }
    expect(subscriptionStatus(plan, NOW)).toMatchObject({ state: 'trialing', days_left: 2 })
    expect(subscriptionStatus(plan, new Date(NOW.getTime() + 3 * DAY)).state).toBe('grace')
    expect(subscriptionStatus(plan, new Date(NOW.getTime() + 5 * DAY + 1)).state).toBe('lapsed')
  })

  it('is active once a paid month runs past the trial', () => {
    expect(subscriptionStatus({ billing_mode: 'subscription', trial_ends_at: iso(2), paid_until: iso(33) }, NOW).state).toBe('active')
  })
})

describe('price and trial', () => {
  it('is off without the platform Paystack key', () => {
    vi.stubEnv('PLATFORM_PAYSTACK_SECRET_KEY', '')
    expect(subscriptionPrice()).toBeNull()
    expect(selfSignupBilling(NOW)).toBeNull()
  })

  it('defaults to 29 USD and reads overrides', () => {
    expect(subscriptionPrice()).toEqual({ amount_minor: 2900, currency: 'USD' })
    vi.stubEnv('PLATFORM_SUBSCRIPTION_PRICE', '150.50')
    vi.stubEnv('PLATFORM_SUBSCRIPTION_CURRENCY', 'ghs')
    expect(subscriptionPrice()).toEqual({ amount_minor: 15050, currency: 'GHS' })
    vi.stubEnv('PLATFORM_SUBSCRIPTION_CURRENCY', 'EUR')
    expect(subscriptionPrice()).toBeNull()
  })

  it('gives self sign-ups a 14-day trial', () => {
    expect(selfSignupBilling(NOW)).toEqual({ billing_mode: 'subscription', trial_ends_at: iso(14) })
  })
})

describe('accountBotsAllowed', () => {
  it('stops bots only for a lapsed subscription', async () => {
    const { db } = fakeDb({
      account_plans: [
        { account_id: 'a', billing_mode: 'subscription', trial_ends_at: iso(-10), paid_until: null },
        { account_id: 'b', billing_mode: 'subscription', trial_ends_at: iso(-1), paid_until: null },
        { account_id: 'c', billing_mode: 'managed', trial_ends_at: null, paid_until: null },
      ],
    })
    expect(await accountBotsAllowed(db, 'a', NOW)).toBe(false)
    expect(await accountBotsAllowed(db, 'b', NOW)).toBe(true)
    expect(await accountBotsAllowed(db, 'c', NOW)).toBe(true)
    expect(await accountBotsAllowed(db, 'none', NOW)).toBe(true)
  })

  it('lets bots run when billing is off or the lookup fails', async () => {
    const plans = [{ account_id: 'a', billing_mode: 'subscription', trial_ends_at: iso(-10), paid_until: null }]
    expect(await accountBotsAllowed(fakeDb({ account_plans: plans }, { failPlans: true }).db, 'a', NOW)).toBe(true)
    vi.stubEnv('PLATFORM_PAYSTACK_SECRET_KEY', '')
    expect(await accountBotsAllowed(fakeDb({ account_plans: plans }).db, 'a', NOW)).toBe(true)
  })
})

describe('confirmSubscriptionPayment', () => {
  function setup(amount = 2900) {
    return fakeDb({
      account_plans: [{ account_id: 'a', billing_mode: 'subscription', trial_ends_at: iso(4), paid_until: null, auto_renew: true }],
      subscription_payments: [{ id: 'p1', account_id: 'a', reference: 'wcs_aaaaaaaaaaaaaaaaaa', status: 'pending', amount_minor: amount, currency: 'USD' }],
      billing_cards: [],
    })
  }

  it('adds a month after the trial and keeps the card encrypted', async () => {
    const f = setup()
    const r = await confirmSubscriptionPayment(f.db, 'wcs_aaaaaaaaaaaaaaaaaa', async () => tx())
    expect(r.result).toBe('paid')
    expect(r.paid_until).toBe('2027-02-14T12:00:00.000Z')
    const again = await confirmSubscriptionPayment(f.db, 'wcs_aaaaaaaaaaaaaaaaaa', async () => tx())
    expect(again.result).toBe('already_paid')
    expect(f.rpcCalls).toHaveLength(1)
  })

  it('refuses a wrong amount and records a failed charge', async () => {
    const f = setup(5000)
    expect((await confirmSubscriptionPayment(f.db, 'wcs_aaaaaaaaaaaaaaaaaa', async () => tx())).result).toBe('mismatch')
    expect(f.rpcCalls).toHaveLength(0)
    const g = setup()
    const r = await confirmSubscriptionPayment(g.db, 'wcs_aaaaaaaaaaaaaaaaaa', async () => tx({ status: 'failed', gateway_response: 'Declined' }))
    expect(r.result).toBe('failed')
  })

  it('ignores references that are not subscription payments', async () => {
    expect((await confirmSubscriptionPayment(setup().db, 'wcb_123', async () => tx())).result).toBe('not_found')
  })
})

describe('renewSubscriptions', () => {
  function setup(card = true) {
    const tables: Tables = {
      account_plans: [{ account_id: 'a', billing_mode: 'subscription', trial_ends_at: iso(-20), paid_until: iso(0.5), auto_renew: true }],
      subscription_payments: [],
      billing_cards: card ? [{ account_id: 'a', authorization_enc: 'enc:AUTH_secret', email: 'owner@example.com' }] : [],
    }
    return { tables, ...fakeDb(tables) }
  }

  it('charges the saved card once and extends the month', async () => {
    const f = setup()
    const charge = vi.fn(async (_k: string, a: { authorizationCode: string; reference: string }) => tx({ reference: a.reference }))
    const r = await renewSubscriptions(f.db, { charge, verify: async () => tx() }, NOW)
    expect(r.charged).toBe(1)
    expect(charge.mock.calls[0][1].authorizationCode).toBe('AUTH_secret')
    const second = await renewSubscriptions(f.db, { charge, verify: async () => tx() }, NOW)
    expect(second.charged).toBe(0)
    expect(charge).toHaveBeenCalledTimes(1)
  })

  it('retries a declined card once a day, up to three times', async () => {
    const f = setup()
    const charge = vi.fn(async () => tx({ status: 'failed', gateway_response: 'Insufficient funds' }))
    const deps = { charge, verify: async () => null }
    expect((await renewSubscriptions(f.db, deps, NOW)).failed).toBe(1)
    expect((await renewSubscriptions(f.db, deps, new Date(NOW.getTime() + 3_600_000))).failed).toBe(0)
    for (const r of f.tables.subscription_payments) r.created_at = iso(-1)
    expect((await renewSubscriptions(f.db, deps, NOW)).failed).toBe(1)
    for (const r of f.tables.subscription_payments) r.created_at = iso(-1)
    expect((await renewSubscriptions(f.db, deps, NOW)).failed).toBe(1)
    for (const r of f.tables.subscription_payments) r.created_at = iso(-1)
    expect((await renewSubscriptions(f.db, deps, NOW)).failed).toBe(0)
    expect(charge).toHaveBeenCalledTimes(3)
  })

  it('skips businesses without a saved card or with renewal off', async () => {
    const f = setup(false)
    const charge = vi.fn()
    expect((await renewSubscriptions(f.db, { charge, verify: async () => null }, NOW)).skipped).toBe(1)
    const g = setup()
    g.tables.account_plans[0].auto_renew = false
    await renewSubscriptions(g.db, { charge, verify: async () => null }, NOW)
    expect(charge).not.toHaveBeenCalled()
  })
})
