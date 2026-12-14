/**
 * End-to-end booking conversation against a small in-memory database.
 * Meta sends are recorded instead of made.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
let seq = 0
const newId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`

function fakeDb() {
  function from(table: string) {
    tables[table] ??= []
    const filters: ((r: Row) => boolean)[] = []
    let op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select'
    let patch: Row = {}
    let limit: number | null = null
    const run = () => {
      if (op === 'upsert') {
        const existing = tables[table].find((r) => r.account_id === patch.account_id && r.contact_id === patch.contact_id)
        if (existing) Object.assign(existing, patch)
        else tables[table].push({ id: newId(), service_id: null, day: null, starts_at: null, ...patch })
        return { data: [], error: null }
      }
      const matched = tables[table].filter((r) => filters.every((f) => f(r)))
      if (op === 'update') {
        matched.forEach((r) => Object.assign(r, patch))
        return { data: matched.map((r) => ({ ...r })), error: null }
      }
      if (op === 'delete') {
        tables[table] = tables[table].filter((r) => !matched.includes(r))
        return { data: [], error: null }
      }
      const out = limit === null ? matched : matched.slice(0, limit)
      return { data: out.map((r) => ({ ...r })), error: null }
    }
    const cmp = (c: string, f: (a: string, b: string) => boolean) => (v: string) => (filters.push((r) => f(String(r[c]), v)), b)
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
      lt: (c: string, v: string) => cmp(c, (a, x) => a < x)(v),
      gt: (c: string, v: string) => cmp(c, (a, x) => a > x)(v),
      gte: (c: string, v: string) => cmp(c, (a, x) => a >= x)(v),
      lte: (c: string, v: string) => cmp(c, (a, x) => a <= x)(v),
      order: () => b,
      limit: (n: number) => ((limit = n), b),
      update: (p: Row) => ((op = 'update'), (patch = p), b),
      delete: () => ((op = 'delete'), b),
      upsert: (p: Row) => ((op = 'upsert'), (patch = p), b),
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      then: (res: (r: ReturnType<typeof run>) => unknown) => Promise.resolve().then(() => res(run())),
    }
    return b
  }
  return {
    from,
    rpc: async (name: string, a: Record<string, unknown>) => {
      if (name !== 'book_slot') return { data: null, error: null }
      const start = new Date(String(a.p_starts_at))
      const end = new Date(start.getTime() + Number(a.p_duration) * 60_000)
      const taken = tables.bookings.filter(
        (r) => r.account_id === a.p_account_id && ['pending', 'confirmed'].includes(String(r.status)) &&
          String(r.starts_at) < end.toISOString() && String(r.ends_at) > start.toISOString(),
      ).length
      if (taken >= Number(a.p_capacity)) return { data: null, error: null }
      const s = tables.booking_settings.find((r) => r.account_id === a.p_account_id)!
      s.last_booking_number = Number(s.last_booking_number ?? 0) + 1
      const id = newId()
      tables.bookings.push({
        id, account_id: a.p_account_id, booking_number: s.last_booking_number, contact_id: a.p_contact_id,
        conversation_id: a.p_conversation_id, service_id: a.p_service_id, service_name: a.p_service_name,
        duration_minutes: a.p_duration, starts_at: start.toISOString(), ends_at: end.toISOString(), status: a.p_status,
        customer_name: a.p_customer_name, customer_phone: a.p_customer_phone, cancelled_by: null, reminder_status: null,
      })
      return { data: id, error: null }
    },
  }
}

const db = fakeDb()
const sent: { kind: string; body: string; ids: string[]; to: string }[] = []

vi.mock('@/lib/automations/admin-client', () => ({ supabaseAdmin: () => db }))
vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: async (a: { text: string; conversationId: string }) => {
    sent.push({ kind: 'text', body: a.text, ids: [], to: a.conversationId })
    return { whatsapp_message_id: 'w' }
  },
  engineSendInteractiveButtons: async (a: { bodyText: string; conversationId: string; buttons: { id: string; title: string }[] }) => {
    const long = a.buttons.find((x) => x.title.length > 20)
    if (long) throw new Error(`button title too long: ${long.title}`)
    sent.push({ kind: 'buttons', body: a.bodyText, ids: a.buttons.map((x) => x.id), to: a.conversationId })
    return { whatsapp_message_id: 'w' }
  },
  engineSendInteractiveList: async (a: { bodyText: string; conversationId: string; sections: { rows: { id: string; title: string }[] }[] }) => {
    const rows = a.sections.flatMap((s) => s.rows)
    if (rows.length > 10) throw new Error('too many rows')
    if (rows.some((r) => r.title.length > 24)) throw new Error('row title too long')
    sent.push({ kind: 'list', body: a.bodyText, ids: rows.map((r) => r.id), to: a.conversationId })
    return { whatsapp_message_id: 'w' }
  },
}))
vi.mock('@/lib/automations/meta-send', () => ({
  engineSendTemplate: async (a: { templateName: string; conversationId: string; params: string[] }) => {
    sent.push({ kind: 'template', body: `${a.templateName}:${a.params.join('|')}`, ids: [], to: a.conversationId })
    return { whatsapp_message_id: 'w' }
  },
}))

const { dispatchInboundToBookings } = await import('./chat')
const { applyBookingAction, sendDueReminders } = await import('./staff')

const ACC = 'acc-1'
const who = (n: number) => ({ accountId: ACC, userId: 'owner', contactId: `contact-${n}`, conversationId: `conv-${n}` })
const text = (t: string, n = 1) => dispatchInboundToBookings({ ...who(n), message: { kind: 'text', text: t, meta_message_id: 'm' } })
const tap = (id: string, n = 1) =>
  dispatchInboundToBookings({ ...who(n), message: { kind: 'interactive_reply', reply_id: id, reply_title: '', meta_message_id: 'm' } })
const last = () => sent[sent.length - 1]

// Monday 14 December 2026, 07:00 in Accra (UTC+0).
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(Date.UTC(2026, 11, 14, 7)))
})
afterAll(() => vi.useRealTimers())

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k]
  sent.length = 0
  tables.booking_settings = [
    {
      account_id: ACC, is_enabled: true, business_name: 'Bright Smile Dental', welcome_text: '',
      trigger_keywords: ['book', 'appointment'], timezone: 'Africa/Accra',
      opening_hours: { mon: [['09:00', '11:00']], tue: [['09:00', '11:00']] },
      slot_step_minutes: 30, capacity: 1, min_notice_minutes: 60, max_days_ahead: 7, auto_confirm: true,
      currency: 'GHS', reminder_hours: 24, reminder_template: '', reminder_language: 'en', last_booking_number: 0,
    },
  ]
  tables.booking_services = [
    { id: '11111111-1111-4111-8111-111111111111', account_id: ACC, name: 'Check-up', description: '', duration_minutes: 30, price_minor: 15000, is_active: true },
    { id: '22222222-2222-4222-8222-222222222222', account_id: ACC, name: 'Whitening', description: '', duration_minutes: 60, price_minor: null, is_active: true },
    { id: '33333333-3333-4333-8333-333333333333', account_id: ACC, name: 'Old service', description: '', duration_minutes: 30, price_minor: null, is_active: false },
  ]
  tables.contacts = [
    { id: 'contact-1', account_id: ACC, name: 'Ama Mensah', phone: '233200000001' },
    { id: 'contact-2', account_id: ACC, name: 'Kofi', phone: '233200000002' },
  ]
  tables.bookings = []
  tables.booking_chats = []
  tables.conversations = [
    { id: 'conv-1', account_id: ACC, contact_id: 'contact-1', last_inbound_at: new Date(Date.UTC(2026, 11, 14, 6)).toISOString() },
    { id: 'conv-2', account_id: ACC, contact_id: 'contact-2', last_inbound_at: new Date(Date.UTC(2026, 11, 10)).toISOString() },
  ]
  tables.whatsapp_config = [{ account_id: ACC, user_id: 'owner' }]
})

async function bookFirstCheckup(n = 1) {
  await tap('bk:svc:11111111-1111-4111-8111-111111111111', n)
  await tap('bk:day:2026-12-14', n)
  const first = last().ids[0]
  await tap(first, n)
  await tap('bk:ok', n)
}

describe('booking chat', () => {
  it('opens on an exact opening word and leaves everything else alone', async () => {
    expect(await text('Book')).toEqual({ consumed: true })
    expect(last().kind).toBe('buttons')
    expect(last().body).toContain('Bright Smile Dental')
    expect(last().ids).toEqual(['bk:book', 'bk:mine', 'bk:team'])
    expect(await text('can I book for friday?')).toEqual({ consumed: false })
    expect(await tap('ord:menu')).toEqual({ consumed: false })
  })

  it('does nothing when booking is off', async () => {
    tables.booking_settings[0].is_enabled = false
    expect(await text('book')).toEqual({ consumed: false })
    expect(sent).toHaveLength(0)
  })

  it('lists active services with length and price', async () => {
    await tap('bk:book')
    expect(last().kind).toBe('list')
    expect(last().ids).toEqual(['bk:svc:11111111-1111-4111-8111-111111111111', 'bk:svc:22222222-2222-4222-8222-222222222222'])
  })

  it('walks service, day and time, then books with a reference', async () => {
    await tap('bk:svc:11111111-1111-4111-8111-111111111111')
    expect(last().ids).toEqual(['bk:day:2026-12-14', 'bk:day:2026-12-15'])
    await tap('bk:day:2026-12-14')
    expect(last().ids).toHaveLength(4)
    await tap(last().ids[0])
    expect(last().body).toContain('Mon 14 Dec at 09:00')
    expect(last().body).toContain('For Ama Mensah')
    expect(last().ids).toContain('bk:ok')
    await tap('bk:ok')
    expect(last().body).toContain("You're booked")
    expect(last().body).toContain('Reference B1')
    expect(tables.bookings).toHaveLength(1)
    expect(tables.bookings[0]).toMatchObject({ status: 'confirmed', customer_name: 'Ama Mensah', starts_at: '2026-12-14T09:00:00.000Z' })
    expect(tables.booking_chats).toHaveLength(0)
  })

  it('never double books: the taken time disappears, and a stale tap is refused', async () => {
    await tap('bk:svc:11111111-1111-4111-8111-111111111111', 2)
    await tap('bk:day:2026-12-14', 2)
    const staleTap = last().ids[0]
    await bookFirstCheckup(1)
    await tap(staleTap, 2)
    expect(sent.find((m) => m.to === 'conv-2' && m.body.includes('no longer free'))).toBeTruthy()
    await tap('bk:day:2026-12-14', 2)
    expect(last().ids).toHaveLength(3)
    expect(tables.bookings).toHaveLength(1)
  })

  it('asks the team to confirm when auto-confirm is off', async () => {
    tables.booking_settings[0].auto_confirm = false
    await bookFirstCheckup()
    expect(tables.bookings[0].status).toBe('pending')
    expect(last().body).toContain("We'll confirm it here")
  })

  it('shows and cancels the customer’s own booking', async () => {
    await bookFirstCheckup()
    const id = String(tables.bookings[0].id)
    await tap('bk:mine')
    expect(last().ids).toEqual([`bk:cx:${id}`, 'bk:keep'])
    await tap(`bk:cx:${id}`, 2)
    expect(last().body).toContain('no upcoming bookings')
    await tap(`bk:cx:${id}`)
    await tap(`bk:cxy:${id}`)
    expect(tables.bookings[0]).toMatchObject({ status: 'cancelled', cancelled_by: 'customer' })
    expect(last().body).toContain('is cancelled')
  })

  it('hands over to the team when there are no services', async () => {
    tables.booking_services = []
    await tap('bk:book')
    expect(last().body).toContain('not ready yet')
  })
})

describe('team actions and reminders', () => {
  it('confirms a pending booking and tells the customer', async () => {
    tables.booking_settings[0].auto_confirm = false
    await bookFirstCheckup()
    const id = String(tables.bookings[0].id)
    const r = await applyBookingAction(db, { accountId: ACC, bookingId: id, action: 'confirm', actorUserId: 'agent' })
    expect(r.status).toBe('confirmed')
    expect(last().body).toContain('B1 is confirmed')
    await expect(applyBookingAction(db, { accountId: ACC, bookingId: id, action: 'confirm', actorUserId: 'agent' })).rejects.toThrow(
      'already moved on',
    )
  })

  it('sends a plain reminder inside the 24-hour window, once', async () => {
    await bookFirstCheckup()
    expect(await sendDueReminders(db)).toEqual({ sent: 1, skipped: 0, failed: 0 })
    expect(last().body).toContain('Reminder: Check-up')
    expect(await sendDueReminders(db)).toEqual({ sent: 0, skipped: 0, failed: 0 })
  })

  it('outside the window uses the template, or skips without one', async () => {
    await bookFirstCheckup(2)
    expect(await sendDueReminders(db)).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(tables.bookings[0].reminder_status).toBe('skipped')
    tables.bookings[0].reminder_status = null
    tables.booking_settings[0].reminder_template = 'appointment_reminder'
    expect(await sendDueReminders(db)).toEqual({ sent: 1, skipped: 0, failed: 0 })
    expect(last()).toMatchObject({ kind: 'template', body: 'appointment_reminder:Kofi|Check-up|Mon 14 Dec at 09:00' })
  })
})
