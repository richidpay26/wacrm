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
      if (name === 'confirm_booking_deposit') return confirmDeposit(String(a.p_account_id), (r) => r.payment_request_id === a.p_payment_request_id)
      if (name === 'mark_booking_deposit_paid') return confirmDeposit(String(a.p_account_id), (r) => r.id === a.p_booking_id)
      if (name === 'book_staff_slot') return bookStaff(a)
      if (name !== 'book_slot') return { data: null, error: null }
      const start = new Date(String(a.p_starts_at))
      const end = new Date(start.getTime() + Number(a.p_duration) * 60_000)
      const taken = placesTaken(String(a.p_account_id), start.toISOString(), end.toISOString(), null)
      if (taken >= Number(a.p_capacity)) return { data: null, error: null }
      const s = tables.booking_settings.find((r) => r.account_id === a.p_account_id)!
      s.last_booking_number = Number(s.last_booking_number ?? 0) + 1
      const id = newId()
      tables.bookings.push({
        id, account_id: a.p_account_id, booking_number: s.last_booking_number, contact_id: a.p_contact_id,
        conversation_id: a.p_conversation_id, service_id: a.p_service_id, service_name: a.p_service_name,
        duration_minutes: a.p_duration, starts_at: start.toISOString(), ends_at: end.toISOString(), status: a.p_status,
        customer_name: a.p_customer_name, customer_phone: a.p_customer_phone, cancelled_by: null, reminder_status: null,
        deposit_minor: Number(a.p_deposit_minor ?? 0), deposit_paid_at: null, payment_request_id: null,
        hold_expires_at: a.p_status === 'awaiting_deposit' ? new Date(Date.now() + Number(a.p_hold_minutes ?? 30) * 60_000).toISOString() : null,
      })
      return { data: id, error: null }
    },
  }
}

const live = (r: Row) =>
  ['pending', 'confirmed'].includes(String(r.status)) || (r.status === 'awaiting_deposit' && String(r.hold_expires_at) > new Date().toISOString())

/** Mirrors book_staff_slot (migration 083). */
function bookStaff(a: Record<string, unknown>) {
  const start = new Date(String(a.p_starts_at)).toISOString()
  const end = new Date(Date.parse(start) + Number(a.p_duration) * 60_000).toISOString()
  const overlaps = (r: Row) => r.account_id === a.p_account_id && live(r) && String(r.starts_at) < end && String(r.ends_at) > start
  const staffFree = (id: unknown) => !tables.bookings.some((r) => r.staff_id === id && overlaps(r))
  const staff = (tables.booking_staff ?? []).filter((s) => s.account_id === a.p_account_id && s.is_active)
  const room = staff.filter((s) => staffFree(s.id)).length - tables.bookings.filter((r) => !r.staff_id && overlaps(r)).length
  if (room < 1) return { data: null, error: null }
  for (const id of a.p_staff_ids as string[]) {
    const person = staff.find((s) => s.id === id)
    if (!person || !staffFree(id)) continue
    const settings = tables.booking_settings.find((r) => r.account_id === a.p_account_id)!
    settings.last_booking_number = Number(settings.last_booking_number ?? 0) + 1
    const bid = newId()
    tables.bookings.push({
      id: bid, account_id: a.p_account_id, booking_number: settings.last_booking_number, contact_id: a.p_contact_id,
      conversation_id: a.p_conversation_id, service_id: a.p_service_id, service_name: a.p_service_name,
      duration_minutes: a.p_duration, starts_at: start, ends_at: end, status: a.p_status, customer_name: a.p_customer_name,
      customer_phone: a.p_customer_phone, cancelled_by: null, reminder_status: null, deposit_minor: Number(a.p_deposit_minor ?? 0),
      deposit_paid_at: null, payment_request_id: null, hold_expires_at: null, staff_id: person.id, staff_name: person.name,
    })
    return { data: bid, error: null }
  }
  return { data: null, error: null }
}

