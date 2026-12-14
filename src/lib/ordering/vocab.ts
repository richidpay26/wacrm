/**
 * The words the WhatsApp ordering bot uses, per kind of business. A
 * restaurant talks about its menu and kitchen; a shop or pharmacy about
 * products and its team. Picked from the account's preset
 * (account_plans.business_type, see src/lib/platform/presets.ts).
 *
 * Customer-facing and English, like the rest of the bot's replies.
 * Button titles stay within WhatsApp's 20-character limit.
 */
import { presetFor, type OrderingVocabKey } from '@/lib/platform/presets'

export interface OrderingVocab {
  key: OrderingVocabKey
  /** Emoji on the welcome line and the view button. */
  emoji: string
  /** Button: open the catalogue. */
  viewButton: string
  /** List header and the button that opens it. */
  catalogIntro: string
  catalogButton: string
  catalogNotReady: string
  /** Row that goes back to all categories. */
  backRow: string
  /** Who handles the order: "the kitchen" / "our team". */
  team: string
  /** Hint after the add-on offer. */
  requestHint: string
  /** "Note for the kitchen" / "Note for our team". */
  noteLabel: string
  /** Status: order accepted, ready in N minutes. */
  accepted: (ref: string, minutes: number) => string
  /** Track: being prepared, N minutes left (or almost ready when null). */
  preparing: (ref: string, minutesLeft: number | null) => string
  readyEmoji: string
  /** Appended to the thank-you once an order is completed. */
  enjoy: string
  reviewAsk: string
  /** Word customers send to start again, when it is a trigger word. */
  restartWord: string
  /** Describes the add-on offer to the AI that reads the reply. */
  aiContext: string
}

const RESTAURANT: OrderingVocab = {
  key: 'restaurant',
  emoji: '🍔',
  viewButton: '🍔 View menu',
  catalogIntro: 'Our menu. Choose a category.',
  catalogButton: 'Open menu',
  catalogNotReady: "Our menu isn't ready yet. Someone from our team will help you here shortly.",
  backRow: '⬅ Back to menu',
  team: 'the kitchen',
  requestHint: 'You can also type a request for the kitchen, like "no onions".',
  noteLabel: 'Note for the kitchen',
  accepted: (ref, m) => `👨‍🍳 The kitchen has your order ${ref}! It will be ready in about ${m} min.`,
  preparing: (ref, left) =>
    left === null ? `👨‍🍳 Order ${ref} is cooking and almost ready.` : `👨‍🍳 Order ${ref} is cooking. Ready in about ${left} min.`,
  readyEmoji: '🍔',
  enjoy: ' Enjoy your meal 😋',
  reviewAsk: 'How was your food?',
  restartWord: 'menu',
  aiContext: 'A restaurant customer was offered an add-on to their order and replied.',
}

const RETAIL: OrderingVocab = {
  key: 'retail',
  emoji: '🛍️',
  viewButton: '🛍️ View products',
  catalogIntro: 'Our products. Choose a category.',
  catalogButton: 'Open products',
  catalogNotReady: "Our product list isn't ready yet. Someone from our team will help you here shortly.",
  backRow: '⬅ All categories',
  team: 'our team',
  requestHint: 'You can also type a note for our team, like "gift wrap please".',
  noteLabel: 'Note for our team',
  accepted: (ref, m) => `📦 We're preparing your order ${ref}! It will be ready in about ${m} min.`,
  preparing: (ref, left) =>
    left === null ? `📦 Order ${ref} is being prepared and is almost ready.` : `📦 Order ${ref} is being prepared. Ready in about ${left} min.`,
  readyEmoji: '📦',
  enjoy: ' We hope you love it!',
  reviewAsk: 'How was your order?',
  restartWord: 'shop',
  aiContext: 'A shop customer was offered an add-on to their order and replied.',
}

const VOCABS: Record<OrderingVocabKey, OrderingVocab> = { restaurant: RESTAURANT, retail: RETAIL }

export function orderingVocab(key: OrderingVocabKey = 'restaurant'): OrderingVocab {
  return VOCABS[key] ?? RESTAURANT
}

/** The vocabulary for a stored business type (unknown or missing: restaurant). */
export function vocabForBusinessType(businessType: unknown): OrderingVocab {
  // Accounts without a plan predate presets and only ran restaurants.
  if (businessType === null || businessType === undefined) return RESTAURANT
  return orderingVocab(presetFor(businessType).vocab)
}

type Db = { from: (t: string) => any } // eslint-disable-line @typescript-eslint/no-explicit-any

export async function loadOrderingVocab(db: Db, accountId: string): Promise<OrderingVocab> {
  try {
    const { data } = await db.from('account_plans').select('business_type').eq('account_id', accountId).maybeSingle()
    return vocabForBusinessType((data as { business_type?: string } | null)?.business_type)
  } catch {
    return RESTAURANT
  }
}

/** The word to tell customers to send to start again: one of their trigger words. */
export function restartWord(vocab: OrderingVocab, triggerKeywords: string[]): string {
  const words = triggerKeywords.map((k) => k.trim()).filter(Boolean)
  return words.find((w) => w.toLowerCase() === vocab.restartWord) ?? words.find((w) => !['hi', 'hello', 'hey'].includes(w.toLowerCase())) ?? words[0] ?? vocab.restartWord
}
