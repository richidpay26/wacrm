import { presetFor, type BusinessType } from './presets'
import type { SupabaseClient } from '@supabase/supabase-js'
import { localDate } from '@/lib/ordering/hours'
import { monthCommission } from './invoices'
import type { CommissionLine } from './commission'
import { subscriptionStatus, type SubscriptionStatus } from './subscription-status'

export interface BusinessSummary {
  id: string
  name: string
  created_at: string
  owner_email: string
  owner_name: string
  members: number
  business_type: BusinessType
  commission_bps: number
  managed: boolean
  whatsapp: 'connected' | 'disconnected' | 'none'
  ordering_enabled: boolean
  timezone: string
  month: string
  month_lines: CommissionLine[]
  unpaid: { count: number; by_currency: Record<string, number> }
  /** Self sign-ups only; null for businesses the platform manages. */
  subscription: SubscriptionStatus | null
}

/** Every account, with plan, setup state, month-to-date commission and unpaid invoices. */
export async function loadBusinesses(db: SupabaseClient, onlyId?: string, now = new Date()): Promise<BusinessSummary[]> {
  let q = db.from('accounts').select('id, name, created_at, owner_user_id').order('created_at', { ascending: false })
  if (onlyId) q = q.eq('id', onlyId)
  const { data: accounts, error } = await q
  if (error) throw error
  const ids = (accounts ?? []).map((a) => a.id as string)
  if (ids.length === 0) return []

  const [plans, profiles, wa, ordering, invoices] = await Promise.all([
    db.from('account_plans').select('account_id, business_type, commission_bps, billing_mode, trial_ends_at, paid_until').in('account_id', ids),
    db.from('profiles').select('user_id, account_id, full_name, email').in('account_id', ids),
    db.from('whatsapp_config').select('account_id, status').in('account_id', ids),
    db.from('ordering_settings').select('account_id, is_enabled, timezone').in('account_id', ids),
    db.from('commission_invoices').select('account_id, currency, amount_minor').in('account_id', ids).eq('status', 'open'),
  ])
  for (const r of [plans, profiles, wa, ordering, invoices]) if (r.error) throw r.error

  const out: BusinessSummary[] = []
  for (const a of accounts ?? []) {
    const id = a.id as string
    const plan = plans.data?.find((p) => p.account_id === id)
    const members = (profiles.data ?? []).filter((p) => p.account_id === id)
    const owner = members.find((p) => p.user_id === a.owner_user_id)
    const w = wa.data?.find((x) => x.account_id === id)
    const o = ordering.data?.find((x) => x.account_id === id)
    const tz = (o?.timezone as string | undefined) ?? 'UTC'
    const month = localDate(now, tz).slice(0, 7)
    const bps = Number(plan?.commission_bps ?? 0)
    const mc = o ? await monthCommission(db, id, month, bps, now) : null
    const unpaid = (invoices.data ?? []).filter((i) => i.account_id === id)
    const by: Record<string, number> = {}
    for (const i of unpaid) by[i.currency as string] = (by[i.currency as string] ?? 0) + Number(i.amount_minor)
    out.push({
      id,
      name: a.name as string,
      created_at: a.created_at as string,
      owner_email: (owner?.email as string | undefined) ?? '',
      owner_name: (owner?.full_name as string | undefined) ?? '',
      members: members.length,
      business_type: presetFor(plan?.business_type).type,
      commission_bps: bps,
      managed: !!plan,
      whatsapp: w ? (w.status === 'connected' ? 'connected' : 'disconnected') : 'none',
      ordering_enabled: !!o?.is_enabled,
      timezone: tz,
      month,
      month_lines: mc?.lines ?? [],
      unpaid: { count: unpaid.length, by_currency: by },
      subscription: plan?.billing_mode === 'subscription' ? subscriptionStatus(plan, now) : null,
    })
  }
  return out
}
