/**
 * Business presets. One list decides, per kind of business, which
 * engine leads (ordering or the general CRM), the words the WhatsApp
 * ordering bot uses, its trigger words, and which starter flows a new
 * business gets as drafts. Adding a kind of business is adding an entry
 * here (plus its strings), not new code paths.
 *
 * Stored as account_plans.business_type (migration 078 widens the check).
 */

export const BUSINESS_TYPES = ['crm', 'restaurant', 'shop', 'pharmacy', 'appointments'] as const
export type BusinessType = (typeof BUSINESS_TYPES)[number]

/** Which set of words the ordering bot and order screens use. */
export type OrderingVocabKey = 'restaurant' | 'retail'

export interface BusinessPreset {
  type: BusinessType
  /** Platform console label (English only, like the rest of the console). */
  label: string
  description: string
  /** Ordering module on, ordering-first sidebar, home is the orders overview. */
  ordering: boolean
  vocab: OrderingVocabKey
  /** Default words that open the ordering bot. */
  triggerKeywords: string[]
  /** Starter flow slugs (src/lib/flows/templates.ts) created as drafts. */
  starterFlows: string[]
  /** WhatsApp forbids selling medicines; the menu editor says so. */
  noMedicines?: boolean
  /** Appointment booking in WhatsApp (src/lib/bookings), with its own menu item. */
  bookings?: boolean
}

export const PRESETS: Record<BusinessType, BusinessPreset> = {
  crm: {
    type: 'crm',
    label: 'General business',
    description: 'Shared inbox, contacts, pipelines, broadcasts and automations.',
    ordering: false,
    vocab: 'retail',
    triggerKeywords: ['hi', 'hello', 'order'],
    starterFlows: [],
  },
  restaurant: {
    type: 'restaurant',
    label: 'Restaurant',
    description: 'Food ordering in WhatsApp with a menu, kitchen board, riders and delivery.',
    ordering: true,
    vocab: 'restaurant',
    triggerKeywords: ['hi', 'hello', 'menu', 'order'],
    starterFlows: [],
  },
  shop: {
    type: 'shop',
    label: 'Shop or store',
    description: 'Product ordering in WhatsApp with a catalogue, order board and delivery or pickup.',
    ordering: true,
    vocab: 'retail',
    triggerKeywords: ['hi', 'hello', 'shop', 'order'],
    starterFlows: [],
  },
  pharmacy: {
    type: 'pharmacy',
    label: 'Pharmacy',
    description: 'Orders for non-medicine products, plus prescription photos handled by your team. No medicines are sold in chat.',
    ordering: true,
    vocab: 'retail',
    triggerKeywords: ['hi', 'hello', 'shop', 'order'],
    starterFlows: ['prescription_photo'],
    noMedicines: true,
  },
  appointments: {
    type: 'appointments',
    label: 'Appointments',
    description: 'For clinics, dentists, salons and other bookings: customers pick a service and a free time in WhatsApp, with reminders.',
    ordering: false,
    vocab: 'retail',
    triggerKeywords: ['hi', 'hello', 'book'],
    starterFlows: [],
    bookings: true,
  },
}

export function isBusinessType(value: unknown): value is BusinessType {
  return typeof value === 'string' && (BUSINESS_TYPES as readonly string[]).includes(value)
}

/** The preset for a stored value; anything unknown is a general business. */
export function presetFor(value: unknown): BusinessPreset {
  return PRESETS[isBusinessType(value) ? value : 'crm']
}

/** Presets in the order the console lists them. */
export const PRESETS_LIST: BusinessPreset[] = BUSINESS_TYPES.map((t) => PRESETS[t])
