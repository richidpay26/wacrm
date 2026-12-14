import { describe, expect, it } from 'vitest'
import { BUSINESS_TYPES, PRESETS, PRESETS_LIST, isBusinessType, presetFor } from './presets'
import { getFlowTemplate } from '@/lib/flows/templates'
import { parseNewBusiness } from './businesses'

describe('business presets', () => {
  it('has one preset per business type, in list order', () => {
    expect(PRESETS_LIST.map((p) => p.type)).toEqual([...BUSINESS_TYPES])
    for (const t of BUSINESS_TYPES) expect(PRESETS[t].type).toBe(t)
  })
  it('falls back to a general business for unknown or missing values', () => {
    expect(presetFor(undefined).type).toBe('crm')
    expect(presetFor('bakery').type).toBe('crm')
    expect(isBusinessType('pharmacy')).toBe(true)
    expect(isBusinessType('PHARMACY')).toBe(false)
  })
  it('only names starter flows that exist', () => {
    for (const p of PRESETS_LIST) for (const slug of p.starterFlows) expect(getFlowTemplate(slug)).not.toBeNull()
  })
  it('ordering presets have trigger words, and pharmacy forbids medicines', () => {
    for (const p of PRESETS_LIST.filter((x) => x.ordering)) expect(p.triggerKeywords.length).toBeGreaterThan(0)
    expect(PRESETS.pharmacy.noMedicines).toBe(true)
    expect(PRESETS.pharmacy.starterFlows).toContain('prescription_photo')
    expect(PRESETS.appointments.ordering).toBe(false)
    expect(PRESETS.appointments.bookings).toBe(true)
  })
  it('the create form accepts every preset and rejects others', () => {
    const base = { business_name: 'Corner Shop', owner_name: 'Ama', owner_email: 'a@example.com', commission_percent: '5', currency: 'usd', timezone: 'UTC' }
    for (const t of BUSINESS_TYPES) {
      const r = parseNewBusiness({ ...base, business_type: t })
      expect(typeof r === 'string' ? r : r.business_type).toBe(t)
    }
    expect(parseNewBusiness({ ...base, business_type: 'casino' })).toBe('Choose the kind of business.')
  })
})

describe('new starter flows', () => {
  for (const slug of ['appointment_request', 'prescription_photo']) {
    it(`${slug} links only to nodes it has and ends in a handoff`, () => {
      const t = getFlowTemplate(slug)!
      const keys = new Set(t.nodes.map((n) => n.node_key))
      expect(keys.has(t.entry_node_id)).toBe(true)
      for (const n of t.nodes) {
        const next = (n.config as { next_node_key?: string }).next_node_key
        if (next) expect(keys.has(next)).toBe(true)
      }
      expect(t.nodes.some((n) => n.node_type === 'handoff')).toBe(true)
      expect((t.trigger_config as { keywords: string[] }).keywords.length).toBeGreaterThan(0)
    })
  }
})