/** Mirrors booking_places_taken (migration 081). */
function placesTaken(accountId: string, start: string, end: string, except: string | null): number {
  const now = new Date().toISOString()
  return tables.bookings.filter(
    (r) => r.account_id === accountId && r.id !== except &&
      (['pending', 'confirmed'].includes(String(r.status)) || (r.status === 'awaiting_deposit' && String(r.hold_expires_at) > now)) &&
      String(r.starts_at) < end && String(r.ends_at) > start,
  ).length
}

/** Mirrors confirm_booking_deposit (migration 081) and mark_booking_deposit_paid (088). */
function confirmDeposit(accountId: string, match: (r: Row) => boolean) {
  const b = tables.bookings.find((r) => r.account_id === accountId && match(r))
  if (!b) return { data: [], error: null }
  const s = tables.booking_settings.find((r) => r.account_id === accountId)!
  const status = s.auto_confirm ? 'confirmed' : 'pending'
  b.deposit_paid_at ??= new Date().toISOString()
  if (['pending', 'confirmed', 'completed'].includes(String(b.status))) return { data: [{ booking_id: b.id, outcome: 'booked', new_status: b.status }], error: null }
  const room = placesTaken(accountId, String(b.starts_at), String(b.ends_at), String(b.id)) < Number(s.capacity)
  if (b.status === 'awaiting_deposit' || (b.status === 'expired' && String(b.starts_at) > new Date().toISOString() && room)) {
    b.status = status
    b.hold_expires_at = null
    return { data: [{ booking_id: b.id, outcome: 'booked', new_status: status }], error: null }
  }
  return { data: [{ booking_id: b.id, outcome: 'late', new_status: b.status }], error: null }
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

let linkWorks = true
vi.mock('@/lib/ordering/payment', () => ({
  onlinePaymentAvailable: async (_db: unknown, accountId: string, currency: string) =>
    (tables.payment_configs ?? []).some((c) => c.account_id === accountId && c.is_active && c.currency === currency),
  createOrderPaymentLink: async (_db: unknown, a: Record<string, unknown>) => {
    if (!linkWorks) return null
    const id = newId()
    const url = `https://checkout.paystack.com/${id.slice(-4)}`
    tables.payment_requests.push({
      id, account_id: a.accountId, contact_id: a.contactId, conversation_id: a.conversationId, reference: `wcr_${id.slice(-6)}`,
      amount_minor: a.amountMinor, currency: a.currency, description: a.description, authorization_url: url, status: 'pending',
    })
    return { id, url }
  },
}))

const { dispatchInboundToBookings } = await import('./chat')
const { onBookingDepositReceived, expireDepositHolds, markDepositPaid, sendDepositLink } = await import('./deposit')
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
  tables.payment_requests = []
  tables.payment_configs = []
  tables.booking_staff = []
  linkWorks = true
})

