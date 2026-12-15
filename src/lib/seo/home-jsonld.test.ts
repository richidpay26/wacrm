import { describe, expect, it } from 'vitest'
import { homeJsonLd } from './home-jsonld'

describe('homeJsonLd', () => {
  it('adds an offer only when a price is set', () => {
    const withPrice = JSON.parse(homeJsonLd('https://x.test', { amount_minor: 29000, currency: 'GHS' }, 'd'))
    const app = withPrice['@graph'].find((n: { '@type': string }) => n['@type'] === 'SoftwareApplication')
    expect(app.offers).toMatchObject({ price: '290.00', priceCurrency: 'GHS', url: 'https://x.test/signup' })
    const none = JSON.parse(homeJsonLd('https://x.test', null, 'd'))
    expect(none['@graph'][2].offers).toBeUndefined()
  })
  it('cannot break out of the script tag', () => {
    expect(homeJsonLd('https://x.test', null, '</script><b>')).not.toContain('<')
  })
})
