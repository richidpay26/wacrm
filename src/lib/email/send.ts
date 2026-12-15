/**
 * App email through Resend (https://resend.com). Off until RESEND_API_KEY
 * and EMAIL_FROM are set: callers get { sent: false } and carry on.
 * EMAIL_FROM must be on a domain verified in Resend, for example
 * "True West CRM <hello@twstudioz.com>".
 */
export interface EmailMessage {
  to: string
  subject: string
  html: string
  text: string
  replyTo?: string
}

export type SendResult = { sent: true; id: string } | { sent: false; reason: string }

export function emailConfigured(): boolean {
  return !!(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim())
}

export async function sendEmail(msg: EmailMessage, fetchImpl: typeof fetch = fetch): Promise<SendResult> {
  const key = process.env.RESEND_API_KEY?.trim()
  const from = process.env.EMAIL_FROM?.trim()
  if (!key || !from) return { sent: false, reason: 'email not configured' }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(msg.to)) return { sent: false, reason: 'bad address' }
  const replyTo = msg.replyTo ?? process.env.EMAIL_REPLY_TO?.trim()
  try {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [msg.to],
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    })
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string }
    if (!res.ok || !body.id) return { sent: false, reason: `resend ${res.status}: ${body.message ?? 'error'}`.slice(0, 200) }
    return { sent: true, id: body.id }
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message.slice(0, 200) : 'network error' }
  }
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A plain branded email: heading, paragraphs, one button. Every value is escaped. */
export function simpleEmail(opts: { heading: string; paragraphs: string[]; button?: { label: string; url: string } }): { html: string; text: string } {
  const paras = opts.paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#0f2328">${esc(p)}</p>`)
    .join('')
  const button = opts.button
    ? `<p style="margin:24px 0 8px"><a href="${esc(opts.button.url)}" style="display:inline-block;background:#0b5361;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 22px;border-radius:999px">${esc(opts.button.label)}</a></p>`
    : ''
  const html = `<!doctype html><html><body style="margin:0;background:#f4f6f5;font-family:'Hanken Grotesk',Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;border:1px solid #dbe3e1">
<tr><td style="padding:28px 28px 8px;font-weight:700;font-size:15px;color:#0b5361">True West CRM</td></tr>
<tr><td style="padding:8px 28px 28px">
<h1 style="margin:0 0 16px;font-size:24px;line-height:1.2;color:#0f2328">${esc(opts.heading)}</h1>
${paras}${button}
</td></tr></table>
<p style="margin:16px 0 0;font-size:12px;color:#556a6e">Developed by <a href="https://twstudioz.com" style="color:#556a6e">True West Studioz</a></p>
</td></tr></table></body></html>`
  const text = [opts.heading, '', ...opts.paragraphs.flatMap((p) => [p, '']), ...(opts.button ? [`${opts.button.label}: ${opts.button.url}`] : [])].join('\n')
  return { html, text }
}
