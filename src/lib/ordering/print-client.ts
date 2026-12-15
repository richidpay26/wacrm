/** Browser helpers shared by the print screen and the board's auto-print. */
import { printBytes } from './bluetooth-printer'
import { asciiMoney, toEscPos, type Paper } from './escpos'
import { buildDoc, type DocKind, type PrintBusiness, type PrintLine, type PrintOrder } from './receipt'

export interface PrintPayload {
  order: PrintOrder & { id: string; receipt_printed_at: string | null }
  business: PrintBusiness
  vocab: 'restaurant' | 'retail'
  docs: DocKind[]
}

export async function fetchPrintPayload(orderId: string): Promise<PrintPayload> {
  const res = await fetch(`/api/ordering/orders/${orderId}/print`, { cache: 'no-store' })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? 'Could not load the order.')
  return json.data as PrintPayload
}

/** The document as lines. `forPrinter` swaps "GH₵" for "GHS" since thermal printers have no ₵. */
export function docFor(kind: DocKind, p: PrintPayload, forPrinter = false): PrintLine[] {
  return buildDoc(kind, p.order, p.business, {
    vocab: p.vocab,
    copy: kind === 'receipt' && !!p.order.receipt_printed_at,
    money: forPrinter ? asciiMoney(p.order.currency) : undefined,
  })
}

export function escPosFor(kind: DocKind, p: PrintPayload, paper: Paper): Uint8Array {
  return toEscPos(docFor(kind, p, true), paper, { cut: paper === '80' })
}

/** Records a receipt print so the next one says copy. Quiet on failure. */
export async function recordPrint(orderId: string, kind: DocKind): Promise<void> {
  if (kind !== 'receipt') return
  await fetch(`/api/ordering/orders/${orderId}/print`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ doc: kind }),
  }).catch(() => undefined)
}

/** Board auto-print: fetches the order and sends its kitchen ticket to the connected printer. */
export async function autoPrintTicket(orderId: string, paper: Paper): Promise<void> {
  const p = await fetchPrintPayload(orderId)
  if (!p.docs.includes('ticket')) return
  await printBytes(escPosFor('ticket', p, paper))
}
