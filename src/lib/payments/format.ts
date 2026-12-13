// Browser-safe money helpers (no Node imports), shared by the inbox UI and the server.

/** "120.5" → 12050. Returns null for anything that isn't a positive amount with ≤ 2 decimals. */
export function toMinorUnits(input: unknown): number | null {
  const s = typeof input === 'number' ? String(input) : typeof input === 'string' ? input.trim() : ''
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null
  const [whole, frac = ''] = s.split('.')
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, '0'))
  return minor > 0 ? minor : null
}

export function formatMinor(amountMinor: number, currency: string): string {
  const major = (amountMinor / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const symbol: Record<string, string> = { GHS: 'GH₵', NGN: '₦', USD: '$', ZAR: 'R', KES: 'KSh ', XOF: 'CFA ' }
  return `${symbol[currency] ?? currency + ' '}${major}`
}
