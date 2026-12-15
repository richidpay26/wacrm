import type { MetadataRoute } from 'next'
import { PUBLIC_PAGES, siteUrl } from '@/lib/seo/site'

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl()
  return PUBLIC_PAGES.map((path) => ({
    url: path === '/' ? `${base}/` : `${base}${path}`,
    changeFrequency: path === '/' ? 'weekly' : 'yearly',
    priority: path === '/' ? 1 : 0.3,
  }))
}
