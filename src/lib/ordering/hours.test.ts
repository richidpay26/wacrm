import { describe, expect, it } from 'vitest'
import {
  addDays,
  closedText,
  isOpenAt,
  isValidTimeZone,
  localDate,
  localHour,
  nextOpening,
  parseOpeningHours,
  startOfLocalDay,
  type OpeningHours,
} from './hours'

// Monday 14 Dec 2026.
const at = (iso: string) => new Date(iso)
const WEEK: OpeningHours = {
  mon: [['11:00', '22:00']],
  tue: [['11:00', '22:00']],
  fri: [['18:00', '02:00']],
  sat: [['10:00', '14:00'], ['17:00', '23:00']],
}

describe('business time', () => {
  it('knows the local day and hour in the business timezone', () => {
    expect(localDate('2026-12-14T21:30:00Z', 'Asia/Dubai')).toBe('2026-12-15')
    expect(localDate('2026-12-14T21:30:00Z', 'Africa/Accra')).toBe('2026-12-14')
    expect(localHour('2026-12-14T21:30:00Z', 'Asia/Dubai')).toBe(1)
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })

  it('finds the instant a local day starts, across a clock change', () => {
    expect(startOfLocalDay('2026-12-14', 'Asia/Dubai').toISOString()).toBe('2026-12-13T20:00:00.000Z')
    expect(startOfLocalDay('2026-03-29', 'Europe/London').toISOString()).toBe('2026-03-29T00:00:00.000Z')
    expect(startOfLocalDay('2026-03-30', 'Europe/London').toISOString()).toBe('2026-03-29T23:00:00.000Z')
  })

  it('validates timezones and opening hours', () => {
    expect(isValidTimeZone('Asia/Dubai')).toBe(true)
    expect(isValidTimeZone('Mars/Base')).toBe(false)
    expect(parseOpeningHours(null)).toBeNull()
    expect(parseOpeningHours({ mon: [['09:00', '17:00']], tue: [] })).toEqual({ mon: [['09:00', '17:00']], tue: [] })
    expect(() => parseOpeningHours({ mon: [['9am', '5pm']] })).toThrow('09:00')
    expect(() => parseOpeningHours({ mon: [['09:00', '09:00']] })).toThrow('same')
  })

  it('is open inside the hours, closed outside, and always open with no hours', () => {
    const tz = 'Asia/Dubai'
    expect(isOpenAt(null, tz, at('2026-12-14T03:00:00Z'))).toBe(true)
    expect(isOpenAt(WEEK, tz, at('2026-12-14T07:00:00Z'))).toBe(true) // Mon 11:00
    expect(isOpenAt(WEEK, tz, at('2026-12-14T06:59:00Z'))).toBe(false) // Mon 10:59
    expect(isOpenAt(WEEK, tz, at('2026-12-14T18:00:00Z'))).toBe(false) // Mon 22:00
    expect(isOpenAt(WEEK, tz, at('2026-12-16T08:00:00Z'))).toBe(false) // Wed: closed all day
  })

  it('handles late hours that run past midnight and split days', () => {
    const tz = 'Asia/Dubai'
    expect(isOpenAt(WEEK, tz, at('2026-12-18T20:00:00Z'))).toBe(true) // Sat 00:00, Fri's late span
    expect(isOpenAt(WEEK, tz, at('2026-12-18T22:30:00Z'))).toBe(false) // Sat 02:30
    expect(isOpenAt(WEEK, tz, at('2026-12-19T06:00:00Z'))).toBe(true) // Sat 10:00
    expect(isOpenAt(WEEK, tz, at('2026-12-19T11:00:00Z'))).toBe(false) // Sat 15:00, the gap
    expect(isOpenAt(WEEK, tz, at('2026-12-19T14:00:00Z'))).toBe(true) // Sat 18:00
  })

  it('says when it opens next', () => {
    const tz = 'Asia/Dubai'
    expect(nextOpening(WEEK, tz, at('2026-12-14T04:00:00Z'))).toBe('today at 11:00') // Mon 08:00
    expect(nextOpening(WEEK, tz, at('2026-12-14T19:00:00Z'))).toBe('tomorrow at 11:00') // Mon 23:00
    expect(nextOpening(WEEK, tz, at('2026-12-16T05:00:00Z'))).toBe('on Friday at 18:00') // Wed
    expect(nextOpening({}, tz, at('2026-12-16T05:00:00Z'))).toBeNull()
  })

  it('writes the closed message, preferring the business own words', () => {
    const base = { businessName: "Hajara's Food Hub", hours: WEEK, tz: 'Asia/Dubai', at: at('2026-12-14T04:00:00Z') }
    expect(closedText({ ...base, closedMessage: '' })).toBe(
      `Hajara's Food Hub is closed right now. We open again today at 11:00. Send "menu" then to order. 🙏`,
    )
    expect(closedText({ ...base, closedMessage: 'Back soon!' })).toBe('Back soon!')
  })
})
