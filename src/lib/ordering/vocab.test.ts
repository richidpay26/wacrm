import { describe, expect, it } from 'vitest'
import { loadOrderingVocab, orderingVocab, restartWord, vocabForBusinessType } from './vocab'
import { customerUpdateText, reviewRequestText, trackingText } from './logic'

describe('ordering vocabulary', () => {
  it('accounts without a plan keep the restaurant words', () => {
    expect(vocabForBusinessType(null).key).toBe('restaurant')
    expect(vocabForBusinessType(undefined).key).toBe('restaurant')
    expect(vocabForBusinessType('restaurant').key).toBe('restaurant')
  })
  it('shops, pharmacies and general businesses use retail words', () => {
    for (const t of ['shop', 'pharmacy', 'crm', 'appointments']) expect(vocabForBusinessType(t).key).toBe('retail')
  })
  it('loads from the plan row and falls back to restaurant on errors', async () => {
    const db = (row: unknown, fail = false) => ({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              if (fail) throw new Error('down')
              return { data: row }
            },
          }),
        }),
      }),
    })
    expect((await loadOrderingVocab(db({ business_type: 'shop' }), 'a')).key).toBe('retail')
    expect((await loadOrderingVocab(db(null), 'a')).key).toBe('restaurant')
    expect((await loadOrderingVocab(db(null, true), 'a')).key).toBe('restaurant')
  })
  it('restart word prefers the vocab word, then a non-greeting trigger word', () => {
    const retail = orderingVocab('retail')
    expect(restartWord(retail, ['hi', 'hello', 'shop', 'order'])).toBe('shop')
    expect(restartWord(retail, ['hi', 'catalogue'])).toBe('catalogue')
    expect(restartWord(retail, ['hi'])).toBe('hi')
    expect(restartWord(retail, [])).toBe('shop')
  })
})

describe('customer messages with retail words', () => {
  const retail = orderingVocab('retail')
  it('never mentions the kitchen or food', () => {
    const accepted = customerUpdateText('accepted', { order_number: 12, fulfilment: 'pickup', ready_minutes: 30 }, {}, retail)
    expect(accepted).toContain('#12')
    expect(accepted).not.toMatch(/kitchen|meal|food/i)
    expect(reviewRequestText('https://example.com/r', retail)).not.toMatch(/food/i)
  })
  it('tracking tells the customer to send the shop word', () => {
    const text = trackingText({ status: 'accepted', order_number: 3, fulfilment: 'delivery', ready_minutes: 20, accepted_at: new Date().toISOString() }, Date.now(), retail, 'shop')
    expect(text).not.toMatch(/kitchen/i)
  })
  it('restaurant defaults are unchanged', () => {
    expect(customerUpdateText('accepted', { order_number: 1, fulfilment: 'delivery', ready_minutes: 20 })).toMatch(/kitchen/i)
  })
})