async function bookFirstCheckup(n = 1) {
  await tap('bk:svc:11111111-1111-4111-8111-111111111111', n)
  await tap('bk:day:2026-12-14', n)
  const first = last().ids[0]
  await tap(first, n)
  // The first button books: "Book it", or with a deposit the first way to pay.
  await tap(last().ids[0], n)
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

describe('deposits', () => {
  const CHECKUP = '11111111-1111-4111-8111-111111111111'
  const WHITENING = '22222222-2222-4222-8222-222222222222'
  const withDeposits = (kind: 'percent' | 'fixed', value: number) => {
    Object.assign(tables.booking_settings[0], {
      deposit_kind: kind,
      deposit_percent: kind === 'percent' ? value : 0,
      deposit_fixed_minor: kind === 'fixed' ? value : 0,
      deposit_hold_minutes: 30,
    })
    tables.payment_configs = [{ account_id: ACC, is_active: true, currency: 'GHS' }]
    // These tests cover the bot sending the card link itself.
    tables.payment_options = [{ account_id: ACC, transfer_enabled: false, transfer_details: '', card_link_by_staff: false }]
  }
  const payFor = async (bookingIndex = 0) => {
    const b = tables.bookings[bookingIndex]
    const req = tables.payment_requests.find((r) => r.id === b.payment_request_id)!
    req.status = 'paid'
    await onBookingDepositReceived(db, { id: String(req.id), account_id: ACC, contact_id: String(b.contact_id), conversation_id: String(b.conversation_id) }, 'owner')
  }

  it('shows the deposit, holds the time and sends a payment link', async () => {
    withDeposits('percent', 50)
    await tap(`bk:svc:${CHECKUP}`)
    await tap('bk:day:2026-12-14')
    await tap(last().ids[0])
    expect(last().body).toContain('Deposit to confirm: GH₵75.00')
    expect(last().ids[0]).toBe('bk:ok:card')
    await tap('bk:ok')
    expect(tables.bookings[0]).toMatchObject({ status: 'awaiting_deposit', deposit_minor: 7500 })
    expect(tables.bookings[0].payment_request_id).toBe(tables.payment_requests[0].id)
    expect(tables.payment_requests[0]).toMatchObject({ amount_minor: 7500, currency: 'GHS' })
    expect(String(tables.payment_requests[0].description)).toContain('Deposit for Check-up')
    expect(last().body).toContain('holding this time for you for 30 minutes')
    expect(last().body).toContain('https://checkout.paystack.com/')
  })

  it('a held time is not offered to anyone else until the hold runs out', async () => {
    withDeposits('percent', 50)
    await bookFirstCheckup(1)
    await tap(`bk:svc:${CHECKUP}`, 2)
    await tap('bk:day:2026-12-14', 2)
    expect(last().ids).toHaveLength(3)
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 14, 7, 31)))
    try {
      await tap('bk:day:2026-12-14', 2)
      expect(last().ids).toHaveLength(4)
    } finally {
      vi.setSystemTime(new Date(Date.UTC(2026, 11, 14, 7)))
    }
  })

  it('confirms the booking when the deposit is paid', async () => {
    withDeposits('fixed', 2000)
    await bookFirstCheckup()
    expect(tables.bookings[0]).toMatchObject({ status: 'awaiting_deposit', deposit_minor: 2000 })
    await payFor()
    expect(tables.bookings[0]).toMatchObject({ status: 'confirmed', hold_expires_at: null })
    expect(tables.bookings[0].deposit_paid_at).toBeTruthy()
    expect(last().body).toContain("Deposit received. You're booked!")
    expect(last().body).toContain('Reference B1')
  })

  it('a paid deposit still waits for the team when auto-confirm is off', async () => {
    withDeposits('fixed', 2000)
    tables.booking_settings[0].auto_confirm = false
    await bookFirstCheckup()
    await payFor()
    expect(tables.bookings[0].status).toBe('pending')
    expect(last().body).toContain('will confirm it here shortly')
  })

  it('paying after the hold ran out and the time was taken tells the team', async () => {
    withDeposits('fixed', 2000)
    await bookFirstCheckup(1)
    tables.bookings[0].status = 'expired'
    await bookFirstCheckup(2)
    expect(tables.bookings[1].starts_at).toBe(tables.bookings[0].starts_at)
    await payFor(0)
    expect(tables.bookings[0].status).toBe('expired')
    expect(tables.bookings[0].deposit_paid_at).toBeTruthy()
    expect(sent.find((m) => m.to === 'conv-1' && m.body.includes('no longer held'))).toBeTruthy()
    expect(tables.conversations[0].status).toBe('pending')
  })

  it('paying after the hold ran out rebooks the time when it is still free', async () => {
    withDeposits('fixed', 2000)
    await bookFirstCheckup(1)
    tables.bookings[0].status = 'expired'
    await payFor(0)
    expect(tables.bookings[0].status).toBe('confirmed')
  })

  it('asks no deposit for services without a price under a percent rule', async () => {
    withDeposits('percent', 50)
    await tap(`bk:svc:${WHITENING}`)
    await tap('bk:day:2026-12-14')
    await tap(last().ids[0])
    expect(last().body).not.toContain('Deposit')
    await tap('bk:ok')
    expect(tables.bookings[0]).toMatchObject({ status: 'confirmed', deposit_minor: 0 })
  })

  it('asks no deposit when online payments are off', async () => {
    withDeposits('percent', 50)
    tables.payment_configs = []
    await bookFirstCheckup()
    expect(tables.bookings[0]).toMatchObject({ status: 'confirmed', deposit_minor: 0 })
  })

  it('keeps the time for the team when the payment link cannot be made', async () => {
    withDeposits('percent', 50)
    linkWorks = false
    await bookFirstCheckup()
    expect(tables.bookings[0]).toMatchObject({ status: 'pending', hold_expires_at: null })
    expect(last().body).toContain("Online payment isn't working")
    expect(tables.conversations[0].status).toBe('pending')
  })

  it('My bookings offers the payment link again', async () => {
    withDeposits('percent', 50)
    await bookFirstCheckup()
    const id = String(tables.bookings[0].id)
    await tap('bk:mine')
    expect(last().ids).toEqual([`bk:pay:${id}`, `bk:cx:${id}`, 'bk:keep'])
    expect(last().body).toContain('Waiting for your deposit')
    await tap(`bk:pay:${id}`)
    expect(last().body).toContain('Pay the deposit of GH₵75.00')
    expect(last().body).toContain(String(tables.payment_requests[0].authorization_url))
  })

  it('the sweep re-checks Paystack, then releases unpaid holds and tells the customer', async () => {
    withDeposits('percent', 50)
    await bookFirstCheckup(1)
    await bookFirstCheckup(2)
    const checked: string[] = []
    const confirm = async (reference: string) => {
      checked.push(reference)
      if (reference === tables.payment_requests[1].reference) await payFor(1)
    }
    expect(await expireDepositHolds(db, confirm)).toEqual({ expired: 0, paid: 0 })
    const later = new Date(Date.UTC(2026, 11, 14, 7, 31))
    expect(await expireDepositHolds(db, confirm, later)).toEqual({ expired: 1, paid: 1 })
    expect(checked).toHaveLength(2)
    expect(tables.bookings.map((b) => b.status)).toEqual(['expired', 'confirmed'])
    expect(sent.find((m) => m.to === 'conv-1' && m.body.includes('has been released'))).toBeTruthy()
  })

  it('the team can confirm a held booking without the deposit', async () => {
    withDeposits('percent', 50)
    await bookFirstCheckup()
    const r = await applyBookingAction(db, { accountId: ACC, bookingId: String(tables.bookings[0].id), action: 'confirm', actorUserId: 'agent' })
    expect(r.status).toBe('confirmed')
    expect(tables.bookings[0].hold_expires_at).toBeNull()
  })

  it('card by the team: the time is held, the team sends the link, and the hold starts again', async () => {
    withDeposits('percent', 50)
    tables.payment_options[0].card_link_by_staff = true
    await bookFirstCheckup()
    expect(tables.bookings[0]).toMatchObject({ status: 'awaiting_deposit', deposit_method: 'card', payment_request_id: null })
    expect(tables.payment_requests).toHaveLength(0)
    expect(last().body).toContain("We'll send you a secure card link here shortly to pay the deposit of GH₵75.00")

    vi.setSystemTime(new Date(Date.UTC(2026, 11, 14, 7, 20)))
    try {
      const r = await sendDepositLink(db, { accountId: ACC, bookingId: String(tables.bookings[0].id), userId: 'agent' })
      expect(r.warning).toBeUndefined()
      expect(tables.bookings[0].payment_request_id).toBe(tables.payment_requests[0].id)
      expect(tables.bookings[0].hold_expires_at).toBe(new Date(Date.UTC(2026, 11, 14, 7, 50)).toISOString())
      expect(last().body).toContain(String(tables.payment_requests[0].authorization_url))
      // A second tap sends the same link, not a new one.
      await sendDepositLink(db, { accountId: ACC, bookingId: String(tables.bookings[0].id), userId: 'agent' })
      expect(tables.payment_requests).toHaveLength(1)
    } finally {
      vi.setSystemTime(new Date(Date.UTC(2026, 11, 14, 7)))
    }
    await payFor()
    expect(tables.bookings[0].status).toBe('confirmed')
  })

  it('bank transfer: the bot sends the bank details and the team marks the deposit paid', async () => {
    withDeposits('fixed', 2000)
    tables.payment_configs = []
    tables.payment_options[0] = { account_id: ACC, transfer_enabled: true, transfer_details: 'GCB Bank\nBright Smile Ltd\n1234567890', card_link_by_staff: true }
    await tap(`bk:svc:${CHECKUP}`)
    await tap('bk:day:2026-12-14')
    await tap(last().ids[0])
    expect(last().ids).toEqual(['bk:ok:transfer', `bk:svc:${CHECKUP}`, 'bk:stop'])
    await tap('bk:ok:transfer')
    expect(tables.bookings[0]).toMatchObject({ status: 'awaiting_deposit', deposit_method: 'transfer', deposit_minor: 2000 })
    expect(last().body).toContain('GCB Bank\nBright Smile Ltd\n1234567890')
    expect(last().body).toContain('Reference: B1')
    expect(last().body).toContain('Amount: GH₵20.00')

    await expect(sendDepositLink(db, { accountId: ACC, bookingId: String(tables.bookings[0].id), userId: 'agent' })).rejects.toThrow(
      'bank transfer',
    )
    const r = await markDepositPaid(db, { accountId: ACC, bookingId: String(tables.bookings[0].id), userId: 'agent' })
    expect(r.status).toBe('confirmed')
    expect(tables.bookings[0].deposit_paid_at).toBeTruthy()
    expect(last().body).toContain("Deposit received. You're booked!")
    await expect(markDepositPaid(db, { accountId: ACC, bookingId: String(tables.bookings[0].id), userId: 'agent' })).rejects.toThrow(
      'no deposit waiting',
    )
  })

  it('offers card and bank transfer when both are on', async () => {
    withDeposits('fixed', 2000)
    tables.payment_options[0] = { account_id: ACC, transfer_enabled: true, transfer_details: 'GCB Bank 123', card_link_by_staff: true }
    await tap(`bk:svc:${CHECKUP}`)
    await tap('bk:day:2026-12-14')
    await tap(last().ids[0])
    expect(last().ids).toEqual(['bk:ok:card', 'bk:ok:transfer', `bk:svc:${CHECKUP}`])
    expect(last().body).toContain('How would you like to pay the deposit?')
  })

  it('a transfer that lands after the hold ran out rebooks the time when it is still free', async () => {
    withDeposits('fixed', 2000)
    tables.payment_configs = []
    tables.payment_options[0] = { account_id: ACC, transfer_enabled: true, transfer_details: 'GCB Bank 123', card_link_by_staff: true }
    await bookFirstCheckup()
    expect(tables.bookings[0].deposit_method).toBe('transfer')
    tables.bookings[0].status = 'expired'
    const r = await markDepositPaid(db, { accountId: ACC, bookingId: String(tables.bookings[0].id), userId: 'agent' })
    expect(r).toMatchObject({ status: 'confirmed' })
    expect(r.late).toBeUndefined()
  })
})

