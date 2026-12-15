import { afterEach, describe, expect, it } from 'vitest'
import { googleVerification, siteUrl } from './site'

const saved = { ...process.env }
afterEach(() => { process.env = { ...saved } })

describe('siteUrl', () => {
  it('uses NEXT_PUBLIC_SITE_URL without a trailing slash', () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://example.com/'
    expect(siteUrl()).toBe('https://example.com')
  })
  it('falls back to production when unset or not a URL', () => {
    delete process.env.NEXT_PUBLIC_SITE_URL
    expect(siteUrl()).toBe('https://crm.twstudioz.com')
    process.env.NEXT_PUBLIC_SITE_URL = 'crm.example.com'
    expect(siteUrl()).toBe('https://crm.twstudioz.com')
  })
})

describe('googleVerification', () => {
  it('returns a plausible token and rejects junk', () => {
    process.env.GOOGLE_SITE_VERIFICATION = 'abcDEF123_-xyzabcDEF123'
    expect(googleVerification()).toBe('abcDEF123_-xyzabcDEF123')
    process.env.GOOGLE_SITE_VERIFICATION = '<meta name="x">'
    expect(googleVerification()).toBeUndefined()
    delete process.env.GOOGLE_SITE_VERIFICATION
    expect(googleVerification()).toBeUndefined()
  })
})
