import type { SupabaseClient } from '@supabase/supabase-js'
import { localDate } from '@/lib/ordering/hours'
import { resolvePeriod } from '@/lib/ordering/reports'
import { loadBusinessClock, loadPeriodOrders } from '@/lib/ordering/report-data'
import { commissionLines, dueDate, monthHasEnded, monthStart, type CommissionLine, type CommissionOrder } from './commission'

export interface MonthCommission {
  timezone: string
  ended: boolean
  truncated: boolean
  lines: CommissionLine[]
}

/** One business's commission for a calendar month in its own timezone. */
export async function monthCommission(
  db: SupabaseClient,
  accountId: string,
  month: string,
  bps: number,
  now = new Date(),
): Promise<MonthCommission> {
  const clock = await loadBusinessClock(db, accountId)
  const period = resolvePeriod('month', clock.timezone, now, month)
  if (!period) return { timezone: clock.timezone, ended: false, truncated: false, lines: [] }
  const { orders, truncated } = await loadPeriodOrders(db, accountId, period, clock.timezone, 'id, status, subtotal_minor, currency')
  return {
    timezone: clock.timezone,
    ended: monthHasEnded(month, localDate(now, clock.timezone)),
    truncated,
    lines: commissionLines(orders as unknown as CommissionOrder[], bps),
  }
}

export type IssueOutcome = 'issued' | 'reissued' | 'exists' | 'not_ended' | 'nothing'

export interface IssueResult {
  account_id: string
  outcome: IssueOutcome
  invoices: { currency: string; amount_minor: number }[]
}

/**
 * Issue the month's invoices for every business with a commission rate.
 * An invoice already open or paid for that month and currency is left
 * alone; a voided one is refreshed and reopened. Months that have not
 * ended in the business's timezone are skipped.
 */
export async function issueMonth(db: SupabaseClient, month: string, userId: string, now = new Date()): Promise<IssueResult[]> {
  const period = monthStart(month)
  if (!period) throw new Error('bad month')
  const { data: plans, error } = await db.from('account_plans').select('account_id, commission_bps').gt('commission_bps', 0)
  if (error) throw error

  const results: IssueResult[] = []
  for (const plan of plans ?? []) {
    const accountId = plan.account_id as string
    const bps = Number(plan.commission_bps)
    const mc = await monthCommission(db, accountId, month, bps, now)
    if (!mc.ended) {
      results.push({ account_id: accountId, outcome: 'not_ended', invoices: [] })
      continue
    }
    const lines = mc.lines.filter((l) => l.amount_minor > 0)
    if (lines.length === 0) {
      results.push({ account_id: accountId, outcome: 'nothing', invoices: [] })
      continue
    }
    const due = dueDate(localDate(now, mc.timezone))
    let outcome: IssueOutcome = 'exists'
    const made: IssueResult['invoices'] = []
    for (const line of lines) {
      const row = {
        account_id: accountId,
        period,
        currency: line.currency,
        orders_count: line.orders,
        base_minor: line.base_minor,
        rate_bps: bps,
        amount_minor: line.amount_minor,
        due_on: due,
      }
      const { data: existing } = await db
        .from('commission_invoices')
        .select('id, status')
        .eq('account_id', accountId)
        .eq('period', period)
        .eq('currency', line.currency)
        .maybeSingle()
      if (existing && existing.status !== 'void') continue
      if (existing) {
        const { error: upErr } = await db
          .from('commission_invoices')
          .update({ ...row, status: 'open', paid_at: null, paid_method: null, paid_note: null, paystack_reference: null })
          .eq('id', existing.id)
          .eq('status', 'void')
        if (upErr) throw upErr
        if (outcome === 'exists') outcome = 'reissued'
      } else {
        const { error: insErr } = await db.from('commission_invoices').insert({ ...row, created_by: userId })
        // 23505: issued at the same moment by another request.
        if (insErr && insErr.code !== '23505') throw insErr
        if (insErr) continue
        outcome = 'issued'
      }
      made.push({ currency: line.currency, amount_minor: line.amount_minor })
    }
    results.push({ account_id: accountId, outcome, invoices: made })
  }
  return results
}
