import { describe, expect, it } from 'vitest'
import { DEFAULT_BOOKING_SETTINGS, DEFAULT_HOURS, parseBookingSettings, parseService, readHours } from './validate'

const good = { ...DEFAULT_BOOKING_SETTINGS, trigger_keywords: 'Book, appointment , book' }

describe('booking settings', () => {
  it('accepts the defaults and cleans the opening words', () => {
    const r = parseBookingSettings(good)
    expect(r.ok && r.value.trigger_keywords).toEqual(['book', 'appointment'])
  })
  it('explains what is wrong', () => {
    const err = (p: Record<string, unknown>) => {
      const r = parseBookingSettings({ ...good, ...p })
      return r.ok ? null : r.error
    }
    expect(err({ trigger_keywords: '' })).toMatch(/at least one word/)
    expect(err({ timezone: 'Mars/Base' })).toMatch(/timezone/)
    expect(err({ opening_hours: {} })).toMatch(/at least one day/)
    expect(err({ capacity: 0 })).toMatch(/1 to 50/)
    expect(err({ slot_step_minutes: 2 })).toMatch(/5 to 240/)
    expect(err({ reminder_template: 'Bad Name' })).toMatch(/lowercase/)
    expect(err({ reminder_language: 'english' })).toMatch(/en_US/)
  })
  it('reads bad stored hours as weekdays 9 to 5', () => {
    expect(readHours(null)).toEqual(DEFAULT_HOURS)
    expect(readHours({ mon: 'x' })).toEqual(DEFAULT_HOURS)
    expect(readHours({ sat: [['10:00', '14:00']] })).toEqual({ sat: [['10:00', '14:00']] })
  })
})

describe('services', () => {
  it('parses a price, a free service and no price', () => {
    const p = (price: unknown) => {
      const r = parseService({ name: 'Check-up', duration_minutes: '30', price })
      return r.ok ? r.value.price_minor : r.error
    }
    expect(p('150')).toBe(15000)
    expect(p('0')).toBe(0)
    expect(p('')).toBeNull()
    expect(p('abc')).toMatch(/price/)
  })
  it('needs a name and a sensible length', () => {
    expect(parseService({ name: '', duration_minutes: 30 })).toMatchObject({ ok: false })
    expect(parseService({ name: 'X', duration_minutes: 2 })).toMatchObject({ ok: false })
    expect(parseService({ is_active: false }, true)).toEqual({ ok: true, value: { is_active: false } })
  })
})
