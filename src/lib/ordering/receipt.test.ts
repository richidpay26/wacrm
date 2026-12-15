import { describe, expect, it } from 'vitest'
import { buildDoc, docAllowed, docsFor, formatWhen, isPaid, NOT_VAT, receiptText, type PrintBusiness, type PrintLine, type PrintOrder } from './receipt'
import { asciiMoney, row, toAscii, toEscPos, wrap, toPrintHtml, toBrowserHtml } from './escpos'

const biz: PrintBusiness = { name: 'Mama Kitchen', phone: '+233 24 000 0000', address: 'Osu, Accra', footer: 'Thank you', timezone: 'Africa/Accra' }

function order(p: Partial<PrintOrder> = {}): PrintOrder {
  return {
    order_number: 42,
    status: 'accepted',
    fulfilment: 'delivery',
    payment_method: 'cash',
    payment_status: 'unpaid',
    currency: 'GHS',
    subtotal_minor: 9000,
    delivery_fee_minor: 1000,
    total_minor: 10000,
    note: 'No pepper',
    address: 'House 5, Labone',
    contact_phone: '233240000001',
    customer_name: 'Ama',
    placed_at: '2026-12-15T14:05:00Z',
    created_at: '2026-12-15T14:00:00Z',
    completed_at: null,
    cancelled_at: null,
    payment_reference: null,
    lines: [
      { name: 'Jollof rice, chicken', quantity: 2, unit_price_minor: 3500 },
      { name: 'Sobolo', quantity: 1, unit_price_minor: 2000 },
    ],
    ...p,
  }
}

const texts = (doc: PrintLine[]) => doc.map((l) => (l.kind === 'text' ? l.text : l.kind === 'row' ? `${l.left}|${l.right}` : l.kind)).join('\n')

describe('which documents an order has', () => {
  it('a cash order in the kitchen has a ticket and a bill, no receipt', () => {
    expect(docsFor(order())).toEqual(['ticket', 'bill'])
    expect(docAllowed('receipt', order())).toBe(false)
  })
  it('an online order paid has a ticket and a receipt', () => {
    const o = order({ payment_method: 'online', payment_status: 'paid' })
    expect(isPaid(o)).toBe(true)
    expect(docsFor(o)).toEqual(['ticket', 'receipt'])
  })
  it('a completed cash order counts as paid and only needs a receipt', () => {
    const o = order({ status: 'completed', completed_at: '2026-12-15T15:00:00Z' })
    expect(isPaid(o)).toBe(true)
    expect(docsFor(o)).toEqual(['receipt'])
    expect(docAllowed('ticket', o)).toBe(true)
  })
  it('nothing before the order is placed, and an unpaid cancelled order has nothing', () => {
    expect(docsFor(order({ status: 'awaiting_payment' }))).toEqual([])
    expect(docsFor(order({ status: 'cancelled' }))).toEqual([])
    expect(docAllowed('ticket', order({ status: 'cancelled' }))).toBe(false)
  })
  it('a paid order cancelled later still has its receipt, with the refund owed', () => {
    const o = order({ status: 'cancelled', payment_method: 'online', payment_status: 'paid' })
    expect(docsFor(o)).toEqual(['receipt'])
    expect(texts(buildDoc('receipt', o, biz))).toContain('Refund owed: GH₵100.00')
  })
})

