import { describe, expect, it } from 'vitest'
import { looksLikeMedicine } from './medicine'
import { parseItem } from './validate'

describe('looksLikeMedicine', () => {
  it('spots doses, dosage forms and common drug names', () => {
    expect(looksLikeMedicine('Paracetamol 500mg')).toBe(true)
    expect(looksLikeMedicine('Coartem')).toBe(true)
    expect(looksLikeMedicine('Cough syrup')).toBe(true)
    expect(looksLikeMedicine('Vitamin', '30 capsules')).toBe(true)
    expect(looksLikeMedicine('Amoxiclav 625')).toBe(true)
  })
  it('leaves everyday pharmacy products alone', () => {
    for (const n of ['Hand cream', 'Toothpaste', 'Baby diapers', 'Sunscreen SPF 50', 'Face masks (50)', 'Shower gel 500 ml', 'Thermometer']) {
      expect(looksLikeMedicine(n)).toBe(false)
    }
  })
})

describe('item validation', () => {
  it('refuses a medicine that is offered in WhatsApp', () => {
    expect(parseItem({ is_medicine: true, is_active: true }, true)).toMatchObject({ ok: false })
    expect(parseItem({ is_medicine: true, is_active: false }, true)).toEqual({ ok: true, value: { is_medicine: true, is_active: false } })
    expect(parseItem({ is_medicine: false }, true)).toEqual({ ok: true, value: { is_medicine: false } })
  })
})
