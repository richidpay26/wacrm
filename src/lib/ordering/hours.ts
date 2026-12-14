/**
 * Business time: the account's timezone, its opening hours, and local
 * calendar days. Pure (no database), so the chat, the reports and the
 * tests share one set of rules.
 */

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type Weekday = (typeof WEEKDAYS)[number]
/** One opening span, "HH:MM" to "HH:MM". A close earlier than the open runs past midnight. */
export type Span = [string, string]
export type OpeningHours = Partial<Record<Weekday, Span[]>>

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** Clean what the settings form sends; null means always open. Throws a message on bad input. */
export function parseOpeningHours(raw: unknown): OpeningHours | null {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Opening hours are not valid.')
  const out: OpeningHours = {}
  for (const day of WEEKDAYS) {
    const spans = (raw as Record<string, unknown>)[day]
    if (spans === undefined || spans === null) continue
    if (!Array.isArray(spans) || spans.length > 3) throw new Error('Opening hours are not valid.')
    out[day] = spans.map((s) => {
      if (!Array.isArray(s) || s.length !== 2 || !HHMM.test(String(s[0])) || !HHMM.test(String(s[1]))) {
        throw new Error('Use times like 09:00 and 22:00.')
      }
      if (s[0] === s[1]) throw new Error('Opening and closing time cannot be the same.')
      return [String(s[0]), String(s[1])] as Span
    })
  }
  return out
}

/** Read the stored value defensively (bad data counts as always open). */
export function readOpeningHours(raw: unknown): OpeningHours | null {
  try {
    return parseOpeningHours(raw)
  } catch {
    return null
  }
}

interface LocalParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  weekday: Weekday
}

const fmtCache = new Map<string, Intl.DateTimeFormat>()
function formatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
    })
    fmtCache.set(tz, f)
  }
  return f
}

export function localParts(at: Date, tz: string): LocalParts {
  const parts = Object.fromEntries(formatter(tz).formatToParts(at).map((p) => [p.type, p.value]))
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: String(parts.weekday).slice(0, 3).toLowerCase() as Weekday,
  }
}

/** "2026-12-14" in the business's timezone. */
export function localDate(at: Date | string, tz: string): string {
  const p = localParts(typeof at === 'string' ? new Date(at) : at, tz)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

export function localHour(at: Date | string, tz: string): number {
  return localParts(typeof at === 'string' ? new Date(at) : at, tz).hour
}

/** The UTC instant when the local calendar day `ymd` starts in `tz`. */
export function startOfLocalDay(ymd: string, tz: string): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d)
  // Two passes settle the offset, including on days the clocks change.
  let t = guess - offsetMs(new Date(guess), tz)
  t = guess - offsetMs(new Date(t), tz)
  return new Date(t)
}

/** The UTC instant of local time `minutes` after midnight on `ymd` in `tz` (may exceed 24h). */
export function localTime(ymd: string, minutes: number, tz: string): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d, 0, minutes)
  let t = guess - offsetMs(new Date(guess), tz)
  t = guess - offsetMs(new Date(t), tz)
  return new Date(t)
}

function offsetMs(at: Date, tz: string): number {
  const p = localParts(at, tz)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
  return asUtc - Math.floor(at.getTime() / 60_000) * 60_000
}

/** "2026-12-14" plus n days. */
export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return t.toISOString().slice(0, 10)
}

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** Is the business open at `at`? Always true when no hours are set. */
export function isOpenAt(hours: OpeningHours | null, tz: string, at: Date): boolean {
  if (!hours) return true
  const p = localParts(at, tz)
  const now = p.hour * 60 + p.minute
  const i = WEEKDAYS.indexOf(p.weekday)
  const yesterday = WEEKDAYS[(i + 6) % 7]
  for (const [o, c] of hours[p.weekday] ?? []) {
    const open = toMin(o)
    const close = toMin(c)
    if (close > open ? now >= open && now < close : now >= open) return true
  }
  // Yesterday's late span that runs past midnight.
  for (const [o, c] of hours[yesterday] ?? []) {
    if (toMin(c) < toMin(o) && now < toMin(c)) return true
  }
  return false
}

const DAY_NAMES: Record<Weekday, string> = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday',
}

/** "today at 11:00", "tomorrow at 09:00", "on Monday at 09:00", or null when it never opens. */
export function nextOpening(hours: OpeningHours | null, tz: string, at: Date): string | null {
  if (!hours) return null
  const p = localParts(at, tz)
  const now = p.hour * 60 + p.minute
  const start = WEEKDAYS.indexOf(p.weekday)
  for (let d = 0; d < 8; d++) {
    const day = WEEKDAYS[(start + d) % 7]
    const opens = (hours[day] ?? [])
      .map(([o]) => o)
      .filter((o) => d > 0 || toMin(o) > now)
      .sort()
    if (opens.length) {
      const when = d === 0 ? 'today' : d === 1 ? 'tomorrow' : `on ${DAY_NAMES[day]}`
      return `${when} at ${opens[0]}`
    }
  }
  return null
}

/** What a customer is told when the business is closed. */
export function closedText(opts: {
  closedMessage: string
  businessName: string
  hours: OpeningHours | null
  tz: string
  at: Date
}): string {
  if (opts.closedMessage.trim()) return opts.closedMessage.trim()
  const name = opts.businessName.trim() || 'We'
  const next = nextOpening(opts.hours, opts.tz, opts.at)
  return next
    ? `${name === 'We' ? "We're" : `${name} is`} closed right now. We open again ${next}. Send "menu" then to order. 🙏`
    : `${name === 'We' ? "We're" : `${name} is`} closed right now and not taking orders.`
}
