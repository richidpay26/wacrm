import { describe, expect, it } from 'vitest'
import {
  cartSummaryText,
  clip,
  computeTotals,
  choiceTitle,
  customerUpdateText,
  lineName,
  matchChoice,
  matchesKeyword,
  nextStatus,
  parseQuantity,
  parseYesNo,
  readOptions,
  trackingText,
} from './logic'
import { parseItem, parseOptions, parseSettings } from './validate'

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

describe('item choices', () => {
  const protein = [
    { name: 'Chicken', extra_minor: 0 },
    { name: 'Tilapia', extra_minor: 600 },
    { name: 'Goat', extra_minor: 800 },
  ]

  it.each([
    ['Goat', 2],
    ['goat please', 2],
    ['I want the tilapia', 1],
    ['3', 2],
    ['1', 0],
    ['4', null],
    ['fish', null],
    ['chicken or goat', null],
    ['', null],
  ])('matchChoice(%j) → %j', (text, want) => {
    expect(matchChoice(text, protein)).toBe(want)
  })

  it('reads stored options defensively', () => {
    expect(readOptions(null)).toBeNull()
    expect(readOptions({ choices: [] })).toBeNull()
    expect(readOptions({ choices: [{ name: ' Goat ', extra_minor: '800' }, { nope: 1 }] })).toEqual({
      label: 'Choose one',
      choices: [{ name: 'Goat', extra_minor: 800 }],
    })
    expect(readOptions({ label: 'Protein', choices: [{ name: 'Fish', extra_minor: -5 }] })?.choices[0].extra_minor).toBe(0)
  })

  it('names lines and buttons', () => {
    expect(lineName('Waakye', 'Tilapia')).toBe('Waakye (Tilapia)')
    expect(lineName('Waakye', null)).toBe('Waakye')
    expect(choiceTitle(protein[1], 'USD')).toBe('Tilapia +$6.00')
    expect(choiceTitle(protein[0], 'USD')).toBe('Chicken')
  })

  it('validates choices from the menu editor', () => {
    expect(parseOptions(null)).toEqual({ ok: true, value: null })
    expect(parseOptions({ label: '', choices: [{ name: '', extra: '' }] })).toEqual({ ok: true, value: null })
    expect(parseOptions({ label: 'Choose your protein', choices: [{ name: 'Chicken', extra: '' }, { name: 'Goat', extra: '8' }] })).toEqual({
      ok: true,
      value: { label: 'Choose your protein', choices: [{ name: 'Chicken', extra_minor: 0 }, { name: 'Goat', extra_minor: 800 }] },
    })
    expect(parseOptions({ choices: [{ name: 'Goat', extra: '' }] }).ok).toBe(false)
    expect(parseOptions({ choices: [{ name: 'Goat' }, { name: 'goat' }] }).ok).toBe(false)
    expect(parseOptions({ choices: [{ name: 'A very long choice name' }, { name: 'B' }] }).ok).toBe(false)
    expect(parseOptions({ choices: [{ name: 'A', extra: 'abc' }, { name: 'B' }] }).ok).toBe(false)
    expect(parseItem({ options: null }, true)).toEqual({ ok: true, value: { options: null } })
  })
})

describe('clip', () => {
  it('counts the way WhatsApp does, so emoji titles fit', () => {
    const t = clip('🛵 Delivery +AED 10.00', 20)
    expect(t.length).toBeLessThanOrEqual(20)
    expect(t.endsWith('…')).toBe(true)
    expect(clip('🛵🛵🛵', 4)).toBe('🛵…') // never half an emoji
    expect(clip('short', 20)).toBe('short')
  })
})

describe('delivery details', () => {
  it('reads a phone number a customer types for the rider', async () => {
    const { parseContactPhone } = await import('./logic')
    expect(parseContactPhone('050 123 4567')).toBe('0501234567')
    expect(parseContactPhone('+971 (50) 123-4567')).toBe('+971501234567')
    expect(parseContactPhone('yes')).toBeNull()
    expect(parseContactPhone('12345')).toBeNull()
    expect(parseContactPhone('+1234567890123456')).toBeNull()
  })

  it('shows stored numbers with a plus but leaves local ones alone', async () => {
    const { displayPhone } = await import('./logic')
    expect(displayPhone('971501234567')).toBe('+971501234567')
    expect(displayPhone('0501234567')).toBe('0501234567')
    expect(displayPhone('+233241234567')).toBe('+233241234567')
  })

  it('labels a pin and links it to the map', async () => {
    const { pinLabel, mapsLink } = await import('./logic')
    expect(pinLabel({ name: 'Marina Mall', address: 'Dubai Marina' })).toBe('Marina Mall, Dubai Marina')
    expect(pinLabel({ name: 'Same', address: 'Same' })).toBe('Same')
    expect(pinLabel({})).toBe('Pinned location')
    expect(mapsLink(5.6037, -0.187)).toBe('https://maps.google.com/?q=5.603700,-0.187000')
  })

  it('understands rider shift commands only as whole messages', async () => {
    const { parseRiderCommand } = await import('./logic')
    expect(parseRiderCommand('Start')).toBe('start')
    expect(parseRiderCommand('on duty')).toBe('start')
    expect(parseRiderCommand('STOP!')).toBe('stop')
    expect(parseRiderCommand('start my order please')).toBeNull()
  })

  it('writes the rider job with the cash to collect, or none when paid', async () => {
    const { riderJobText } = await import('./logic')
    const job = {
      order_number: 12, business_name: 'Patty Lane', lines: [{ name: 'Waakye (Goat)', quantity: 2, unit_price_minor: 4600 }],
      note: 'no onions', currency: 'USD', total_minor: 9500, payment_status: 'unpaid' as const, customer_name: 'Ama',
      contact_phone: '971501234567', address: 'Flat 601, Marina Mall', location_lat: 25.0763, location_lng: 55.1336,
    }
    const text = riderJobText(job)
    expect(text).toContain('order #12')
    expect(text).toContain('2 x Waakye (Goat)')
    expect(text).toContain('Collect $95.00 cash')
    expect(text).toContain('Ama, +971501234567')
    expect(text).toContain('https://maps.google.com/?q=25.076300,55.133600')
    expect(riderJobText({ ...job, payment_status: 'paid' })).toContain('Already paid. Collect nothing.')
  })

  it('thanks the customer by business name and names the rider', async () => {
    const { customerUpdateText } = await import('./logic')
    const o = { order_number: 9, fulfilment: 'delivery' as const }
    expect(customerUpdateText('completed', o, { businessName: 'Patty Lane' })).toContain('Thank you for ordering from Patty Lane!')
    expect(customerUpdateText('out_for_delivery', o, { riderName: 'Kofi', riderPhone: '233241234567' })).toBe(
      '🛵 Kofi is on the way with order #9! You can reach them on +233241234567.',
    )
  })
})
