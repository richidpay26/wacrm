import { describe, expect, it } from 'vitest'
import { dayLabel, freeDays, freeSlots, isFreeSlot, timeLabel, whenLabel, type SlotRules } from './slots'

const rules = (p: Partial<SlotRules> = {}): SlotRules => ({
  hours: { mon: [['09:00', '11:00']], tue: [['09:00', '11:00']] },
  tz: 'UTC',
  step: 30,
  capacity: 1,
  minNoticeMinutes: 0,
  maxDaysAhead: 7,
  ...p,
})
// Monday 14 December 2026, 06:00 UTC.
const MON_EARLY = new Date(Date.UTC(2026, 11, 14, 6))
const hhmm = (ds: Date[], tz = 'UTC') => ds.map((d) => timeLabel(d, tz))

describe('freeSlots', () => {
  it('starts on the grid and fits the whole appointment before closing', () => {
    expect(hhmm(freeSlots(rules(), '2026-12-14', 30, [], MON_EARLY))).toEqual(['09:00', '09:30', '10:00', '10:30'])
    expect(hhmm(freeSlots(rules(), '2026-12-14', 60, [], MON_EARLY))).toEqual(['09:00', '09:30', '10:00'])
  })
  it('has nothing on a closed day', () => {
    expect(freeSlots(rules(), '2026-12-16', 30, [], MON_EARLY)).toEqual([])
  })
  it('respects the notice period', () => {
    const now = new Date(Date.UTC(2026, 11, 14, 8, 45))
    expect(hhmm(freeSlots(rules({ minNoticeMinutes: 60 }), '2026-12-14', 30, [], now))).toEqual(['10:00', '10:30'])
  })
  it('blocks times that overlap a booking, up to the capacity', () => {
    const busy = [{ starts_at: '2026-12-14T09:30:00Z', ends_at: '2026-12-14T10:30:00Z' }]
    expect(hhmm(freeSlots(rules(), '2026-12-14', 30, busy, MON_EARLY))).toEqual(['09:00', '10:30'])
    expect(hhmm(freeSlots(rules(), '2026-12-14', 60, busy, MON_EARLY))).toEqual([])
    expect(hhmm(freeSlots(rules({ capacity: 2 }), '2026-12-14', 30, busy, MON_EARLY))).toEqual(['09:00', '09:30', '10:00', '10:30'])
  })
  it('works in the business timezone, including the day the clocks change', () => {
    const london = rules({ tz: 'Europe/London', hours: { sun: [['09:00', '10:00']] } })
    // 29 March 2026: UK clocks go forward, 09:00 local is 08:00 UTC.
    const s = freeSlots(london, '2026-03-29', 30, [], new Date(Date.UTC(2026, 2, 28)))
    expect(s.map((d) => d.toISOString())).toEqual(['2026-03-29T08:00:00.000Z', '2026-03-29T08:30:00.000Z'])
    const accra = rules({ tz: 'Asia/Kolkata' })
    expect(freeSlots(accra, '2026-12-14', 30, [], new Date(Date.UTC(2026, 11, 13)))[0].toISOString()).toBe('2026-12-14T03:30:00.000Z')
  })
  it('handles hours that run past midnight', () => {
    const late = rules({ hours: { sat: [['22:00', '02:00']] }, step: 60 })
    expect(hhmm(freeSlots(late, '2026-12-19', 60, [], MON_EARLY))).toEqual(['22:00', '23:00', '00:00', '01:00'])
  })
})

describe('freeDays and isFreeSlot', () => {
  it('lists only days with room, within the booking window', () => {
    expect(freeDays(rules(), 30, [], MON_EARLY)).toEqual([
      { day: '2026-12-14', count: 4 },
      { day: '2026-12-15', count: 4 },
    ])
    expect(freeDays(rules({ maxDaysAhead: 1 }), 30, [], MON_EARLY)).toEqual([{ day: '2026-12-14', count: 4 }])
  })
  it('re-checks one exact time', () => {
    const at = new Date('2026-12-14T09:30:00Z')
    expect(isFreeSlot(rules(), at, 30, [], MON_EARLY)).toBe(true)
    expect(isFreeSlot(rules(), new Date('2026-12-14T09:10:00Z'), 30, [], MON_EARLY)).toBe(false)
    expect(isFreeSlot(rules(), at, 30, [{ starts_at: '2026-12-14T09:00:00Z', ends_at: '2026-12-14T10:00:00Z' }], MON_EARLY)).toBe(false)
  })
  it('labels days and times for the chat', () => {
    expect(dayLabel('2026-12-14')).toBe('Mon 14 Dec')
    expect(whenLabel('2026-12-14T09:30:00Z', 'UTC')).toBe('Mon 14 Dec at 09:30')
  })
})
