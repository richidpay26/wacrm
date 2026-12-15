// Public site address for canonical links, the sitemap, robots.txt and
// social previews. NEXT_PUBLIC_SITE_URL is inlined at build time; the
// fallback is the production address so a build without it still points
// search engines at the live site rather than localhost.

export const SITE_NAME = 'True West CRM'
const FALLBACK_URL = 'https://crm.twstudioz.com'

export function siteUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_SITE_URL ?? '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\//.test(raw)) return FALLBACK_URL
  return raw
}

/** Pages search engines may index. Everything else stays noindex. */
export const PUBLIC_PAGES = ['/', '/privacy', '/terms', '/refunds', '/data-deletion', '/contact'] as const

/** Google Search Console HTML-tag token, if the operator set one. */
export function googleVerification(): string | undefined {
  const v = (process.env.GOOGLE_SITE_VERIFICATION ?? '').trim()
  return /^[A-Za-z0-9_-]{10,100}$/.test(v) ? v : undefined
}
