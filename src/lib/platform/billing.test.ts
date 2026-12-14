import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { canPayOnline, confirmInvoicePayment, platformPaystackKey } from './billing'

type Row = Record<string, unknown>

/** Just enough of the Supabase query builder for confirmInvoicePayment. */
function fakeDb(row: Row | null) {
  const updates: Row[] = []
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }),
      update: (patch: Row) => {
        const filters: Row = {}
        const chain = {
          eq: (col: string, val: unknown) => {
            filters[col] = val
            return chain
          },
          select: () => ({
            maybeSingle: async () => {
              if (!row || row.status !== filters.status) return { data: null }
              updates.push(patch)
              Object.assign(row, patch)
              return { data: { ...row } }
            },
          }),
        }
        return chain
      },
    }),
  }
  return { db: db as unknown as SupabaseClient, updates }
}

const invoice = () => ({ id: 'i1', number: 'INV-00001', status: 'open', amount_minor: 1685, currency: 'GHS', paystack_reference: 'wcb_abc' })
const ok = (over: Partial<{ status: string; amount: number; currency: string }> = {}) =>
  vi.fn(async () => ({ status: 'success', amount: 1685, currency: 'GHS', paid_at: '2026-12-14T10:00:00Z', ...over }))

describe('platform billing', () => {
  beforeEach(() => vi.stubEnv('PLATFORM_PAYSTACK_SECRET_KEY', 'sk_test_abc123'))
  afterEach(() => vi.unstubAllEnvs())

  it('only accepts a real-looking secret key and Paystack currencies', () => {
    expect(platformPaystackKey()).toBe('sk_test_abc123')
    expect(canPayOnline('GHS')).toBe(true)
    expect(canPayOnline('AED')).toBe(false)
    vi.stubEnv('PLATFORM_PAYSTACK_SECRET_KEY', 'pk_test_nope')
    expect(platformPaystackKey()).toBeNull()
    expect(canPayOnline('GHS')).toBe(false)
  })

  it('marks the invoice paid when Paystack confirms the exact amount', async () => {
    const { db, updates } = fakeDb(invoice())
    const r = await confirmInvoicePayment(db, 'wcb_abc', ok())
    expect(r.result).toBe('paid')
    expect(updates[0]).toMatchObject({ status: 'paid', paid_method: 'paystack' })
  })

  it('refuses a short or wrong-currency payment', async () => {
    for (const over of [{ amount: 1000 }, { currency: 'NGN' }]) {
      const { db, updates } = fakeDb(invoice())
      expect((await confirmInvoicePayment(db, 'wcb_abc', ok(over))).result).toBe('mismatch')
      expect(updates).toHaveLength(0)
    }
  })

  it('waits while Paystack has no successful charge', async () => {
    const { db, updates } = fakeDb(invoice())
    expect((await confirmInvoicePayment(db, 'wcb_abc', ok({ status: 'abandoned' }))).result).toBe('pending')
    expect((await confirmInvoicePayment(db, 'wcb_abc', vi.fn(async () => null))).result).toBe('pending')
    expect(updates).toHaveLength(0)
  })

  it('is safe to run twice and ignores other references', async () => {
    const { db } = fakeDb({ ...invoice(), status: 'paid' })
    const verify = ok()
    expect((await confirmInvoicePayment(db, 'wcb_abc', verify)).result).toBe('already_paid')
    expect(verify).not.toHaveBeenCalled()
    expect((await confirmInvoicePayment(fakeDb(invoice()).db, 'wcr_customer', ok())).result).toBe('not_found')
  })

  it('does nothing without a platform key', async () => {
    vi.stubEnv('PLATFORM_PAYSTACK_SECRET_KEY', '')
    expect((await confirmInvoicePayment(fakeDb(invoice()).db, 'wcb_abc', ok())).result).toBe('unavailable')
  })
})
