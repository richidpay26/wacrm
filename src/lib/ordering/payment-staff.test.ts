/**
 * The team's payment steps on the orders board: send the card link for a
 * card order, and mark a bank transfer paid. Meta sends are recorded.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parsePaymentOptions, transferAvailable } from '@/lib/payments/options'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const sent: string[] = []
let windowClosed = false

function fakeDb() {
  return {
    from(table: string) {
      tables[table] ??= []
      const filters: ((r: Row) => boolean)[] = []
      let patch: Row | null = null
      let insert: Row | null = null
      const run = () => {
        if (insert) {
          const row = { id: `req-${tables[table].length + 1}`, status: 'pending', ...insert }
          tables[table].push(row)
          return [row]
        }
        const matched = tables[table].filter((r) => filters.every((f) => f(r)))
        if (patch) matched.forEach((r) => Object.assign(r, patch))
        return matched.map((r) => ({ ...r }))
      }
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
        is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
        update: (p: Row) => ((patch = p), b),
        insert: (p: Row) => ((insert = p), b),
        maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
        single: async () => ({ data: run()[0] ?? null, error: null }),
        then: (res: (r: { data: Row[]; error: null }) => unknown) => Promise.resolve().then(() => res({ data: run(), error: null })),
      }
      return b
    },
  }
}
const db = fakeDb()

vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: async (a: { text: string }) => {
    if (windowClosed) throw new Error('outside the 24-hour window')
    sent.push(a.text)
    return { whatsapp_message_id: 'w' }
  },
}))
vi.mock('./print-data', () => ({
  sendWhatsAppReceipt: async () => {
    sent.push('RECEIPT')
  },
}))
vi.mock('@/lib/payments/gateway', () => ({
  GatewayError: class extends Error {},
  loadGateway: async () => ({ provider: 'paystack', secret: 'x', currency: 'GHS', testMode: false, isActive: true }),
  createCheckout: async (_g: unknown, a: { reference: string }) => ({ url: `https://pay.example/${a.reference}`, providerRef: null }),
}))

const { markOrderTransferPaid, sendOrderCardLink } = await import('./payment')
const ACC = 'acc-1'
const ORDER = 'order-1'

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k]
  sent.length = 0
  windowClosed = false
  process.env.NEXT_PUBLIC_SITE_URL = 'https://crm.example.com'
  tables.payment_configs = [{ account_id: ACC, is_active: true, currency: 'GHS' }]
  tables.contacts = [{ id: 'contact-1', account_id: ACC, name: 'Ama', phone: '233200000001', email: null }]
  tables.account_plans = []
  tables.orders = [
    {
      id: ORDER, account_id: ACC, order_number: 208, status: 'awaiting_payment', payment_method: 'online', payment_status: 'unpaid',
      payment_request_id: null, total_minor: 4500, currency: 'GHS', contact_id: 'contact-1', conversation_id: 'conv-1',
    },
  ]
})

describe('sendOrderCardLink', () => {
  it('makes the link once, sends it, and sends the same link on a second tap', async () => {
    const r = await sendOrderCardLink(db as never, { accountId: ACC, orderId: ORDER, userId: 'agent' })
    expect(r.warning).toBeUndefined()
    expect(tables.payment_requests).toHaveLength(1)
    expect(tables.orders[0].payment_request_id).toBe(tables.payment_requests[0].id)
    expect(tables.payment_requests[0]).toMatchObject({ amount_minor: 4500, currency: 'GHS', created_by: 'agent', provider: 'paystack' })
    expect(sent.at(-1)).toContain('Order #208 (GH₵45.00)')
    expect(sent.at(-1)).toContain(String(tables.payment_requests[0].authorization_url))

    await sendOrderCardLink(db as never, { accountId: ACC, orderId: ORDER, userId: 'agent' })
    expect(tables.payment_requests).toHaveLength(1)
    expect(sent).toHaveLength(2)
  })

  it('warns when WhatsApp refuses the message but keeps the link', async () => {
    windowClosed = true
    const r = await sendOrderCardLink(db as never, { accountId: ACC, orderId: ORDER, userId: 'agent' })
    expect(r.warning).toContain('24-hour')
    expect(tables.orders[0].payment_request_id).toBeTruthy()
  })

  it('refuses a transfer order, another account, and an order already paid', async () => {
    tables.orders[0].payment_method = 'transfer'
    await expect(sendOrderCardLink(db as never, { accountId: ACC, orderId: ORDER, userId: 'a' })).rejects.toThrow('not set to pay by card')
    await expect(sendOrderCardLink(db as never, { accountId: 'acc-2', orderId: ORDER, userId: 'a' })).rejects.toThrow('Order not found')
    tables.orders[0].status = 'placed'
    await expect(sendOrderCardLink(db as never, { accountId: ACC, orderId: ORDER, userId: 'a' })).rejects.toThrow('no longer waiting')
  })
})

describe('markOrderTransferPaid', () => {
  beforeEach(() => {
    tables.orders[0].payment_method = 'transfer'
  })

  it('sends the order to the kitchen, tells the customer and sends the receipt', async () => {
    const r = await markOrderTransferPaid(db as never, { accountId: ACC, orderId: ORDER, userId: 'agent' })
    expect(r.warning).toBeUndefined()
    expect(tables.orders[0]).toMatchObject({ status: 'placed', payment_status: 'paid' })
    expect(tables.orders[0].placed_at).toBeTruthy()
    expect(sent[0]).toContain('Payment received. Order #208 is confirmed and has gone to the kitchen')
    expect(sent[1]).toBe('RECEIPT')
  })

  it('only marks bank transfer orders, and only once', async () => {
    await markOrderTransferPaid(db as never, { accountId: ACC, orderId: ORDER, userId: 'agent' })
    await expect(markOrderTransferPaid(db as never, { accountId: ACC, orderId: ORDER, userId: 'agent' })).rejects.toThrow('no longer waiting')
    tables.orders[0].status = 'awaiting_payment'
    tables.orders[0].payment_method = 'online'
    await expect(markOrderTransferPaid(db as never, { accountId: ACC, orderId: ORDER, userId: 'agent' })).rejects.toThrow(
      'Only bank transfer',
    )
  })
})

describe('payment options', () => {
  it('needs bank details before bank transfer can be on', () => {
    expect(parsePaymentOptions({ transfer_enabled: true, transfer_details: '  ' })).toEqual({
      ok: false,
      error: 'Add your bank details before turning on bank transfer.',
    })
    expect(parsePaymentOptions({ transfer_enabled: true, transfer_details: 'GCB 123\r\nAma' })).toEqual({
      ok: true,
      value: { transfer_enabled: true, transfer_details: 'GCB 123\nAma', card_link_by_staff: true },
    })
    expect(parsePaymentOptions({ transfer_details: 'x'.repeat(601) }).ok).toBe(false)
    expect(parsePaymentOptions({ card_link_by_staff: false })).toMatchObject({ ok: true, value: { card_link_by_staff: false } })
    expect(transferAvailable({ transfer_enabled: true, transfer_details: '' })).toBe(false)
    expect(transferAvailable({ transfer_enabled: false, transfer_details: 'GCB' })).toBe(false)
  })
})
