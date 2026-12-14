import { describe, expect, it } from 'vitest'
import { reminderTemplate } from './reminder-template'
import { validateTemplatePayload, extractVariableIndices } from '@/lib/whatsapp/template-validators'

describe('reminderTemplate', () => {
  it.each(['en', 'es', 'pt', 'ko', 'fr'])('builds a valid three-variable template for %s', (locale) => {
    const p = reminderTemplate(locale)
    expect(() => validateTemplatePayload(p)).not.toThrow()
    expect(extractVariableIndices(p.body_text)).toEqual([1, 2, 3])
    expect(p.sample_values?.body).toHaveLength(3)
    expect(p.body_text.trim()).not.toMatch(/^\{\{|\}\}$/)
    expect(p.category).toBe('Utility')
  })

  it('falls back to English and maps Portuguese to pt_BR', () => {
    expect(reminderTemplate('fr').language).toBe('en')
    expect(reminderTemplate('pt').language).toBe('pt_BR')
  })
})
