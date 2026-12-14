import { describe, expect, it } from 'vitest'
import {
  cartSummaryText,
  clip,
  computeTotals,
  customerUpdateText,
  matchesKeyword,
  nextStatus,
  parseQuantity,
  parseYesNo,
  trackingText,
} from './logic'
import { parseItem, parseSettings } from './validate'

const burger = { name: 'Beef Patty Burger', unit_price_minor: 900, quantity: 2 }
const fries = { name: 'Fries + drink', unit_price_minor: 600, quantity: 1 }

describe('computeTotals', () => {
  it('adds the delivery fee only for delivery', () => {
    expect(computeTotals([burger, fries], 'delivery', 300)).toEqual({ subtotal: 2400, deliveryFee: 300, total: 2700 })
    expect(computeTotals([burger, fries], 'pickup', 300)).toEqual({ subtotal: 2400, deliveryFee: 0, total: 2400 })
    expect(computeTotals([burger], null, 300).total).toBe(1800)
  })
})

describe('parseQuantity', () => {
  it.each([
    ['2', 2],
    ['2 please', 2],
    ['x3', 3],
    ['two', 2],
    ['Ten', 10],
    ['50', 50],
  ])('%s → %s', (input, n) => expect(parseQuantity(input)).toBe(n))

  it.each(['0', '51', 'lots', '', '-1'])('rejects %s', (input) => expect(parseQuantity(input)).toBeNull())
})

describe('matchesKeyword', () => {
  const words = ['hi', 'hello', 'menu']
  it('matches the whole message, ignoring case and punctuation', () => {
    expect(matchesKeyword('Hi!', words)).toBe(true)
    expect(matchesKeyword('  MENU ', words)).toBe(true)
    expect(matchesKeyword('hi, are you open?', words)).toBe(false)
    expect(matchesKeyword('', words)).toBe(false)
  })
})

describe('parseYesNo', () => {
  it('keeps the kitchen request after a yes', () => {
    expect(parseYesNo('Yes please! And no onions')).toEqual({ answer: true, note: 'no onions' })
  })
  it('reads a plain no', () => {
    expect(parseYesNo('No thanks')).toEqual({ answer: false, note: '' })
  })
  it('does not read "no onions" as declining', () => {
    expect(parseYesNo('no onions').answer).toBeNull()
  })
  it('returns null for anything else', () => {
    expect(parseYesNo('what sizes do you have').answer).toBeNull()
  })
})

describe('nextStatus', () => {
  it('walks a delivery order through every step', () => {
    expect(nextStatus('placed', 'accept', 'delivery')).toBe('accepted')
    expect(nextStatus('accepted', 'ready', 'delivery')).toBe('ready')
    expect(nextStatus('ready', 'complete', 'delivery')).toBeNull()
    expect(nextStatus('ready', 'dispatch', 'delivery')).toBe('out_for_delivery')
    expect(nextStatus('out_for_delivery', 'complete', 'delivery')).toBe('completed')
  })
  it('lets a pickup order complete from ready, with no rider step', () => {
    expect(nextStatus('ready', 'dispatch', 'pickup')).toBeNull()
    expect(nextStatus('ready', 'complete', 'pickup')).toBe('completed')
  })
  it('refuses to skip steps or reopen finished orders', () => {
    expect(nextStatus('placed', 'ready', 'pickup')).toBeNull()
    expect(nextStatus('completed', 'cancel', 'pickup')).toBeNull()
    expect(nextStatus('cart', 'accept', null)).toBeNull()
  })
})

describe('customer messages', () => {
  it('tells the customer the ready time on accept', () => {
    expect(customerUpdateText('accepted', { order_number: 208, fulfilment: 'delivery', ready_minutes: 25 })).toContain('#208')
    expect(customerUpdateText('accepted', { order_number: 208, fulfilment: 'delivery', ready_minutes: 25 })).toContain('25 min')
  })
  it('tracking counts down from the accepted time', () => {
    const accepted = new Date(Date.UTC(2026, 0, 1, 12, 0)).toISOString()
    const now = Date.UTC(2026, 0, 1, 12, 10)
    expect(
      trackingText({ status: 'accepted', order_number: 7, fulfilment: 'pickup', ready_minutes: 25, accepted_at: accepted }, now),
    ).toContain('15 min')
  })
  it('summary shows subtotal, delivery and total', () => {
    const text = cartSummaryText([burger, fries], 'USD', { fulfilment: 'delivery', deliveryFeeMinor: 300, note: 'no onions' })
    expect(text).toContain('2 x Beef Patty Burger  $18.00')
    expect(text).toContain('Delivery: $3.00')
    expect(text).toContain('Total: $27.00')
    expect(text).toContain('Note: no onions')
  })
})

describe('clip', () => {
  it('trims to the limit with an ellipsis', () => {
    expect(clip('abcdef', 4)).toBe('abc…')
    expect(clip('abc', 4)).toBe('abc')
  })
})

describe('validation', () => {
  const cat = '11111111-1111-4111-8111-111111111111'
  it('accepts an item and converts the price to minor units', () => {
    const r = parseItem({ category_id: cat, name: 'Beef Patty Burger', price: '9.50', description: 'Cheese' })
    expect(r).toEqual({ ok: true, value: { category_id: cat, name: 'Beef Patty Burger', description: 'Cheese', price_minor: 950 } })
  })
  it('rejects names longer than WhatsApp allows', () => {
    expect(parseItem({ category_id: cat, name: 'x'.repeat(25), price: '9' }).ok).toBe(false)
  })
  it('rejects photo links that are not ours or https', () => {
    expect(parseItem({ image_url: 'javascript:alert(1)' }, true).ok).toBe(false)
    expect(parseItem({ image_url: '/api/media/flow-media/account-x/a.png' }, true).ok).toBe(true)
  })
  it('requires at least one fulfilment and one payment option', () => {
    const base = {
      trigger_keywords: 'hi, menu',
      currency: 'usd',
      delivery_enabled: true,
      pickup_enabled: false,
      delivery_fee: '3',
      cash_enabled: true,
      online_enabled: false,
      default_ready_minutes: 25,
    }
    const ok = parseSettings(base)
    expect(ok.ok && ok.value.trigger_keywords).toEqual(['hi', 'menu'])
    expect(ok.ok && ok.value.currency).toBe('USD')
    expect(ok.ok && ok.value.delivery_fee_minor).toBe(300)
    expect(parseSettings({ ...base, delivery_enabled: false }).ok).toBe(false)
    expect(parseSettings({ ...base, cash_enabled: false }).ok).toBe(false)
    expect(parseSettings({ ...base, review_url: 'http://insecure' }).ok).toBe(false)
  })
})
