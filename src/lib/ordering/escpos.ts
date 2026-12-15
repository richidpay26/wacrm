/**
 * Turns a PrintLine[] document into what printers take. Browser-safe.
 *
 *   toEscPos   raw ESC/POS bytes for 58 mm and 80 mm thermal printers,
 *              sent over Bluetooth (Web Bluetooth) or handed to RawBT.
 *   toPrintHtml  a small standalone HTML page for Star PassPRNT.
 *
 * Cheap thermal printers only know a code page, not UTF-8, so the
 * ESC/POS text is folded to plain ASCII: accents dropped, "₵" written
 * as the currency code. 58 mm paper fits 32 characters a line, 80 mm 48.
 */
import { formatMinor } from '@/lib/payments/format'
import type { PrintLine } from './receipt'

export type Paper = '58' | '80'

export function columns(paper: Paper): number {
  return paper === '80' ? 48 : 32
}

/** "GH₵1,250.00" on screen becomes "GHS 1,250.00" on the printer. */
export function asciiMoney(currency: string): (minor: number) => string {
  return (minor: number) => {
    const s = formatMinor(minor, currency)
    return /^[\x20-\x7e]*$/.test(s) ? s : `${currency} ${(minor / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
  }
}

export function toAscii(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/GH₵/g, 'GHS ')
    .replace(/₵/g, 'GHS ')
    .replace(/₦/g, 'NGN ')
    .replace(/[^\x20-\x7e]/g, '?')
}

/** Word-wraps to `width`, breaking words longer than a line. */
export function wrap(text: string, width: number): string[] {
  const out: string[] = []
  let line = ''
  for (const raw of text.split(/\s+/).filter(Boolean)) {
    let word = raw
    while (word.length > width) {
      if (line) {
        out.push(line)
        line = ''
      }
      out.push(word.slice(0, width))
      word = word.slice(width)
    }
    if (!line) line = word
    else if (line.length + 1 + word.length <= width) line += ` ${word}`
    else {
      out.push(line)
      line = word
    }
  }
  if (line) out.push(line)
  return out.length ? out : ['']
}

/** Left text and right amount on one line; the left side wraps above when both do not fit. */
export function row(left: string, right: string, width: number): string[] {
  if (left.length + 1 + right.length <= width) return [left + ' '.repeat(width - left.length - right.length) + right]
  const lines = wrap(left, width)
  const last = lines[lines.length - 1]
  if (last.length + 1 + right.length <= width) {
    lines[lines.length - 1] = last + ' '.repeat(width - last.length - right.length) + right
    return lines
  }
  return [...lines, ' '.repeat(Math.max(0, width - right.length)) + right]
}

const ESC = 0x1b
const GS = 0x1d

export function toEscPos(doc: PrintLine[], paper: Paper, opts: { cut?: boolean } = {}): Uint8Array {
  const width = columns(paper)
  const bytes: number[] = [ESC, 0x40] // initialise
  const push = (s: string) => {
    for (const ch of s) bytes.push(ch.charCodeAt(0))
    bytes.push(0x0a)
  }
  const style = (align: 'left' | 'center' | 'right', bold: boolean, big: boolean) => {
    bytes.push(ESC, 0x61, align === 'center' ? 1 : align === 'right' ? 2 : 0)
    bytes.push(ESC, 0x45, bold ? 1 : 0)
    bytes.push(GS, 0x21, big ? 0x11 : 0x00)
  }

  for (const l of doc) {
    if (l.kind === 'gap') {
      style('left', false, false)
      push('')
    } else if (l.kind === 'rule') {
      style('left', false, false)
      push('-'.repeat(width))
    } else if (l.kind === 'text') {
      const big = !!l.big
      style(l.align ?? 'left', !!l.bold, big)
      for (const line of wrap(toAscii(l.text), big ? Math.floor(width / 2) : width)) push(line)
    } else {
      const big = !!l.big
      style('left', !!l.bold, big)
      for (const line of row(toAscii(l.left), toAscii(l.right), big ? Math.floor(width / 2) : width)) push(line)
    }
  }
  style('left', false, false)
  bytes.push(ESC, 0x64, 4) // feed 4 lines so the tear bar clears the text
  if (opts.cut) bytes.push(GS, 0x56, 0x42, 0x00)
  return Uint8Array.from(bytes)
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** A self-contained HTML page sized to the paper, for Star PassPRNT. */
export function toPrintHtml(doc: PrintLine[], paper: Paper): string {
  const px = paper === '80' ? 576 : 384 // printable dots at 203 dpi
  const body = doc
    .map((l) => {
      if (l.kind === 'gap') return '<div style="height:12px"></div>'
      if (l.kind === 'rule') return '<div style="border-top:2px dashed #000;margin:6px 0"></div>'
      const size = l.big ? '30px' : '22px'
      const weight = l.bold ? '700' : '400'
      if (l.kind === 'text') {
        return `<div style="text-align:${l.align ?? 'left'};font-size:${size};font-weight:${weight}">${esc(l.text)}</div>`
      }
      return `<div style="display:flex;justify-content:space-between;gap:8px;font-size:${size};font-weight:${weight}"><span>${esc(l.left)}</span><span style="white-space:nowrap">${esc(l.right)}</span></div>`
    })
    .join('')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="format-detection" content="telephone=no"></head><body style="margin:0;width:${px}px;font-family:Arial,Helvetica,sans-serif;line-height:1.3;color:#000">${body}</body></html>`
}

/** Base64 for the RawBT intent link. */
export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

/**
 * The page the browser's print window prints (receipt printer driver, or
 * Save as PDF). Printed from a hidden frame so the app's own layout never
 * leaks onto the paper. Width is the printable area of the roll.
 */
export function toBrowserHtml(doc: PrintLine[], paper: Paper, title: string): string {
  const mm = paper === '80' ? 72 : 48
  const body = doc
    .map((l) => {
      if (l.kind === 'gap') return '<div class="g"></div>'
      if (l.kind === 'rule') return '<div class="r"></div>'
      const cls = [l.big ? 'b' : '', l.bold ? 's' : ''].filter(Boolean).join(' ')
      if (l.kind === 'text') return `<div class="${cls}" style="text-align:${l.align ?? 'left'}">${esc(l.text)}</div>`
      return `<div class="w ${cls}"><span>${esc(l.left)}</span><span class="n">${esc(l.right)}</span></div>`
    })
    .join('')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{margin:2mm}
*{box-sizing:border-box}
body{margin:0;color:#000;background:#fff;font:${paper === '80' ? '10.5pt' : '9.5pt'}/1.3 Arial,Helvetica,sans-serif;font-variant-numeric:tabular-nums}
main{width:${mm}mm}
.b{font-size:1.4em}.s{font-weight:700}
.g{height:.8em}.r{border-top:1px dashed #000;margin:.4em 0}
.w{display:flex;justify-content:space-between;gap:.5em}.n{white-space:nowrap}
</style></head><body><main>${body}</main></body></html>`
}
