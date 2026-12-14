/**
 * Free appointment times. Pure (no database), so the WhatsApp chat, the
 * staff screen and the tests share one set of rules:
 *   - a time starts on the slot grid (every `step` minutes from opening)
 *   - the whole appointment fits inside one opening span of that day
 *   - it starts at least `minNotice` minutes from now
 *   - fewer than `capacity` pending or confirmed bookings overlap it
 */
import { addDays, localDate, localParts, localTime, WEEKDAYS, type OpeningHours, type Weekday } from '@/lib/ordering/hours'

export interface Busy {
  starts_at: string
  ends_at: string
}

export interface SlotRules {
  hours: OpeningHours
  tz: string
  step: number
  capacity: number
  minNoticeMinutes: number
  maxDaysAhead: number
}

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

function weekdayOf(ymd: string): Weekday {
  const [y, m, d] = ymd.split('-').map(Number)
  // 2026-12-14 is a Monday; JS getUTCDay: 0 = Sunday.
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return WEEKDAYS[(js + 6) % 7]
}

/** Start times on `ymd` (local calendar day) with room for `duration` minutes. */
export function freeSlots(rules: SlotRules, ymd: string, duration: number, busy: readonly Busy[], now: Date): Date[] {
  const spans = rules.hours[weekdayOf(ymd)] ?? []
  const earliest = now.getTime() + rules.minNoticeMinutes * 60_000
  const step = Math.max(5, rules.step)
  const taken = busy.map((b) => [Date.parse(b.starts_at), Date.parse(b.ends_at)] as const)
  const out: Date[] = []
  const seen = new Set<number>()
  for (const [open, close] of spans) {
    const from = toMin(open)
    let to = toMin(close)
    if (to <= from) to += 24 * 60 // runs past midnight
    for (let m = from; m + duration <= to; m += step) {
      const start = localTime(ymd, m, rules.tz)
      const s = start.getTime()
      if (s < earliest || seen.has(s)) continue
      const e = s + duration * 60_000
      let overlap = 0
      for (const [bs, be] of taken) if (bs < e && be > s) overlap++
      if (overlap >= Math.max(1, rules.capacity)) continue
      seen.add(s)
      out.push(start)
    }
  }
  return out.sort((a, b) => a.getTime() - b.getTime())
}

/** Local days from today up to `maxDaysAhead`, each with how many times are free. Days with none are left out. */
export function freeDays(
  rules: SlotRules,
  duration: number,
  busy: readonly Busy[],
  now: Date,
): { day: string; count: number }[] {
  const today = localDate(now, rules.tz)
  const out: { day: string; count: number }[] = []
  for (let i = 0; i < rules.maxDaysAhead; i++) {
    const day = addDays(today, i)
    const count = freeSlots(rules, day, duration, busy, now).length
    if (count > 0) out.push({ day, count })
  }
  return out
}

/** Is this exact start still bookable? Used again right before booking. */
export function isFreeSlot(rules: SlotRules, start: Date, duration: number, busy: readonly Busy[], now: Date): boolean {
  const day = localDate(start, rules.tz)
  return freeSlots(rules, day, duration, busy, now).some((s) => s.getTime() === start.getTime())
}

/** "Mon 15 Dec" in the business's timezone. */
export function dayLabel(ymd: string, locale = 'en-GB'): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d, 12)),
  )
}

/** "09:30" in the business's timezone. */
export function timeLabel(at: Date | string, tz: string): string {
  const p = localParts(typeof at === 'string' ? new Date(at) : at, tz)
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`
}

/** "Mon 15 Dec at 09:30". */
export function whenLabel(at: Date | string, tz: string): string {
  const d = typeof at === 'string' ? new Date(at) : at
  return `${dayLabel(localDate(d, tz))} at ${timeLabel(d, tz)}`
}

// ------------------------------------------------------------------
// Staff and rooms
// ------------------------------------------------------------------

export interface StaffRule {
  id: string
  name: string
  /** Days this person takes bookings, inside the business's opening hours. */
  days: readonly Weekday[]
}

export interface StaffBusy extends Busy {
  staff_id: string | null
}

/** The business's hours, kept only on the days this person works. */
function hoursFor(hours: OpeningHours, days: readonly Weekday[]): OpeningHours {
  const out: OpeningHours = {}
  for (const d of days) if (hours[d]?.length) out[d] = hours[d]
  return out
}

export interface StaffSlot {
  start: Date
  /** Who can take it, in staff order. */
  staffIds: string[]
}

/**
 * Start times on `ymd` when someone is free. Each person sees one
 * customer at a time. `staff` is everyone active (bookings without a
 * person, made before staff were added, still use up one place);
 * `eligible` is who may do this service; `pick` narrows to one person.
 */
export function staffFreeSlots(
  rules: SlotRules,
  ymd: string,
  duration: number,
  staff: readonly StaffRule[],
  eligible: readonly string[],
  busy: readonly StaffBusy[],
  now: Date,
  pick: string | null = null,
): StaffSlot[] {
  const freeBy = new Map<string, Set<number>>()
  for (const s of staff) {
    const own = busy.filter((b) => b.staff_id === s.id)
    const times = freeSlots({ ...rules, capacity: 1, hours: hoursFor(rules.hours, s.days) }, ymd, duration, own, now)
    freeBy.set(s.id, new Set(times.map((t) => t.getTime())))
  }
  const unassigned = busy.filter((b) => !b.staff_id).map((b) => [Date.parse(b.starts_at), Date.parse(b.ends_at)] as const)
  const wanted = staff.filter((s) => eligible.includes(s.id) && (!pick || s.id === pick))
  const starts = new Set<number>()
  for (const s of wanted) for (const t of freeBy.get(s.id) ?? []) starts.add(t)
  const out: StaffSlot[] = []
  for (const t of [...starts].sort((a, b) => a - b)) {
    const end = t + duration * 60_000
    const loose = unassigned.filter(([bs, be]) => bs < end && be > t).length
    const freeNow = staff.filter((s) => freeBy.get(s.id)?.has(t)).length
    if (freeNow - loose < 1) continue
    const staffIds = wanted.filter((s) => freeBy.get(s.id)?.has(t)).map((s) => s.id)
    if (staffIds.length) out.push({ start: new Date(t), staffIds })
  }
  return out
}

export function staffFreeDays(
  rules: SlotRules,
  duration: number,
  staff: readonly StaffRule[],
  eligible: readonly string[],
  busy: readonly StaffBusy[],
  now: Date,
  pick: string | null = null,
): { day: string; count: number }[] {
  const today = localDate(now, rules.tz)
  const out: { day: string; count: number }[] = []
  for (let i = 0; i < rules.maxDaysAhead; i++) {
    const day = addDays(today, i)
    const count = staffFreeSlots(rules, day, duration, staff, eligible, busy, now, pick).length
    if (count > 0) out.push({ day, count })
  }
  return out
}
