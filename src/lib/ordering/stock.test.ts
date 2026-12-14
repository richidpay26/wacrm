import { describe, expect, it } from 'vitest'
import { parseItem } from './validate'

const base = { category_id: '00000000-0000-4000-8000-000000000001', name: 'Rice 5kg', price: '120' }

describe('product stock', () => {
  it('reads a count, zero, or empty for not counted', () => {
    const v = (stock: unknown) => {
      const r = parseItem({ ...base, stock_qty: stock }, true)
      return r.ok ? r.value.stock_qty : r.error
    }
    expect(v('12')).toBe(12)
    expect(v(0)).toBe(0)
    expect(v('')).toBeNull()
    expect(v(null)).toBeNull()
    expect(v('-1')).toMatch(/whole number/)
    expect(v('2.5')).toMatch(/whole number/)
  })
  it('leaves stock alone when the field is not sent', () => {
    const r = parseItem({ name: 'Rice' }, true)
    expect(r.ok && 'stock_qty' in r.value).toBe(false)
  })
})