describe('staff and rooms', () => {
  const CHECKUP = '11111111-1111-4111-8111-111111111111'
  const WHITENING = '22222222-2222-4222-8222-222222222222'
  const AMA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const KOJO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const staff = () => {
    tables.booking_staff = [
      { id: AMA, account_id: ACC, name: 'Dr Ama', work_days: ['mon'], service_ids: [], is_active: true },
      { id: KOJO, account_id: ACC, name: 'Dr Kojo', work_days: ['mon', 'tue'], service_ids: [CHECKUP], is_active: true },
    ]
  }

  it('asks who the customer wants when more than one person does the service', async () => {
    staff()
    await tap(`bk:svc:${CHECKUP}`)
    expect(last().kind).toBe('list')
    expect(last().ids).toEqual(['bk:stf:any', `bk:stf:${AMA}`, `bk:stf:${KOJO}`])
  })

  it('shows only the chosen person’s days and books them', async () => {
    staff()
    await tap(`bk:svc:${CHECKUP}`)
    await tap(`bk:stf:${AMA}`)
    expect(last().ids).toEqual(['bk:day:2026-12-14'])
    expect(last().body).toContain('with Dr Ama')
    await tap('bk:day:2026-12-14')
    await tap(last().ids[0])
    expect(last().body).toContain('With Dr Ama')
    await tap('bk:ok')
    expect(tables.bookings[0]).toMatchObject({ staff_id: AMA, staff_name: 'Dr Ama', status: 'confirmed' })
    expect(last().body).toContain('with Dr Ama')
  })

  it('"anyone" lets two people take the same time, then the time is full', async () => {
    staff()
    for (const n of [1, 2]) {
      await tap(`bk:svc:${CHECKUP}`, n)
      await tap('bk:stf:any', n)
      await tap('bk:day:2026-12-14', n)
      expect(last().ids[0]).toBe('bk:slot:' + Date.UTC(2026, 11, 14, 9))
      await tap(last().ids[0], n)
      await tap('bk:ok', n)
    }
    expect(tables.bookings.map((b) => b.staff_id).sort()).toEqual([AMA, KOJO].sort())
    tables.contacts.push({ id: 'contact-3', account_id: ACC, name: 'Esi', phone: '233200000003' })
    tables.conversations.push({ id: 'conv-3', account_id: ACC, contact_id: 'contact-3', last_inbound_at: new Date().toISOString() })
    await tap(`bk:svc:${CHECKUP}`, 3)
    await tap('bk:stf:any', 3)
    await tap('bk:day:2026-12-14', 3)
    expect(last().ids).not.toContain('bk:slot:' + Date.UTC(2026, 11, 14, 9))
  })

  it('goes straight to days when only one person does the service', async () => {
    staff()
    tables.booking_staff[1].service_ids = [CHECKUP]
    await tap(`bk:svc:${WHITENING}`)
    expect(last().ids).toEqual(['bk:day:2026-12-14'])
    await tap('bk:day:2026-12-14')
    await tap(last().ids[0])
    await tap('bk:ok')
    expect(tables.bookings[0]).toMatchObject({ staff_id: AMA, service_name: 'Whitening' })
  })

  it('an older booking without a person still takes one place', async () => {
    staff()
    tables.bookings.push({
      id: newId(), account_id: ACC, booking_number: 99, contact_id: null, service_name: 'Check-up', duration_minutes: 30,
      starts_at: '2026-12-14T09:00:00.000Z', ends_at: '2026-12-14T09:30:00.000Z', status: 'confirmed', staff_id: null,
    })
    await tap(`bk:svc:${CHECKUP}`)
    await tap('bk:stf:any')
    await tap('bk:day:2026-12-14')
    await tap(last().ids[0])
    await tap('bk:ok')
    await tap(`bk:svc:${CHECKUP}`, 2)
    await tap('bk:stf:any', 2)
    await tap('bk:day:2026-12-14', 2)
    expect(last().ids).not.toContain('bk:slot:' + Date.UTC(2026, 11, 14, 9))
  })
})
