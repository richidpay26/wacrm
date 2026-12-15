/**
 * End-to-end conversation test for WhatsApp ordering, against a small
 * in-memory database. Meta sends are recorded instead of made.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
let seq = 0

const DEFAULTS: Record<string, Row> = {
  orders: {
    status: 'cart', chat_step: 'browsing', chat_item_id: null, chat_option: null, upsell_offered: false, fulfilment: null,
    address: null, location_lat: null, location_lng: null, contact_phone: null, rider_id: null, payment_method: null, payment_status: 'unpaid', payment_request_id: null, note: null,
    subtotal_minor: 0, delivery_fee_minor: 0, total_minor: 0, ready_minutes: null, order_number: null,
    accepted_at: null,
  },
}

function fakeDb() {
  function from(table: string) {
    tables[table] ??= []
    const filters: ((r: Row) => boolean)[] = []
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
    let patch: Row = {}
    let inserted: Row[] = []
    let limit: number | null = null
    const run = () => {
      if (op === 'insert') return { data: inserted.map((r) => ({ ...r })), error: null }
      const matched = tables[table].filter((r) => filters.every((f) => f(r)))
      if (op === 'update') {
        matched.forEach((r) => Object.assign(r, patch))
        return { data: matched.map((r) => ({ ...r })), error: null }
      }
      if (op === 'delete') {
        tables[table] = tables[table].filter((r) => !matched.includes(r))
        return { data: matched.map((r) => ({ ...r })), error: null }
      }
      const sorted = [...matched].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      // Newest first is what every "latest" query here asks for; list queries don't care.
      const out = limit === null ? matched : sorted.slice(0, limit)
      return { data: out.map((r) => ({ ...r })), error: null }
    }
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
      not: (c: string, _op: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), b),
      order: () => b,
      limit: (n: number) => ((limit = n), b),
      update: (p: Row) => ((op = 'update'), (patch = p), b),
      delete: () => ((op = 'delete'), b),
      insert: (v: Row | Row[]) => {
        op = 'insert'
        inserted = (Array.isArray(v) ? v : [v]).map((x) => ({
          id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
          created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)).toISOString(),
          ...(DEFAULTS[table] ?? {}),
          ...x,
        }))
        tables[table].push(...inserted)
        return b
      },
      maybeSingle: async () => {
        const r = run()
        return { data: r.data[0] ?? null, error: r.error }
      },
      single: async () => {
        const r = run()
        return { data: r.data[0] ?? null, error: r.data[0] ? null : { message: 'no row' } }
      },
      then: (res: (r: ReturnType<typeof run>) => unknown) => Promise.resolve().then(() => res(run())),
    }
    return b
  }
  return {
    from,
    rpc: async (name: string, args: { p_account_id: string }) => {
      if (name !== 'next_order_number') return { data: null, error: null }
      const s = tables.ordering_settings.find((r) => r.account_id === args.p_account_id)!
      s.last_order_number = Number(s.last_order_number ?? 207) + 1
      return { data: s.last_order_number, error: null }
    },
  }
}

const db = fakeDb()
const sent: { kind: string; body: string; ids: string[]; to?: string }[] = []
let failNextButtons = false

vi.mock('@/lib/automations/admin-client', () => ({ supabaseAdmin: () => db }))
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: async () => null }))
let onlineOk = false
vi.mock('./payment', () => ({
  onlinePaymentAvailable: async () => onlineOk,
  createOrderPaymentLink: async () => (onlineOk ? { id: 'req-1', url: 'https://pay.example/abc' } : null),
}))
vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: async (a: { text: string; conversationId: string }) => {
    sent.push({ kind: 'text', body: a.text, ids: [], to: a.conversationId })
    return { whatsapp_message_id: 'w' }
  },
  engineSendMedia: async (a: { caption?: string }) => {
    sent.push({ kind: 'image', body: a.caption ?? '', ids: [] })
    return { whatsapp_message_id: 'w' }
  },
  engineSendInteractiveButtons: async (a: { bodyText: string; conversationId: string; buttons: { id: string; title: string }[] }) => {
    // The real validator counts UTF-16 units (🛵 is 2) and throws past 20.
    const long = a.buttons.find((b) => b.title.length > 20)
    if (long) throw new Error(`button title too long: ${long.title}`)
    if (failNextButtons) {
      failNextButtons = false
      throw new Error('Meta refused the message')
    }
    sent.push({ kind: 'buttons', body: a.bodyText, ids: a.buttons.map((x) => x.id), to: a.conversationId })
    return { whatsapp_message_id: 'w' }
  },
  engineSendInteractiveList: async (a: { bodyText: string; sections: { rows: { id: string }[] }[] }) => {
    sent.push({ kind: 'list', body: a.bodyText, ids: a.sections.flatMap((s) => s.rows.map((r) => r.id)) })
    return { whatsapp_message_id: 'w' }
  },
  engineSendLocationRequest: async (a: { bodyText: string; conversationId: string }) => {
    sent.push({ kind: 'location', body: a.bodyText, ids: [], to: a.conversationId })
    return { whatsapp_message_id: 'w' }
  },
}))
// Riders are messaged in their own chat (conv-r).
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({
  resolveConversationByPhone: async () => ({ conversationId: 'conv-r', contactId: 'contact-r', contactCreated: false, conversationCreated: false }),
}))

const { dispatchInboundToOrdering } = await import('./chat')
const { applyKitchenAction } = await import('./kitchen')

const ACCOUNT = 'acc-1'
const BURGERS = '00000000-0000-4000-8000-0000000000b1'
const SIDES = '00000000-0000-4000-8000-0000000000b2'
const BEEF = '00000000-0000-4000-8000-0000000000c1'
const FRIES = '00000000-0000-4000-8000-0000000000c2'
const WAAKYE = '00000000-0000-4000-8000-0000000000c3'
const PROTEIN = {
  label: 'Choose your protein',
  choices: [
    { name: 'Chicken', extra_minor: 0 },
    { name: 'Tilapia', extra_minor: 600 },
    { name: 'Goat', extra_minor: 800 },
  ],
}
const base = { accountId: ACCOUNT, userId: 'owner', contactId: 'contact-1', conversationId: 'conv-1' }
const RIDER = '00000000-0000-4000-8000-0000000000d1'
const rider = { ...base, contactId: 'contact-r', conversationId: 'conv-r' }
const riderText = (t: string) => dispatchInboundToOrdering({ ...rider, message: { kind: 'text', text: t, meta_message_id: 'm' } })
const riderTap = (id: string) =>
  dispatchInboundToOrdering({ ...rider, message: { kind: 'interactive_reply', reply_id: id, reply_title: '', meta_message_id: 'm' } })
const pin = (lat: number, lng: number, name?: string) =>
  dispatchInboundToOrdering({
    ...base,
    message: { kind: 'text', text: `${lat},${lng}`, meta_message_id: 'm' },
    location: { latitude: lat, longitude: lng, name },
  })

const text = (t: string) => dispatchInboundToOrdering({ ...base, message: { kind: 'text', text: t, meta_message_id: 'm' } })
const tap = (id: string) =>
  dispatchInboundToOrdering({ ...base, message: { kind: 'interactive_reply', reply_id: id, reply_title: '', meta_message_id: 'm' } })
const last = () => sent[sent.length - 1]

beforeEach(() => {
  failNextButtons = false
  onlineOk = false
  for (const k of Object.keys(tables)) delete tables[k]
  sent.length = 0
  tables.ordering_settings = [{
    account_id: ACCOUNT, is_enabled: true, business_name: 'Patty Lane', welcome_text: '',
    trigger_keywords: ['hi', 'menu'], currency: 'USD', delivery_enabled: true, pickup_enabled: true,
    delivery_fee_minor: 300, cash_enabled: true, online_enabled: false, upsell_item_id: FRIES,
    upsell_text: '', review_url: 'https://g.page/r/patty/review', default_ready_minutes: 25, last_order_number: 207,
  }]
  tables.menu_categories = [
    { id: BURGERS, account_id: ACCOUNT, name: 'Burgers', description: 'Beef, chicken', is_active: true },
    { id: SIDES, account_id: ACCOUNT, name: 'Sides', description: '', is_active: true },
  ]
  tables.menu_items = [
    { id: BEEF, account_id: ACCOUNT, category_id: BURGERS, name: 'Beef Patty Burger', description: 'Cheese, tomato', price_minor: 900, image_url: '/api/media/flow-media/account-acc-1/beef.png', is_active: true, is_medicine: false },
    { id: FRIES, account_id: ACCOUNT, category_id: SIDES, name: 'Fries + drink', description: '', price_minor: 600, image_url: null, is_active: true, is_medicine: false },
    { id: WAAKYE, account_id: ACCOUNT, category_id: BURGERS, name: 'Waakye', description: 'Rice and beans', price_minor: 3800, image_url: null, is_active: true, is_medicine: false, options: PROTEIN },
  ]
  tables.orders = []
  tables.order_items = []
  tables.conversations = [
    { id: 'conv-1', account_id: ACCOUNT, status: 'open' },
    { id: 'conv-r', account_id: ACCOUNT, status: 'open' },
  ]
  tables.contacts = [
    { id: 'contact-1', account_id: ACCOUNT, name: 'Ama', phone: '971501234567' },
    { id: 'contact-r', account_id: ACCOUNT, name: 'Kofi', phone: '233241234567' },
  ]
  tables.riders = [{ id: RIDER, account_id: ACCOUNT, name: 'Kofi', phone: '233241234567', is_active: true, on_duty: false }]
})

describe('WhatsApp ordering conversation', () => {
  it('takes an order from "Hi" to the kitchen and through delivery', async () => {
    expect(await text('Hi!')).toEqual({ consumed: true })
    expect(last().body).toContain('Welcome to Patty Lane')
    expect(last().ids).toEqual(['ord:menu', 'ord:track', 'ord:team'])

    await tap('ord:menu')
    expect(last().kind).toBe('list')
    expect(last().ids).toEqual([`ord:cat:${BURGERS}`, `ord:cat:${SIDES}`])

    await tap(`ord:cat:${BURGERS}`)
    expect(last().ids).toEqual([`ord:item:${BEEF}`, `ord:item:${WAAKYE}`, 'ord:menu'])

    await tap(`ord:item:${BEEF}`)
    expect(sent.at(-2)?.kind).toBe('image')
    expect(last().ids).toEqual(['ord:qty:1', 'ord:qty:2', 'ord:qty:3'])

    expect(await text('2')).toEqual({ consumed: true })
    expect(last().body).toContain('2 x Beef Patty Burger  $18.00')
    expect(last().ids).toEqual(['ord:more', 'ord:checkout', 'ord:clear'])

    await tap('ord:checkout')
    expect(last().body).toContain('Add Fries + drink for $6.00?')
    expect(last().ids).toEqual(['ord:up:yes', 'ord:up:no'])

    await text('Yes please! And no onions')
    expect(sent.some((m) => m.body.includes('Fries + drink added') && m.body.includes('no onions'))).toBe(true)
    expect(last().body).toBe('Delivery or pickup?\nDelivery costs $3.00.')
    expect(last().ids).toEqual(['ord:ful:delivery', 'ord:ful:pickup'])

    await tap('ord:ful:delivery')
    expect(last().kind).toBe('location')
    expect(last().body).toContain('Send location')

    await text('12 Park Avenue, Apt 4B')
    expect(last().body).toContain('Should the rider call you on +971501234567?')
    expect(last().ids).toEqual(['ord:phone:yes', 'ord:phone:other'])
    await tap('ord:phone:yes')

    // Nothing is placed until the customer confirms the review.
    expect(tables.orders[0].status).toBe('cart')
    expect(last().body).toContain('Please check your order')
    expect(last().body).toContain('Delivery to: 12 Park Avenue, Apt 4B')
    expect(last().body).toContain('Rider will call: +971501234567')
    expect(last().body).toContain('Total: $27.00')
    expect(last().ids).toEqual(['ord:pay:cash'])

    await tap('ord:pay:cash')
    const order = tables.orders[0]
    expect(order).toMatchObject({
      status: 'placed', order_number: 208, payment_method: 'cash', fulfilment: 'delivery',
      address: '12 Park Avenue, Apt 4B', contact_phone: '971501234567', note: 'no onions', subtotal_minor: 2400, delivery_fee_minor: 300, total_minor: 2700,
    })
    expect(last().body).toContain('Order #208 confirmed')
    expect(last().body).toContain('Total: $27.00')
    expect(last().body).toContain('Delivery to: 12 Park Avenue, Apt 4B')
    expect(last().body).toContain('Pay cash on delivery')

    await text('track')
    expect(last().body).toContain('#208 has been sent to the kitchen')

    const kitchen = (action: 'accept' | 'ready' | 'dispatch' | 'complete', riderId?: string) =>
      applyKitchenAction(db as never, { accountId: ACCOUNT, orderId: order.id as string, action, readyMinutes: 25, actorUserId: 'agent', riderId })

    await expect(kitchen('accept')).resolves.toMatchObject({ status: 'accepted', orderNumber: 208 })
    expect(last().body).toContain('ready in about 25 min')
    await expect(kitchen('accept')).rejects.toThrow('already moved on')
    await kitchen('ready')

    // Ready → sent with Kofi: Kofi gets the job, the customer hears who is coming.
    await expect(kitchen('dispatch', RIDER)).resolves.toMatchObject({ status: 'out_for_delivery' })
    expect(order.rider_id).toBe(RIDER)
    const job = sent.find((m) => m.to === 'conv-r')!
    expect(job.body).toContain('New delivery: order #208')
    expect(job.body).toContain('Collect $27.00 cash')
    expect(job.body).toContain('+971501234567')
    expect(job.body).toContain('12 Park Avenue, Apt 4B')
    expect(job.ids).toEqual([`ord:rd:done:${order.id}`, `ord:rd:issue:${order.id}`])
    expect(last().to).toBe('conv-1')
    expect(last().body).toContain('Kofi is on the way with order #208')

    // Kofi taps Delivered: the order closes and the customer is thanked.
    expect(await riderTap(`ord:rd:done:${order.id}`)).toEqual({ consumed: true })
    expect(order.status).toBe('completed')
    const toCustomer = sent.filter((m) => m.to === 'conv-1')
    expect(toCustomer.at(-3)?.body).toContain('Order #208 has been delivered. Thank you for ordering from Patty Lane!')
    // Cash was taken on delivery, so the customer gets their receipt.
    expect(toCustomer.at(-2)?.body).toContain('*Receipt for order #208*')
    expect(toCustomer.at(-2)?.body).toContain('Paid in cash')
    expect(toCustomer.at(-2)?.body).toContain('Not a VAT invoice')
    expect(toCustomer.at(-1)?.body).toContain('https://g.page/r/patty/review')
    expect(last().to).toBe('conv-r')
    expect(last().body).toContain('#208 marked as delivered')
    expect(last().body).toContain('Cash collected: $27.00')

    // A second tap changes nothing.
    await riderTap(`ord:rd:done:${order.id}`)
    expect(last().body).toContain('already closed')
  })

  it('takes a map pin, then the flat number, and a different number to call', async () => {
    tables.ordering_settings[0].upsell_item_id = null
    await tap(`ord:item:${BEEF}`)
    await tap('ord:qty:1')
    await tap('ord:checkout')
    await tap('ord:ful:delivery')
    expect(last().kind).toBe('location')

    expect(await pin(25.0763, 55.1336, 'Marina Mall')).toEqual({ consumed: true })
    expect(last().body).toContain('Got your location')
    expect(last().ids).toEqual(['ord:adet:skip'])
    await text('Flat 601, blue door')
    expect(tables.orders[0]).toMatchObject({ address: 'Flat 601, blue door, Marina Mall', location_lat: 25.0763, location_lng: 55.1336 })

    await tap('ord:phone:other')
    expect(last().body).toContain('Type the number')
    await text('hello?')
    expect(last().body).toContain("doesn't look like a phone number")
    await text('050 123 4567')
    expect(tables.orders[0].contact_phone).toBe('0501234567')
    expect(last().body).toContain('(map pin saved)')
    expect(last().body).toContain('Rider will call: 0501234567')
  })

  it('ignores a pin sent when no address was asked for', async () => {
    expect(await pin(5.6, -0.18)).toEqual({ consumed: false })
    expect(sent).toHaveLength(0)
  })

  it('offers the WhatsApp number and finds riders when contacts store numbers with a plus', async () => {
    tables.contacts[0].phone = '+971 50 123 4567'
    tables.contacts[1].phone = '+233241234567'
    tables.ordering_settings[0].upsell_item_id = null
    await tap(`ord:item:${BEEF}`)
    await tap('ord:qty:1')
    await tap('ord:checkout')
    await tap('ord:ful:delivery')
    await text('12 Park Avenue')
    expect(last().body).toContain('Should the rider call you on +971501234567?')
    expect(await riderText('start')).toEqual({ consumed: true })
    expect(tables.riders[0].on_duty).toBe(true)
  })

  it('says when it opens again instead of taking orders while closed', async () => {
    tables.ordering_settings[0].timezone = 'Asia/Dubai'
    tables.ordering_settings[0].opening_hours = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }
    expect(await text('menu')).toEqual({ consumed: true })
    expect(last().body).toContain('Patty Lane is closed right now')
    expect(last().ids).toEqual(['ord:track', 'ord:team'])
    await tap('ord:menu')
    expect(last().body).toContain('closed right now')
    await tap('ord:team')
    expect(tables.conversations[0].status).toBe('pending')
    // Ordinary questions still go to the team and the AI agent.
    expect(await text('do you deliver to Marina?')).toEqual({ consumed: false })
    // Riders are not affected.
    expect(await riderText('start')).toEqual({ consumed: true })
    expect(tables.riders[0].on_duty).toBe(true)
    tables.ordering_settings[0].closed_message = 'Back at 6pm!'
    await text('hi')
    expect(last().body).toBe('Back at 6pm!')
  })

  it('lets riders go on and off duty, and only close their own deliveries', async () => {
    expect(await riderText('start')).toEqual({ consumed: true })
    expect(tables.riders[0].on_duty).toBe(true)
    expect(last().body).toContain("You're on duty, Kofi")
    await riderText('Stop')
    expect(tables.riders[0].on_duty).toBe(false)

    // A customer typing "start" is not a rider: left for the team.
    expect(await text('start')).toEqual({ consumed: false })

    // An order that isn't Kofi's.
    tables.orders.push({ id: '00000000-0000-4000-8000-0000000000e1', account_id: ACCOUNT, contact_id: 'contact-1', conversation_id: 'conv-1', status: 'out_for_delivery', fulfilment: 'delivery', rider_id: null, order_number: 300, total_minor: 1000, currency: 'USD', payment_status: 'unpaid' })
    await riderTap('ord:rd:done:00000000-0000-4000-8000-0000000000e1')
    expect(tables.orders[0].status).toBe('out_for_delivery')
    expect(last().body).toContain("isn't assigned to you")

    await riderTap('ord:rd:issue:00000000-0000-4000-8000-0000000000e1')
    expect(tables.conversations[1].status).toBe('pending')
  })

  it('leaves unrelated messages for the team, Flows and the AI agent', async () => {
    expect(await text('hi, are you open on Sunday?')).toEqual({ consumed: false })
    expect(await tap('some_flow_button')).toEqual({ consumed: false })
    expect(sent).toHaveLength(0)
  })

  it('does nothing when ordering is switched off', async () => {
    tables.ordering_settings[0].is_enabled = false
    expect(await text('menu')).toEqual({ consumed: false })
    expect(await tap('ord:menu')).toEqual({ consumed: false })
  })

  it('throws away a basket untouched for over a day', async () => {
    tables.orders.push({ id: 'stale', account_id: ACCOUNT, contact_id: 'contact-1', conversation_id: 'conv-1', status: 'cart', chat_step: 'browsing', currency: 'USD', updated_at: '2020-01-01T00:00:00Z', created_at: '2020-01-01T00:00:00Z' })
    tables.order_items.push({ id: 'l1', order_id: 'stale', menu_item_id: BEEF, name: 'Beef Patty Burger', unit_price_minor: 900, quantity: 3 })
    await tap('ord:checkout')
    expect(last().body).toBe('Your cart is empty.')
    expect(tables.orders.find((o) => o.id === 'stale')).toBeUndefined()
  })

  it('hands the chat to the team on request', async () => {
    await tap('ord:team')
    expect(last().body).toContain('Someone from our team')
    expect(tables.conversations[0].status).toBe('pending')
  })

  it('offers the last delivery address next time', async () => {
    tables.orders.push({ id: 'old', account_id: ACCOUNT, contact_id: 'contact-1', conversation_id: 'conv-1', status: 'completed', fulfilment: 'delivery', address: '5 Ring Road', created_at: '2025-12-01T00:00:00Z' })
    await tap(`ord:item:${FRIES}`)
    await tap('ord:qty:1')
    await tap('ord:checkout') // upsell item already in the cart, so it goes straight to delivery or pickup
    await tap('ord:ful:delivery')
    expect(last().body).toContain('5 Ring Road')
    await tap('ord:addr:last')
    await tap('ord:phone:yes')
    await text('yes')
    const cart = tables.orders.find((o) => o.id !== 'old')!
    expect(cart).toMatchObject({ status: 'placed', address: '5 Ring Road', total_minor: 900 })
  })

  it('asks for the protein first and prices each choice as its own line', async () => {
    tables.ordering_settings[0].upsell_item_id = null
    await tap(`ord:item:${WAAKYE}`)
    expect(last().body).toContain('From $38.00')
    expect(last().body).toContain('Choose your protein')
    expect(last().ids).toEqual(['ord:opt:0', 'ord:opt:1', 'ord:opt:2'])

    expect(await text('fish please')).toEqual({ consumed: true }) // not a choice: asked again
    expect(last().ids).toEqual(['ord:opt:0', 'ord:opt:1', 'ord:opt:2'])

    expect(await text('goat please')).toEqual({ consumed: true })
    expect(last().body).toContain('Waakye (Goat)')
    expect(last().ids).toEqual(['ord:qty:1', 'ord:qty:2', 'ord:qty:3'])
    await text('2')
    expect(last().body).toContain('2 x Waakye (Goat)  $92.00')

    await tap(`ord:item:${WAAKYE}`)
    await tap('ord:opt:1')
    await tap('ord:qty:1')
    await tap(`ord:item:${WAAKYE}`)
    await tap('ord:opt:2')
    await tap('ord:qty:1')

    const lines = tables.order_items.map((l) => [l.name, l.option_name, l.unit_price_minor, l.quantity])
    expect(lines).toEqual([
      ['Waakye (Goat)', 'Goat', 4600, 3],
      ['Waakye (Tilapia)', 'Tilapia', 4400, 1],
    ])
    expect(tables.orders[0].subtotal_minor).toBe(4600 * 3 + 4400)
  })

  it('makes the customer choose again when the picked choice was removed', async () => {
    await tap(`ord:item:${WAAKYE}`)
    await tap('ord:opt:1')
    ;(tables.menu_items[2].options as typeof PROTEIN).choices.splice(1, 1)
    await tap('ord:qty:1')
    expect(tables.order_items).toHaveLength(0)
    expect(last().ids).toEqual(['ord:opt:0', 'ord:opt:1'])
    expect(tables.orders[0].chat_step).toBe('option')
  })

  it('shows the delivery button with a long currency fee (the 20-character limit)', async () => {
    tables.ordering_settings[0].currency = 'AED'
    tables.ordering_settings[0].delivery_fee_minor = 1000
    tables.ordering_settings[0].upsell_item_id = null
    await tap(`ord:item:${BEEF}`)
    await tap('ord:qty:1')
    await tap('ord:checkout')
    expect(last().ids).toEqual(['ord:ful:delivery', 'ord:ful:pickup'])
    expect(last().body).toContain('Delivery costs AED 10.00')
  })

  it('tells the customer and calls the team when a step fails', async () => {
    tables.ordering_settings[0].upsell_item_id = null
    await tap(`ord:item:${FRIES}`)
    await tap('ord:qty:1')
    failNextButtons = true
    expect(await tap('ord:checkout')).toEqual({ consumed: true })
    expect(last().body).toContain('Someone from our team will help')
    expect(tables.conversations[0].status).toBe('pending')
  })
})

describe('medicines (WhatsApp does not allow selling them)', () => {
  it('never lists, shows or adds a product marked as a medicine', async () => {
    // Even a row that somehow slipped past the database rule stays hidden.
    tables.menu_items[0].is_medicine = true
    await text('hi')
    await tap(`ord:cat:${BURGERS}`)
    expect(last().ids).toEqual([`ord:item:${WAAKYE}`, 'ord:menu'])
    await tap(`ord:item:${BEEF}`)
    expect(last().ids).not.toContain(`ord:qty:1`)
    expect(tables.order_items).toHaveLength(0)
  })
})

describe('stock', () => {
  it('hides sold-out products and notes low stock', async () => {
    tables.menu_items[0].stock_qty = 0
    tables.menu_items[2].stock_qty = 3
    await tap(`ord:cat:${BURGERS}`)
    expect(last().ids).toEqual([`ord:item:${WAAKYE}`, 'ord:menu'])
    expect(last().body).toBeTruthy()
    await tap(`ord:item:${BEEF}`)
    expect(last().ids).not.toContain('ord:qty:1')
  })

  it('never puts more in the basket than is in stock', async () => {
    tables.menu_items[0].stock_qty = 2
    await tap(`ord:item:${BEEF}`)
    await tap('ord:qty:3')
    expect(last().body).toContain('Only 2 more Beef Patty Burger left, so I added 2')
    expect(tables.order_items[0].quantity).toBe(2)
    await tap(`ord:item:${BEEF}`)
    await tap('ord:qty:1')
    expect(last().body).toContain('already has all 2 Beef Patty Burger')
    expect(tables.order_items[0].quantity).toBe(2)
  })

  it('stops the order at checkout when stock ran out meanwhile', async () => {
    tables.ordering_settings[0].upsell_item_id = null
    tables.menu_items[0].stock_qty = 5
    await tap(`ord:item:${BEEF}`)
    await tap('ord:qty:2')
    tables.menu_items[0].stock_qty = 1
    await tap('ord:checkout')
    for (let i = 0; i < 6 && tables.orders[0].status === 'cart'; i++) {
      const next = last().ids.find((id) => /ord:(ful:pickup|phone:yes|pay:cash|confirm|place)/.test(id))
      if (!next) break
      await tap(next)
    }
    expect(tables.orders[0].status).toBe('cart')
    expect(sent.some((m) => m.body.includes('only 1 Beef Patty Burger left'))).toBe(true)
  })
})

describe('card and bank transfer', () => {
  const toReview = async () => {
    tables.ordering_settings[0].upsell_item_id = null
    tables.ordering_settings[0].delivery_enabled = false
    await tap(`ord:item:${BEEF}`)
    await tap('ord:qty:1')
    await tap('ord:checkout')
  }

  it('offers card, bank transfer and cash, and a card order waits for the team to send the link', async () => {
    onlineOk = true
    tables.ordering_settings[0].online_enabled = true
    tables.payment_options = [{ account_id: ACCOUNT, transfer_enabled: true, transfer_details: 'GCB Bank\nPatty Lane Ltd\n1234567890', card_link_by_staff: true }]
    await toReview()
    expect(last().ids).toEqual(['ord:pay:online', 'ord:pay:transfer', 'ord:pay:cash'])
    expect(last().body).toContain('How would you like to pay?')

    await tap('ord:pay:online')
    expect(tables.orders[0]).toMatchObject({ status: 'awaiting_payment', payment_method: 'online', payment_request_id: null, order_number: 208 })
    expect(last().body).toContain("We'll send you a secure card payment link here shortly")
    expect(last().body).not.toContain('https://')
  })

  it('sends the card link straight away when the bot sends card links', async () => {
    onlineOk = true
    tables.ordering_settings[0].online_enabled = true
    tables.payment_options = [{ account_id: ACCOUNT, transfer_enabled: false, transfer_details: '', card_link_by_staff: false }]
    await toReview()
    expect(last().ids).toEqual(['ord:pay:online', 'ord:pay:cash'])
    await tap('ord:pay:online')
    expect(tables.orders[0]).toMatchObject({ status: 'awaiting_payment', payment_method: 'online', payment_request_id: 'req-1' })
    expect(last().body).toContain('https://pay.example/abc')
  })

  it('a bank transfer order gets the bank details with the order number as the reference', async () => {
    tables.payment_options = [{ account_id: ACCOUNT, transfer_enabled: true, transfer_details: 'GCB Bank\nPatty Lane Ltd\n1234567890', card_link_by_staff: true }]
    await toReview()
    expect(last().ids).toEqual(['ord:pay:transfer', 'ord:pay:cash'])
    await text('bank transfer')
    expect(tables.orders[0]).toMatchObject({ status: 'awaiting_payment', payment_method: 'transfer', payment_request_id: null })
    expect(last().body).toContain('GCB Bank\nPatty Lane Ltd\n1234567890')
    expect(last().body).toContain('Amount: $9.00')
    expect(last().body).toContain('Reference: Order #208')
    await text('track')
    expect(last().body).toContain('#208 is waiting for payment')
  })

  it('does not offer bank transfer without bank details', async () => {
    tables.payment_options = [{ account_id: ACCOUNT, transfer_enabled: true, transfer_details: '  ', card_link_by_staff: true }]
    await toReview()
    expect(last().ids).toEqual(['ord:pay:cash'])
    await tap('ord:pay:transfer')
    expect(tables.orders[0]).toMatchObject({ status: 'placed', payment_method: 'cash' })
  })
})
