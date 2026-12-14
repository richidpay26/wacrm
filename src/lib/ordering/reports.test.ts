import { describe, expect, it } from 'vitest'
import { cashHeld, csvField, minorToDecimal, previousPeriod, resolvePeriod, summarize, toCsv, type ReportOrder } from './reports'

const TZ = 'Asia/Dubai'
const NOW = new Date('2026-12-14T08:00:00Z') // Mon 12:00 in Dubai

let n = 0
function order(p: Partial<ReportOrder>): ReportOrder {
  n++
  return {
    id: `o${n}`, order_number: n, status: 'completed', fulfilment: 'delivery', payment_method: 'cash',
    subtotal_minor: 6000, delivery_fee_minor: 1000, total_minor: 7000, placed_at: '2026-12-14T07:00:00Z',
    accepted_at: null, ready_at: null, dispatched_at: null, completed_at: null, rider_id: null, cash_settled_at: null,
    contact_id: 'c1', order_items: [{ name: 'Waakye (Goat)', quantity: 1, unit_price_minor: 6000 }], ...p,
  }
}

describe('periods', () => {
  it('turns a period into local days', () => {
    expect(resolvePeriod('today', TZ, NOW)).toEqual({ from: '2026-12-14', to: '2026-12-14', days: ['2026-12-14'] })
    expect(resolvePeriod('yesterday', TZ, NOW)?.from).toBe('2026-12-13')
    expect(resolvePeriod('7d', TZ, NOW)?.days).toHaveLength(7)
    expect(resolvePeriod('7d', TZ, NOW)?.from).toBe('2026-12-08')
    const feb = resolvePeriod('month', TZ, NOW, '2027-02')!
    expect([feb.from, feb.to, feb.days.length]).toEqual(['2027-02-01', '2027-02-28', 28])
    expect(resolvePeriod('month', TZ, NOW, 'junk')?.from).toBe('2026-12-01')
    expect(resolvePeriod('forever', TZ, NOW)).toBeNull()
  })

  it('finds the period before, for comparison', () => {
    expect(previousPeriod('today', resolvePeriod('today', TZ, NOW)!).from).toBe('2026-12-13')
    const week = previousPeriod('7d', resolvePeriod('7d', TZ, NOW)!)
    expect([week.from, week.to]).toEqual(['2026-12-01', '2026-12-07'])
    const jan = previousPeriod('month', resolvePeriod('month', TZ, NOW, '2027-03')!)
    expect([jan.from, jan.to, jan.days.length]).toEqual(['2027-02-01', '2027-02-28', 28])
  })
})

describe('summarize', () => {
  it('adds up sales by local day and hour, apart from cancelled orders', () => {
    const p = resolvePeriod('7d', TZ, NOW)!
    const orders = [
      order({}),
      order({ payment_method: 'online', total_minor: 5000, subtotal_minor: 5000, delivery_fee_minor: 0, fulfilment: 'pickup', contact_id: 'c2',
        order_items: [{ name: 'Jollof rice', quantity: 2, unit_price_minor: 2500 }] }),
      order({ status: 'cancelled', total_minor: 4000 }),
      order({ status: 'accepted' }),
      // 21:30 UTC on the 13th is already the 14th in Dubai.
      order({ placed_at: '2026-12-13T21:30:00Z' }),
      // Outside the period.
      order({ placed_at: '2026-12-01T10:00:00Z' }),
    ]
    const s = summarize(orders, p, TZ)
    expect(s.totals).toMatchObject({
      orders: 4, sales_minor: 26000, food_minor: 23000, delivery_minor: 3000, cash_minor: 21000, online_minor: 5000,
      cancelled: 1, cancelled_minor: 4000, open: 1, customers: 2, pickup_orders: 1, delivery_orders: 3, avg_order_minor: 6500,
    })
    const today = s.days.find((d) => d.date === '2026-12-14')!
    expect(today.orders).toBe(4)
    expect(s.days.find((d) => d.date === '2026-12-13')!.orders).toBe(0)
    expect(s.hours[11].orders).toBe(3)
    expect(s.hours[1].orders).toBe(1)
    expect(s.top_items[0]).toEqual({ name: 'Waakye (Goat)', quantity: 3, sales_minor: 18000 })
  })

  it('times the kitchen and the riders', () => {
    const p = resolvePeriod('today', TZ, NOW)!
    const s = summarize(
      [
        order({ rider_id: 'r1', accepted_at: '2026-12-14T07:00:00Z', ready_at: '2026-12-14T07:20:00Z', dispatched_at: '2026-12-14T07:25:00Z', completed_at: '2026-12-14T07:55:00Z' }),
        order({ rider_id: 'r1', payment_method: 'online', dispatched_at: '2026-12-14T07:25:00Z', completed_at: '2026-12-14T07:45:00Z' }),
      ],
      p,
      TZ,
    )
    expect(s.totals.avg_prep_minutes).toBe(20)
    expect(s.totals.avg_delivery_minutes).toBe(25)
    expect(s.riders).toEqual([{ rider_id: 'r1', deliveries: 2, avg_delivery_minutes: 25, cash_minor: 7000 }])
  })
})

describe('cash with riders', () => {
  it('counts completed cash deliveries not yet handed in', () => {
    const held = cashHeld([
      order({ rider_id: 'r1' }),
      order({ rider_id: 'r1', total_minor: 3000 }),
      order({ rider_id: 'r1', cash_settled_at: '2026-12-14T09:00:00Z' }),
      order({ rider_id: 'r1', payment_method: 'online' }),
      order({ rider_id: 'r2', status: 'out_for_delivery' }),
      order({}),
    ])
    expect(held).toEqual([{ rider_id: 'r1', orders: 2, cash_minor: 10000 }])
  })
})

describe('csv', () => {
  it('quotes and neutralises spreadsheet formulas', () => {
    expect(csvField('Waakye, Goat')).toBe('"Waakye, Goat"')
    expect(csvField('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(toCsv([['a', 1], [null, 'b']])).toBe('a,1\r\n,b\r\n')
    expect(minorToDecimal(12345)).toBe('123.45')
    expect(minorToDecimal(-5)).toBe('-0.05')
  })
})
