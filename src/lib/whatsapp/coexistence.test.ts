import { describe, expect, it } from 'vitest'
import {
  describeContent,
  isCoexistenceField,
  parseContactSync,
  parseEchoes,
  parseHistory,
} from './coexistence'
import { parseEsMessage, parseFinishBody, randomPin } from './embedded-signup'

const meta = { display_phone_number: '15550001111', phone_number_id: '106540352242922' }

describe('coexistence fields', () => {
  it('recognises only the three coexistence fields', () => {
    expect(isCoexistenceField('smb_message_echoes')).toBe(true)
    expect(isCoexistenceField('history')).toBe(true)
    expect(isCoexistenceField('smb_app_state_sync')).toBe(true)
    expect(isCoexistenceField('messages')).toBe(false)
    expect(isCoexistenceField(undefined)).toBe(false)
  })

  it('describes text, media with captions, and drops edits and deletes', () => {
    expect(describeContent({ type: 'text', text: { body: 'Hi' } })).toBe('Hi')
    expect(describeContent({ type: 'image', image: { caption: 'menu' } })).toBe('[Photo] menu')
    expect(describeContent({ type: 'media_placeholder' })).toBe('[Media]')
    expect(describeContent({ type: 'revoke', revoke: {} })).toBeNull()
    expect(describeContent({ type: 'edit', edit: {} })).toBeNull()
    expect(describeContent({ type: 'something_new' })).toBeNull()
  })
})

describe('parseEchoes', () => {
  it('turns a phone-app message into an outbound message for the customer', () => {
    const out = parseEchoes({
      messaging_product: 'whatsapp',
      metadata: meta,
      contacts: [{ wa_id: '16505551234', user_id: 'US.13491208655302741918', profile: { username: 'ama' } }],
      message_echoes: [
        {
          from: '15550001111',
          to: '16505551234',
          to_user_id: 'US.13491208655302741918',
          id: 'wamid.echo1',
          timestamp: '1765000000',
          type: 'text',
          text: { body: 'Your order is on the way' },
        },
      ],
    })
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({
      id: 'wamid.echo1',
      inbound: false,
      text: 'Your order is on the way',
      status: 'sent',
      createdAt: new Date(1765000000 * 1000).toISOString(),
    })
    expect(out[0].identity.phone).toBe('16505551234')
    expect(out[0].identity.waUserId).toBe('US.13491208655302741918')
  })

  it('skips echoes with no id, no timestamp or nothing to show', () => {
    const out = parseEchoes({
      metadata: meta,
      message_echoes: [
        { to: '1', timestamp: '1765000000', type: 'text', text: { body: 'x' } },
        { to: '1', id: 'a', type: 'text', text: { body: 'x' } },
        { to: '1', id: 'b', timestamp: '1765000000', type: 'revoke', revoke: {} },
      ],
    })
    expect(out).toEqual([])
  })
})

describe('parseHistory', () => {
  it('splits customer and business messages and sorts them oldest first', () => {
    const batch = parseHistory({
      metadata: meta,
      history: [
        {
          metadata: { phase: 0, chunk_order: 1, progress: 40 },
          threads: [
            {
              id: '16505551234',
              context: { wa_id: '16505551234', user_id: 'US.9' },
              messages: [
                {
                  from: '15550001111',
                  id: 'wamid.b',
                  timestamp: '1765000200',
                  type: 'text',
                  text: { body: 'Thanks!' },
                  history_context: { status: 'READ' },
                },
                {
                  from: '16505551234',
                  from_user_id: 'US.9',
                  id: 'wamid.a',
                  timestamp: '1765000100',
                  type: 'media_placeholder',
                  history_context: { status: 'DELIVERED' },
                },
              ],
            },
          ],
        },
      ],
    })
    expect(batch.declined).toBe(false)
    expect(batch.done).toBe(false)
    expect(batch.messages.map((m) => [m.id, m.inbound, m.text, m.status])).toEqual([
      ['wamid.a', true, '[Media]', 'delivered'],
      ['wamid.b', false, 'Thanks!', 'read'],
    ])
    expect(batch.messages[0].identity.phone).toBe('16505551234')
  })

  it('reports the end of the import and a business that turned sharing off', () => {
    expect(parseHistory({ history: [{ metadata: { progress: 100 }, threads: [] }] }).done).toBe(true)
    const declined = parseHistory({
      history: [{ errors: [{ code: 2593109, title: 'History sync is turned off' }] }],
    })
    expect(declined.declined).toBe(true)
    expect(declined.messages).toEqual([])
  })
})

describe('parseContactSync', () => {
  it('reads added and removed phone-app contacts', () => {
    const out = parseContactSync({
      metadata: meta,
      state_sync: [
        {
          type: 'contact',
          action: 'add',
          contact: { full_name: 'Ama Mensah', phone_number: '+233 24 000 0000', user_id: 'GH.1' },
          metadata: { timestamp: '1765000000' },
        },
        { type: 'contact', action: 'remove', contact: { phone_number: '16505551234' } },
        { type: 'label', action: 'add', contact: {} },
      ],
    })
    expect(out).toHaveLength(2)
    expect(out[0].action).toBe('add')
    expect(out[0].identity.name).toBe('Ama Mensah')
    expect(out[0].identity.phone).toBe('233240000000')
    expect(out[1].action).toBe('remove')
  })
})

describe('embedded signup helpers', () => {
  it('reads a v5 finish message', () => {
    expect(
      parseEsMessage({
        type: 'WA_EMBEDDED_SIGNUP',
        event: 'FINISH',
        data: { phone_number_id: '111', messaging_account_ids: ['222'], business_id: '333' },
      }),
    ).toEqual({
      event: 'FINISH',
      phone_number_id: '111',
      waba_id: '222',
      business_id: '333',
      is_on_biz_app: false,
    })
  })

  it('marks a WhatsApp Business app onboarding as coexistence', () => {
    const info = parseEsMessage({
      type: 'WA_EMBEDDED_SIGNUP',
      event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
      data: { phone_number_id: '111', waba_id: '222' },
    })
    expect(info?.is_on_biz_app).toBe(true)
    expect(info?.business_id).toBeNull()
  })

  it('ignores cancels, other message types and non-numeric ids', () => {
    expect(parseEsMessage({ type: 'WA_EMBEDDED_SIGNUP', event: 'CANCEL', data: {} })).toBeNull()
    expect(parseEsMessage({ type: 'OTHER', event: 'FINISH', data: {} })).toBeNull()
    expect(
      parseEsMessage({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: { phone_number_id: '1;drop', waba_id: '2' } }),
    ).toBeNull()
  })

  it('validates the finish body', () => {
    expect(typeof parseFinishBody({ event: 'FINISH', phone_number_id: '1', waba_id: '2' })).toBe('string')
    expect(typeof parseFinishBody({ code: 'a b', event: 'FINISH', phone_number_id: '1', waba_id: '2' })).toBe('string')
    expect(typeof parseFinishBody({ code: 'abc', event: 'FINISH', phone_number_id: '1' })).toBe('string')
    expect(parseFinishBody({ code: 'abc', event: 'FINISH', phone_number_id: '1', waba_id: '2' })).toMatchObject({
      code: 'abc',
      phone_number_id: '1',
      waba_id: '2',
    })
  })

  it('makes a six digit PIN', () => {
    for (let i = 0; i < 50; i++) expect(randomPin()).toMatch(/^\d{6}$/)
  })
})
