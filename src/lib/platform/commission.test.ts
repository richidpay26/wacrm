import { describe, expect, it } from 'vitest'
import {
  bpsToPercent,
  commissionLines,
  commissionOn,
  dueDate,
  monthHasEnded,
  monthStart,
  percentToBps,
} from './commission'
import { parseNewBusiness } from './businesses'

describe('percentToBps', () => {
  it('reads whole and decimal percents', () => {
    expect(percentToBps('5')).toBe(500)
    expect(percentToBps('5.5')).toBe(550)
    expect(percentToBps(12.25)).toBe(1225)
    expect(percentToBps('0')).toBe(0)
    expect(percentToBps('50')).toBe(5000)
  })
  it('refuses junk and rates over 50%', () => {
    for (const v of ['', '-1', '5.555', 'abc', '51', '100', null, undefined, {}]) expect(percentToBps(v)).toBeNull()
  })
  it('round-trips for display', () => {
    expect(bpsToPercent(550)).toBe('5.5')
    expect(bpsToPercent(500)).toBe('5')
    expect(bpsToPercent(1225)).toBe('12.25')
  })
})

describe('commissionOn', () => {
  it('rounds half up to whole minor units', () => {
    expect(commissionOn(33700, 500)).toBe(1685)
    expect(commissionOn(50, 500)).toBe(3) // 2.5 -> 3
    expect(commissionOn(49, 500)).toBe(2) // 2.45 -> 2
    expect(commissionOn(0, 500)).toBe(0)
    expect(commissionOn(10000, 0)).toBe(0)
  })
})

describe('commissionLines', () => {
  it('counts completed orders only, food total only, per currency', () => {
    const lines = commissionLines(
      [
        { status: 'completed', subtotal_minor: 10000, currency: 'AED' },
        { status: 'completed', subtotal_minor: 5000, currency: 'AED' },
        { status: 'cancelled', subtotal_minor: 9999, currency: 'AED' },
        { status: 'out_for_delivery', subtotal_minor: 7000, currency: 'AED' },
        { status: 'completed', subtotal_minor: 2000, currency: 'GHS' },
      ],
      1000,
    )
    expect(lines).toEqual([
      { currency: 'AED', orders: 2, base_minor: 15000, amount_minor: 1500 },
      { currency: 'GHS', orders: 1, base_minor: 2000, amount_minor: 200 },
    ])
  })
  it('gives no lines when nothing was completed', () => {
    expect(commissionLines([{ status: 'placed', subtotal_minor: 1, currency: 'USD' }], 500)).toEqual([])
  })
})

describe('months', () => {
  it('parses months and knows when one has ended', () => {
    expect(monthStart('2026-11')).toBe('2026-11-01')
    expect(monthStart('2026-13')).toBeNull()
    expect(monthStart('26-11')).toBeNull()
    expect(monthHasEnded('2026-11', '2026-12-01')).toBe(true)
    expect(monthHasEnded('2026-12', '2026-12-31')).toBe(false)
    expect(monthHasEnded('2027-01', '2026-12-31')).toBe(false)
  })
  it('works out due dates across month ends', () => {
    expect(dueDate('2026-12-28')).toBe('2027-01-04')
    expect(dueDate('2026-02-25', 7)).toBe('2026-03-04')
  })
})

describe('parseNewBusiness', () => {
  const good = {
    business_name: 'Mama Kitchen',
    owner_name: 'Ama',
    owner_email: 'Ama@Example.com',
    business_type: 'restaurant',
    commission_percent: '5',
    currency: 'ghs',
    timezone: 'Africa/Accra',
  }
  it('normalises a good form', () => {
    expect(parseNewBusiness(good)).toEqual({
      business_name: 'Mama Kitchen',
      owner_name: 'Ama',
      owner_email: 'ama@example.com',
      business_type: 'restaurant',
      commission_bps: 500,
      currency: 'GHS',
      timezone: 'Africa/Accra',
    })
  })
  it('explains what is wrong', () => {
    expect(parseNewBusiness({ ...good, owner_email: 'nope' })).toMatch(/email/)
    expect(parseNewBusiness({ ...good, commission_percent: '75' })).toMatch(/Commission/)
    expect(parseNewBusiness({ ...good, business_type: 'casino' })).toMatch(/kind/)
    expect(parseNewBusiness({ ...good, timezone: 'Mars/Base' })).toMatch(/timezone/)
    expect(parseNewBusiness({ ...good, currency: 'CEDIS' })).toMatch(/Currency/)
    expect(parseNewBusiness(null)).toMatch(/business name/)
  })
})