describe('buildDoc', () => {
  it('the kitchen ticket has items and the note but no prices', () => {
    const out = texts(buildDoc('ticket', order(), biz))
    expect(out).toContain('Kitchen ticket')
    expect(out).toContain('2 x Jollof rice, chicken')
    expect(out).toContain('Note: No pepper')
    expect(out).not.toContain('GH₵35.00')
    expect(out).toContain('Not paid: GH₵100.00 to collect')
  })
  it('retail shops get a packing slip', () => {
    expect(texts(buildDoc('ticket', order(), biz, { vocab: 'retail' }))).toContain('Packing slip')
  })
  it('the bill shows the business, the money and how to pay, and is not a VAT invoice', () => {
    const out = texts(buildDoc('bill', order(), biz))
    expect(out).toContain('Mama Kitchen')
    expect(out).toContain('Tel +233 24 000 0000')
    expect(out).toContain('|GH₵70.00')
    expect(out).toContain('GH₵35.00 each')
    expect(out).toContain('Delivery|GH₵10.00')
    expect(out).toContain('Total|GH₵100.00')
    expect(out).toContain('Pay the rider on delivery')
    expect(out).toContain(NOT_VAT)
    expect(out).toContain('+233240000001')
  })
  it('the receipt says how it was paid, and copy on a reprint', () => {
    const o = order({ payment_method: 'online', payment_status: 'paid', payment_reference: 'ord_abc123' })
    const first = texts(buildDoc('receipt', o, biz))
    expect(first).toContain('Receipt')
    expect(first).toContain('Paid online|GH₵100.00')
    expect(first).toContain('Ref ord_abc123')
    expect(first).not.toContain('copy')
    expect(texts(buildDoc('receipt', o, biz, { copy: true }))).toContain('Receipt (copy)')
  })
  it('a bank transfer receipt says so, on paper and on WhatsApp', () => {
    const o = order({ payment_method: 'transfer', payment_status: 'paid' })
    expect(docsFor(o)).toEqual(['ticket', 'receipt'])
    expect(texts(buildDoc('receipt', o, biz))).toContain('Paid by bank transfer|GH₵100.00')
    expect(receiptText(o, biz)).toContain('Paid by bank transfer')
    expect(docsFor({ ...o, status: 'awaiting_payment', payment_status: 'unpaid' })).toEqual([])
  })
  it('no subtotal line when there is no delivery fee', () => {
    const out = texts(buildDoc('bill', order({ fulfilment: 'pickup', delivery_fee_minor: 0, subtotal_minor: 9000, total_minor: 9000 }), biz))
    expect(out).not.toContain('Subtotal')
    expect(out).toContain('Pay when you collect')
  })
})

describe('receiptText (WhatsApp)', () => {
  it('lists the lines, the total, the payment and the VAT note', () => {
    const txt = receiptText(order({ status: 'completed', completed_at: '2026-12-15T15:00:00Z' }), biz)
    expect(txt).toContain('*Receipt for order #42*')
    expect(txt).toContain('2 x Jollof rice, chicken  GH₵70.00')
    expect(txt).toContain('*Total: GH₵100.00*')
    expect(txt).toContain('Paid in cash')
    expect(txt).toContain('15 Dec 2026, 15:00')
    expect(txt).toContain(`_${NOT_VAT}_`)
  })
})

describe('formatWhen', () => {
  it('uses the business time zone and survives a bad one', () => {
    expect(formatWhen('2026-12-15T14:05:00Z', 'Asia/Dubai')).toBe('15 Dec 2026, 18:05')
    expect(formatWhen('2026-12-15T14:05:00Z', 'Not/AZone')).toBe('15 Dec 2026, 14:05')
    expect(formatWhen(null, 'UTC')).toBe('')
  })
})

describe('escpos', () => {
  it('folds text to ASCII and writes cedis as GHS', () => {
    expect(toAscii('Café — GH₵5')).toBe('Cafe - GHS 5')
    expect(asciiMoney('GHS')(125000)).toBe('GHS 1,250.00')
    expect(asciiMoney('USD')(500)).toBe('$5.00')
  })
  it('wraps words and breaks very long ones', () => {
    expect(wrap('one two three', 7)).toEqual(['one two', 'three'])
    expect(wrap('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij'])
  })
  it('right-aligns amounts to the paper width', () => {
    expect(row('Total', '10.00', 16)).toEqual(['Total      10.00'])
    const long = row('A very long item name here', '10.00', 16)
    expect(long.every((l) => l.length <= 16)).toBe(true)
    expect(long[long.length - 1].endsWith('10.00')).toBe(true)
  })
  it('builds ESC/POS that starts with init, keeps lines inside 32 columns and has no non-ASCII bytes', () => {
    const doc = buildDoc('receipt', order({ status: 'completed' }), biz, { money: asciiMoney('GHS') })
    const bytes = toEscPos(doc, '58')
    expect([bytes[0], bytes[1]]).toEqual([0x1b, 0x40])
    expect(Array.from(bytes).every((b) => b < 0x80)).toBe(true)
    const text = Array.from(bytes).map((b) => String.fromCharCode(b)).join('')
    expect(text).toContain('GHS 100.00')
    expect(text).not.toContain('₵')
    // no cut command on 58 mm unless asked
    expect(text.includes(String.fromCharCode(0x1d, 0x56))).toBe(false)
    expect(toEscPos(doc, '80', { cut: true }).slice(-4)).toEqual(Uint8Array.from([0x1d, 0x56, 0x42, 0x00]))
  })
  it('escapes HTML for PassPRNT and the browser', () => {
    const doc: PrintLine[] = [{ kind: 'text', text: '<b>Fish & chips</b>' }]
    expect(toPrintHtml(doc, '58')).toContain('&lt;b&gt;Fish &amp; chips&lt;/b&gt;')
    expect(toBrowserHtml(doc, '80', 'Receipt')).toContain('width:72mm')
  })
})
