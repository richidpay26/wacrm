import { subscriptionPrice } from './subscription'
import { TRIAL_DAYS } from './subscription-status'

/** The monthly price as the public home page shows it, or null while billing is off. */
export function formatHomePrice(): { amount: string; trialDays: number } | null {
  const price = subscriptionPrice()
  if (!price) return null
  return { amount: formatMonthlyAmount(price.amount_minor, price.currency), trialDays: TRIAL_DAYS }
}

export function formatMonthlyAmount(amountMinor: number, currency: string): string {
  const whole = amountMinor % 100 === 0
  const locale = currency === 'GHS' ? 'en-GH' : 'en-US'
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amountMinor / 100)
}
