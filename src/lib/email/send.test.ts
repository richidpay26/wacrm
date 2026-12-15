import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendEmail } from './send'

const msg = { to: 'a@example.com', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' }

describe('sendEmail', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('skips when Resend is not configured', async () => {
    vi.stubEnv('RESEND_API_KEY', '')
    expect(await sendEmail(msg, vi.fn())).toEqual({ sent: false, reason: 'email not configured' })
  })
  it('posts to Resend and returns the id', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test')
    vi.stubEnv('EMAIL_FROM', 'CRM <hi@example.com>')
    const f = vi.fn(async () => new Response(JSON.stringify({ id: 'e1' }), { status: 200 }))
    expect(await sendEmail(msg, f as unknown as typeof fetch)).toEqual({ sent: true, id: 'e1' })
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect(JSON.parse(init.body as string)).toMatchObject({ from: 'CRM <hi@example.com>', to: ['a@example.com'] })
  })
  it('reports a Resend error', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test')
    vi.stubEnv('EMAIL_FROM', 'CRM <hi@example.com>')
    const f = vi.fn(async () => new Response(JSON.stringify({ message: 'domain not verified' }), { status: 403 }))
    const r = await sendEmail(msg, f as unknown as typeof fetch)
    expect(r.sent).toBe(false)
  })
})
