/**
 * WhatsApp coexistence: a number that stays live in the WhatsApp
 * Business app while the CRM also runs it on Cloud API. Meta sends
 * three extra webhook fields for these numbers:
 *
 *   smb_message_echoes   messages the business sent from the phone app
 *   history              one-time import of up to 180 days of chats
 *   smb_app_state_sync   the phone app's contacts (one-time, then changes)
 *
 * Pure parsing only; the webhook route stores the results. Customers
 * may show only a business-scoped user id (BSUID) and no phone number,
 * so every result carries a WaIdentity built the same way as inbound
 * messages.
 */
import {
  resolveInboundIdentity,
  type WaContactPayload,
  type WaIdentity,
} from './wa-identity'

export const COEXISTENCE_FIELDS = ['smb_message_echoes', 'history', 'smb_app_state_sync'] as const
export type CoexistenceField = (typeof COEXISTENCE_FIELDS)[number]

export function isCoexistenceField(field: unknown): field is CoexistenceField {
  return COEXISTENCE_FIELDS.includes(field as CoexistenceField)
}

export type CoexStatus = 'sent' | 'delivered' | 'read' | 'failed'

export interface CoexMessage {
  identity: WaIdentity
  /** Meta message id (wamid). */
  id: string
  createdAt: string
  /** True when the customer sent it, false when the business did. */
  inbound: boolean
  text: string
  status: CoexStatus
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined)

function unixToIso(ts: unknown): string | null {
  const n = Number(ts)
  if (!Number.isFinite(n) || n <= 0) return null
  return new Date(n * 1000).toISOString()
}

const MEDIA_LABEL: Record<string, string> = {
  image: 'Photo',
  video: 'Video',
  audio: 'Voice message',
  document: 'Document',
  sticker: 'Sticker',
  location: 'Location',
  contacts: 'Contact card',
  media_placeholder: 'Media',
}

/**
 * A readable line for a message, or null when it should not become a
 * chat bubble (deletions, edits, reactions, system notices).
 */
export function describeContent(m: Obj): string | null {
  const type = str(m.type) ?? ''
  if (type === 'text') return str(obj(m.text).body) ?? null
  if (type === 'revoke' || type === 'edit' || type === 'reaction' || type === 'system' || type === 'unsupported') return null
  const label = MEDIA_LABEL[type]
  if (!label) return null
  const caption = str(obj(m[type]).caption)
  if (type === 'location') {
    const loc = obj(m.location)
    const where = str(loc.name) ?? str(loc.address)
    return where ? `[${label}] ${where}` : `[${label}]`
  }
  return caption ? `[${label}] ${caption}` : `[${label}]`
}

function historyStatus(v: unknown): CoexStatus {
  switch (String(v ?? '').toUpperCase()) {
    case 'DELIVERED':
      return 'delivered'
    case 'READ':
    case 'PLAYED':
      return 'read'
    case 'ERROR':
      return 'failed'
    default:
      return 'sent'
  }
}

/** smb_message_echoes: the business's own messages, sent from the phone app. */
export function parseEchoes(value: unknown): CoexMessage[] {
  const v = obj(value)
  const contacts = arr(v.contacts).map(obj)
  const out: CoexMessage[] = []
  arr(v.message_echoes).forEach((raw, i) => {
    const m = obj(raw)
    const id = str(m.id)
    const createdAt = unixToIso(m.timestamp)
    const text = describeContent(m)
    if (!id || !createdAt || text === null) return
    const contact = contacts.find((c) => c.user_id && c.user_id === m.to_user_id) ?? contacts[i] ?? contacts[0]
    const identity = resolveInboundIdentity(
      { from: str(m.to), from_user_id: str(m.to_user_id), from_parent_user_id: str(m.to_parent_user_id) },
      contact as WaContactPayload | undefined,
    )
    out.push({ identity, id, createdAt, inbound: false, text, status: 'sent' })
  })
  return out
}

export interface HistoryBatch {
  /** The business turned history sharing off in the app (error 2593109). */
  declined: boolean
  /** progress reached 100: the whole import is finished. */
  done: boolean
  messages: CoexMessage[]
}

/** history: one chunk of the one-time chat import. */
export function parseHistory(value: unknown): HistoryBatch {
  const v = obj(value)
  const batch: HistoryBatch = { declined: false, done: false, messages: [] }
  for (const rawChunk of arr(v.history)) {
    const chunk = obj(rawChunk)
    if (arr(chunk.errors).some((e) => Number(obj(e).code) === 2593109)) {
      batch.declined = true
      continue
    }
    if (Number(obj(chunk.metadata).progress) >= 100) batch.done = true
    for (const rawThread of arr(chunk.threads)) {
      const thread = obj(rawThread)
      const ctx = obj(thread.context)
      const identity = resolveInboundIdentity(
        {
          from: str(thread.id) ?? str(ctx.wa_id),
          from_user_id: str(ctx.user_id),
          from_parent_user_id: str(ctx.parent_user_id),
        },
        { profile: { username: str(ctx.username) } },
      )
      for (const rawMsg of arr(thread.messages)) {
        const m = obj(rawMsg)
        const id = str(m.id)
        const createdAt = unixToIso(m.timestamp)
        const text = describeContent(m)
        if (!id || !createdAt || text === null) continue
        batch.messages.push({
          identity,
          id,
          createdAt,
          // Only messages from the customer carry from_user_id.
          inbound: !!str(m.from_user_id),
          text,
          status: historyStatus(obj(m.history_context).status),
        })
      }
    }
  }
  batch.messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  return batch
}

export interface ContactSync {
  identity: WaIdentity
  action: 'add' | 'remove'
}

/** smb_app_state_sync: contacts from the phone app ("add" also means edited). */
export function parseContactSync(value: unknown): ContactSync[] {
  const out: ContactSync[] = []
  for (const raw of arr(obj(value).state_sync)) {
    const s = obj(raw)
    if (s.type !== 'contact') continue
    const c = obj(s.contact)
    const action = s.action === 'remove' ? 'remove' : s.action === 'add' ? 'add' : null
    if (!action) continue
    const identity = resolveInboundIdentity(
      { from: str(c.phone_number), from_user_id: str(c.user_id), from_parent_user_id: str(c.parent_user_id) },
      { profile: { name: str(c.full_name) ?? str(c.first_name), username: str(c.username) } },
    )
    out.push({ identity, action })
  }
  return out
}
