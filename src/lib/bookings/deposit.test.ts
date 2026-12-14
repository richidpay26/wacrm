import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/flows/meta-send', () => ({ engineSendText: async () => ({}) }))

const { depositFor } = await import('./deposit')
const { holdLabel } = await import('./chat')
const { DEFAULT_BOOKING_SETTINGS, parseBookingSettings } = await import('./validate')

const rule = (kind: 'none' | 'percent' | 'fixed', percent = 0, fixed = 0) => ({
  deposit_kind: kind,
  deposit_percent: percent,
  deposit_fixed_minor: fixed,
})

describe('depositFor', () => {
  it('asks nothing when deposits are off or the service is free', () => {
    expect(depositFor(rule('none'), 15000)).toBe(0)
    expect(depositFor(rule('percent', 50), 0)).toBe(0)
    expect(depositFor(rule('fixed', 0, 2000), 0)).toBe(0)
  })
  it('takes a share of the price, rounded to the minor unit', () => {
    expect(depositFor(rule('percent', 50), 15000)).toBe(7500)
    expect(depositFor(rule('percent', 33), 1000)).toBe(330)
    expect(depositFor(rule('percent', 100), 15000)).toBe(15000)
    expect(depositFor(rule('percent', 50), null)).toBe(0)
  })
  it('uses the fixed amount, never more than the price', () => {
    expect(depositFor(rule('fixed', 0, 2000), 15000)).toBe(2000)
    expect(depositFor(rule('fixed', 0, 2000), 1500)).toBe(1500)
    expect(depositFor(rule('fixed', 0, 2000), null)).toBe(2000)
  })
})

describe('deposit settings', () => {
  const base = { ...DEFAULT_BOOKING_SETTINGS }
  const parse = (p: Record<string, unknown>) => parseBookingSettings({ ...base, ...p })
  it('defaults to no deposit with a 30 minute hold', () => {
    const r = parse({})
    expect(r.ok && [r.value.deposit_kind, r.value.deposit_hold_minutes]).toEqual(['none', 30])
  })
  it('reads a percent or a fixed amount', () => {
    const p = parse({ deposit_kind: 'percent', deposit_percent: '25' })
    expect(p.ok && [p.value.deposit_percent, p.value.deposit_fixed_minor]).toEqual([25, 0])
    const f = parse({ deposit_kind: 'fixed', deposit_fixed: '20.50', deposit_percent: 40 })
    expect(f.ok && [f.value.deposit_fixed_minor, f.value.deposit_percent]).toEqual([2050, 0])
  })
  it('explains what is wrong', () => {
    const err = (p: Record<string, unknown>) => {
      const r = parse(p)
      return r.ok ? null : r.error
    }
    expect(err({ deposit_kind: 'percent', deposit_percent: 0 })).toMatch(/1 to 100 percent/)
    expect(err({ deposit_kind: 'percent', deposit_percent: 150 })).toMatch(/1 to 100 percent/)
    expect(err({ deposit_kind: 'fixed', deposit_fixed: '' })).toMatch(/deposit amount/)
    expect(err({ deposit_kind: 'fixed', deposit_fixed: 'abc' })).toMatch(/deposit amount/)
    expect(err({ deposit_hold_minutes: 5 })).toMatch(/10 to 1440/)
  })
  it('treats an unknown kind as no deposit', () => {
    const r = parse({ deposit_kind: 'bitcoin' })
    expect(r.ok && r.value.deposit_kind).toBe('none')
  })
})

describe('holdLabel', () => {
  it('reads naturally', () => {
    expect(holdLabel(30)).toBe('30 minutes')
    expect(holdLabel(60)).toBe('1 hour')
    expect(holdLabel(240)).toBe('4 hours')
    expect(holdLabel(1440)).toBe('24 hours')
  })
})
