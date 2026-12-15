import { describe, expect, it } from 'vitest'
import { parseSubscriptionChange, planPatchFor } from './subscription-admin'

const NOW = new Date('2027-01-10T12:00:00Z')
const DAY = 86_400_000
const iso = (d: number) => new Date(NOW.getTime() + d * DAY).toISOString()
const sub = (o: Record<string, string | null> = {}) => ({ billing_mode: 'subscription', trial_ends_at: null, paid_until: null, ...o })

describe('parseSubscriptionChange', () => {
  it('accepts valid changes and rejects the rest', () => {
    expect(parseSubscriptionChange({ action: 'extend_trial', days: 7 })).toEqual({ action: 'extend_trial', days: 7 })
    expect(parseSubscriptionChange({ action: 'add_months', months: '2' })).toEqual({ action: 'add_months', months: 2 })
    expect(parseSubscriptionChange({ action: 'set_mode', mode: 'managed' })).toEqual({ action: 'set_mode', mode: 'managed' })
    expect(typeof parseSubscriptionChange({ action: 'extend_trial', days: 0 })).toBe('string')
    expect(typeof parseSubscriptionChange({ action: 'extend_trial', days: 91 })).toBe('string')
    expect(typeof parseSubscriptionChange({ action: 'add_months', months: 1.5 })).toBe('string')
    expect(typeof parseSubscriptionChange({ action: 'set_mode', mode: 'free' })).toBe('string')
    expect(typeof parseSubscriptionChange({ action: 'delete' })).toBe('string')
  })
})

describe('planPatchFor', () => {
  it('extends a running trial from its end', () => {
    expect(planPatchFor({ action: 'extend_trial', days: 7 }, sub({ trial_ends_at: iso(2) }), NOW)).toEqual({ trial_ends_at: iso(9) })
  })
  it('extends an ended trial from today', () => {
    expect(planPatchFor({ action: 'extend_trial', days: 7 }, sub({ trial_ends_at: iso(-5) }), NOW)).toEqual({ trial_ends_at: iso(7) })
  })
  it('adds calendar months after the trial or paid period', () => {
    expect(planPatchFor({ action: 'add_months', months: 1 }, sub({ trial_ends_at: iso(2) }), NOW)).toEqual({
      paid_until: '2027-02-12T12:00:00.000Z',
    })
    expect(planPatchFor({ action: 'add_months', months: 1 }, sub({ paid_until: '2027-01-31T00:00:00.000Z' }), NOW)).toEqual({
      paid_until: '2027-02-28T00:00:00.000Z',
    })
  })
  it('refuses trial and month changes on a managed business', () => {
    expect(typeof planPatchFor({ action: 'extend_trial', days: 7 }, { billing_mode: 'managed' }, NOW)).toBe('string')
    expect(typeof planPatchFor({ action: 'add_months', months: 1 }, null, NOW)).toBe('string')
  })
  it('gives a fresh trial when moving to subscription without access', () => {
    expect(planPatchFor({ action: 'set_mode', mode: 'subscription' }, { billing_mode: 'managed' }, NOW)).toEqual({
      billing_mode: 'subscription',
      trial_ends_at: iso(14),
    })
    expect(planPatchFor({ action: 'set_mode', mode: 'subscription' }, { billing_mode: 'managed', paid_until: iso(10) }, NOW)).toEqual({
      billing_mode: 'subscription',
    })
    expect(planPatchFor({ action: 'set_mode', mode: 'managed' }, sub(), NOW)).toEqual({ billing_mode: 'managed' })
  })
})
