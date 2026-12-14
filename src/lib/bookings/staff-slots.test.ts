import { describe, expect, it } from 'vitest'
import { staffFreeSlots, type SlotRules, type StaffRule } from './slots'
import { parseStaff } from './validate'

const rules: SlotRules = {
  hours: { mon: [['09:00', '10:00']], tue: [['09:00', '10:00']] },
  tz: 'UTC',
  step: 30,
  capacity: 9,
  minNoticeMinutes: 0,
  maxDaysAhead: 7,
}
const now = new Date(Date.UTC(2026, 11, 14, 6))
const A: StaffRule = { id: 'a', name: 'Ama', days: ['mon'] }
const B: StaffRule = { id: 'b', name: 'Kojo', days: ['mon', 'tue'] }
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 14, h, m)).toISOString()
const times = (r: ReturnType<typeof staffFreeSlots>) => r.map((s) => `${s.start.toISOString().slice(11, 16)}:${s.staffIds.join('+')}`)

describe('staffFreeSlots', () => {
  it('lists who is free at each time, ignoring the shared capacity', () => {
    expect(times(staffFreeSlots(rules, '2026-12-14', 30, [A, B], ['a', 'b'], [], now))).toEqual(['09:00:a+b', '09:30:a+b'])
  })
  it('keeps to the days each person works', () => {
    expect(times(staffFreeSlots(rules, '2026-12-15', 30, [A, B], ['a', 'b'], [], now))).toEqual(['09:00:b', '09:30:b'])
  })
  it('one booking takes one person', () => {
    const busy = [{ starts_at: at(9), ends_at: at(9, 30), staff_id: 'a' }]
    expect(times(staffFreeSlots(rules, '2026-12-14', 30, [A, B], ['a', 'b'], busy, now))).toEqual(['09:00:b', '09:30:a+b'])
    expect(times(staffFreeSlots(rules, '2026-12-14', 30, [A, B], ['a', 'b'], busy, now, 'a'))).toEqual(['09:30:a'])
  })
  it('only offers people who do the service, but everyone counts for room', () => {
    const busy = [{ starts_at: at(9), ends_at: at(9, 30), staff_id: null }]
    // Ama does not do this service; Kojo does. An older booking with no person takes one place.
    expect(times(staffFreeSlots(rules, '2026-12-14', 30, [A, B], ['b'], busy, now))).toEqual(['09:00:b', '09:30:b'])
    const both = [...busy, { starts_at: at(9), ends_at: at(9, 30), staff_id: 'a' }]
    expect(times(staffFreeSlots(rules, '2026-12-14', 30, [A, B], ['b'], both, now))).toEqual(['09:30:b'])
  })
})

describe('parseStaff', () => {
  it('cleans days and services', () => {
    const r = parseStaff({ name: ' Dr Ama ', work_days: ['sun', 'mon', 'x'], service_ids: ['11111111-1111-4111-8111-111111111111'] })
    expect(r.ok && r.value).toMatchObject({ name: 'Dr Ama', work_days: ['mon', 'sun'], is_active: true })
  })
  it('explains what is wrong', () => {
    const err = (b: Record<string, unknown>) => {
      const r = parseStaff({ name: 'A', work_days: ['mon'], ...b })
      return r.ok ? null : r.error
    }
    expect(err({ name: '' })).toMatch(/name/)
    expect(err({ name: 'x'.repeat(41) })).toMatch(/40/)
    expect(err({ work_days: [] })).toMatch(/at least one day/)
    expect(err({ service_ids: ['nope'] })).toMatch(/services/)
  })
})
