import { SITE_NAME } from './site'

type Price = { amount_minor: number; currency: string } | null

// Structured data for the public home page. Only facts the page itself
// states: what the product is, who makes it, and the price when billing
// is on. No ratings or review counts.
export function homeJsonLd(base: string, price: Price, description: string): string {
  const app: Record<string, unknown> = {
    '@type': 'SoftwareApplication',
    name: SITE_NAME,
    url: `${base}/`,
    description,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    publisher: { '@id': 'https://twstudioz.com/#org' },
  }
  if (price) {
    app.offers = {
      '@type': 'Offer',
      price: (price.amount_minor / 100).toFixed(2),
      priceCurrency: price.currency,
      url: `${base}/signup`,
    }
  }
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': 'https://twstudioz.com/#org', name: 'True West Studioz', url: 'https://twstudioz.com' },
      { '@type': 'WebSite', name: SITE_NAME, url: `${base}/` },
      app,
    ],
  }
  // Escape "<" so the JSON can never close the <script> it sits in.
  return JSON.stringify(graph).replace(/</g, '\\u003c')
}
