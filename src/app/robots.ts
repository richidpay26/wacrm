import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/seo/site'

// The app behind sign-in has nothing for a searcher. Pages there also send
// noindex, so this only saves crawl budget.
export default function robots(): MetadataRoute.Robots {
  const base = siteUrl()
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/api/', '/auth/', '/pay/', '/join/',
        '/dashboard', '/inbox', '/contacts', '/orders', '/bookings', '/pipelines',
        '/broadcasts', '/automations', '/flows', '/agents', '/notifications',
        '/settings', '/platform', '/billing', '/welcome',
      ],
    },
    sitemap: `${base}/sitemap.xml`,
  }
}
