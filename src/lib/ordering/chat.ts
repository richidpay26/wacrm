/**
 * WhatsApp ordering conversation.
 *
 * Runs before Flows in the webhook. When the account has ordering
 * switched on it owns:
 *   - every interactive tap whose reply id starts with "ord:"
 *   - a typed answer to the question the basket is waiting on
 *     (quantity, the add-on offer, the delivery address, and typed
 *     "delivery" / "pickup" / "cash" at those steps)
 *   - a location pin dropped while we are asking for the address
 *   - a message that is exactly one of the opening words ("hi", "menu")
 *   - from a rider: "start" / "stop" and the Delivered / Problem taps
 * Anything else is left for Flows, automations, the AI agent and the team.
 *
 * Everything the customer sees is built from the account's menu; prices
 * and totals are always recomputed from the database, never taken from
 * the message.
 */
import { loadOrderingVocab, restartWord, type OrderingVocab } from './vocab'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import {
  engineSendInteractiveButtons,
  engineSendInteractiveList,
  engineSendLocationRequest,
  engineSendMedia,
  engineSendText,
} from '@/lib/flows/meta-send'
import type { ParsedInbound } from '@/lib/flows/types'
import { INTERACTIVE_LIMITS } from '@/lib/whatsapp/meta-api'
import { formatMinor } from '@/lib/payments/format'
import { loadAiConfig } from '@/lib/ai/config'
import { generateReply } from '@/lib/ai/generate'
import { logAiUsage } from '@/lib/ai/usage'
import {
  cartSummaryText,
  choiceTitle,
  clip,
  computeTotals,
  displayPhone,
  itemCount,
  lineName,
  matchChoice,
  matchesKeyword,
  normalizeWords,
  orderRef,
  parseContactPhone,
  parseQuantity,
  parseRiderCommand,
  parseYesNo,
  pinLabel,
  readOptions,
  REPLY_PREFIX,
  trackingText,
  type ChatStep,
  type Fulfilment,
  type ItemChoice,
  type ItemOptions,
  type OrderLine,
  type OrderStatus,
  type PaymentMethod,
} from './logic'
import { createOrderPaymentLink, onlinePaymentAvailable } from './payment'
import { loadPaymentOptions, transferAvailable, transferText, type PaymentOptions } from '@/lib/payments/options'
import { applyKitchenAction, KitchenError } from './kitchen'
import { closedText, isOpenAt, isValidTimeZone, readOpeningHours } from './hours'

type Db = ReturnType<typeof supabaseAdmin>

const CART_TTL_MS = 24 * 3600_000

export interface OrderingSettings {
  account_id: string
  is_enabled: boolean
  business_name: string
  welcome_text: string
  trigger_keywords: string[]
  currency: string
  delivery_enabled: boolean
  pickup_enabled: boolean
  delivery_fee_minor: number
  cash_enabled: boolean
  online_enabled: boolean
  upsell_item_id: string | null
  upsell_text: string
  review_url: string
  default_ready_minutes: number
  timezone?: string
  opening_hours?: unknown
  closed_message?: string
}

interface MenuItemRow {
  id: string
  category_id: string
  name: string
  description: string
  price_minor: number
  image_url: string | null
  is_active: boolean
  options: ItemOptions | null
  /** null = stock not tracked. */
  stock_qty: number | null
}

/** "Only 3 left" for low stock; nothing when stock isn't tracked or is plentiful. */
export function stockNote(stock: number | null | undefined): string {
  return typeof stock === 'number' && stock > 0 && stock <= 5 ? `Only ${stock} left` : ''
}

export interface OrderRow {
  id: string
  account_id: string
  order_number: number | null
  contact_id: string
  conversation_id: string | null
  status: OrderStatus
  chat_step: ChatStep
  chat_item_id: string | null
  chat_option: string | null
  upsell_offered: boolean
  fulfilment: Fulfilment | null
  address: string | null
  location_lat: number | null
  location_lng: number | null
  contact_phone: string | null
  payment_method: PaymentMethod | null
  payment_status: 'unpaid' | 'paid'
  payment_request_id: string | null
  note: string | null
  currency: string
  subtotal_minor: number
  delivery_fee_minor: number
  total_minor: number
  ready_minutes: number | null
  accepted_at: string | null
  updated_at?: string
}

interface LineRow extends OrderLine {
  id: string
  menu_item_id: string | null
  option_name: string | null
}

export interface OrderingDispatchInput {
  accountId: string
  /** Sender-of-record for bot messages (the WhatsApp config owner). */
  userId: string
  contactId: string
  conversationId: string
  message: ParsedInbound
  /** Set when the customer shared a location (WhatsApp map pin). */
  location?: SharedLocation | null
}

export interface SharedLocation {
  latitude: number
  longitude: number
  name?: string | null
  address?: string | null
}

interface Ctx {
  db: Db
  settings: OrderingSettings
  /** The preset's words: menu and kitchen, or products and our team. */
  vocab: OrderingVocab
  accountId: string
  userId: string
  contactId: string
  conversationId: string
}

const CART_COLUMNS =
  'id, account_id, order_number, contact_id, conversation_id, status, chat_step, chat_item_id, chat_option, upsell_offered, fulfilment, address, location_lat, location_lng, contact_phone, payment_method, payment_status, payment_request_id, note, currency, subtotal_minor, delivery_fee_minor, total_minor, ready_minutes, accepted_at, updated_at'

export async function loadOrderingSettings(db: Db, accountId: string): Promise<OrderingSettings | null> {
  const { data } = await db.from('ordering_settings').select('*').eq('account_id', accountId).maybeSingle()
  return (data as OrderingSettings | null) ?? null
}

/** Never throws: a failure here must not stop the rest of the webhook. */
export async function dispatchInboundToOrdering(input: OrderingDispatchInput): Promise<{ consumed: boolean }> {
  try {
    const db = supabaseAdmin()
    const settings = await loadOrderingSettings(db, input.accountId)
    if (!settings?.is_enabled) return { consumed: false }
    const vocab = await loadOrderingVocab(db, input.accountId)
    const ctx: Ctx = { db, settings, vocab, ...input }

    if (input.location) {
      const loc = input.location
      let consumed = false
      await guarded(ctx, async () => {
        const cart = await findCart(ctx)
        if (cart && closedNow(ctx) && ['address', 'address_detail'].includes(cart.chat_step)) {
          await sendClosed(ctx)
          consumed = true
          return
        }
        consumed = await handleLocation(ctx, loc)
      })
      return { consumed }
    }

    if (input.message.kind === 'interactive_reply') {
      const id = input.message.reply_id
      if (!id.startsWith(REPLY_PREFIX)) return { consumed: false }
      const tap = id.slice(REPLY_PREFIX.length)
      const action = tap.split(':')[0]
      // Closed: tracking, the team and riders still work; ordering waits.
      if (closedNow(ctx) && !['track', 'team', 'rd'].includes(action)) {
        await guarded(ctx, () => sendClosed(ctx))
        return { consumed: true }
      }
      await guarded(ctx, () => handleTap(ctx, tap))
      return { consumed: true }
    }

    const text = input.message.text
    let consumed = false
    await guarded(ctx, async () => {
      consumed = await handleText(ctx, text)
    })
    return { consumed }
  } catch (err) {
    console.error('[ordering] dispatch failed:', err)
    return { consumed: false }
  }
}

/**
 * A step that fails half way (a send WhatsApp refuses, a database error)
 * must not leave the customer waiting in silence: tell them and bring in
 * the team, who see the chat in the inbox.
 */
async function guarded(ctx: Ctx, run: () => Promise<unknown>): Promise<void> {
  try {
    await run()
  } catch (err) {
    console.error('[ordering] step failed:', err)
    try {
      await say(ctx, "Sorry, something went wrong with your order. Someone from our team will help you here shortly.")
      await markHandoff(ctx)
    } catch (sendErr) {
      console.error('[ordering] could not tell the customer:', sendErr)
    }
  }
}

// ------------------------------------------------------------------
// Inbound routing
// ------------------------------------------------------------------

async function handleTap(ctx: Ctx, id: string): Promise<void> {
  const [action, arg] = splitOnce(id, ':')
  switch (action) {
    case 'menu':
    case 'more':
      return sendCategories(ctx)
    case 'track':
      return sendTracking(ctx)
    case 'team':
      return handOffToTeam(ctx)
    case 'cat':
      return sendCategoryItems(ctx, arg)
    case 'item':
      return sendItem(ctx, arg)
    case 'opt': {
      const cart = await findCart(ctx)
      if (!cart?.chat_item_id) return sendCategories(ctx)
      return chooseOption(ctx, cart, Number(arg))
    }
    case 'qty': {
      const cart = await findCart(ctx)
      const n = parseQuantity(arg)
      if (!cart?.chat_item_id || !n) return sendCategories(ctx)
      return addToCart(ctx, cart, cart.chat_item_id, n, cart.chat_option)
    }
    case 'checkout': {
      const cart = await findCart(ctx)
      return cart ? advanceCheckout(ctx, cart) : sendEmptyCart(ctx)
    }
    case 'clear':
      return clearCart(ctx)
    case 'up':
      return answerUpsell(ctx, arg === 'yes', '')
    case 'ful':
      return chooseFulfilment(ctx, arg === 'delivery' ? 'delivery' : 'pickup')
    case 'addr': {
      const cart = await findCart(ctx)
      if (!cart) return sendEmptyCart(ctx)
      const last = await lastDelivery(ctx)
      if (!last) return askAddress(ctx, cart)
      const patch = {
        address: last.address,
        location_lat: last.location_lat,
        location_lng: last.location_lng,
        chat_step: 'browsing' as const,
      }
      await updateCart(ctx, cart.id, patch)
      return advanceCheckout(ctx, { ...cart, ...patch })
    }
    case 'adet': {
      // "No more details" after a pin: the pin is the address.
      const cart = await findCart(ctx)
      if (!cart) return sendEmptyCart(ctx)
      await updateCart(ctx, cart.id, { chat_step: 'browsing' })
      return advanceCheckout(ctx, { ...cart, chat_step: 'browsing' })
    }
    case 'phone': {
      const cart = await findCart(ctx)
      if (!cart) return sendEmptyCart(ctx)
      if (arg === 'other') {
        await updateCart(ctx, cart.id, { chat_step: 'phone' })
        return say(ctx, 'Type the number the rider should call, with the country code if it is not a local number.')
      }
      const phone = await suggestedPhone(ctx)
      if (!phone) return askPhone(ctx, cart)
      await updateCart(ctx, cart.id, { contact_phone: phone, chat_step: 'browsing' })
      return advanceCheckout(ctx, { ...cart, contact_phone: phone, chat_step: 'browsing' })
    }
    case 'rd':
      return handleRiderTap(ctx, arg)
    case 'pay':
      return choosePayment(ctx, arg === 'online' ? 'online' : arg === 'transfer' ? 'transfer' : 'cash')
    default:
      return sendWelcome(ctx)
  }
}

async function handleText(ctx: Ctx, text: string): Promise<boolean> {
  const trimmed = text.trim()
  if (!trimmed) return false

  const riderCommand = parseRiderCommand(trimmed)
  if (riderCommand) {
    const rider = await findRider(ctx)
    if (rider) {
      await setRiderDuty(ctx, rider, riderCommand === 'start')
      return true
    }
  }

  const cart = await findCart(ctx)
  const words = normalizeWords(trimmed)

  if (closedNow(ctx)) {
    if (words === 'track' || words === 'track my order' || words === 'my order') {
      await sendTracking(ctx)
      return true
    }
    const midOrder = !!cart && !['browsing', 'done'].includes(cart.chat_step)
    if (midOrder || matchesKeyword(trimmed, ctx.settings.trigger_keywords)) {
      await sendClosed(ctx)
      return true
    }
    return false
  }

  if (cart) {
    switch (cart.chat_step) {
      case 'option': {
        if (!cart.chat_item_id) break
        const item = await loadItem(ctx, cart.chat_item_id)
        if (!item?.options) break
        const i = matchChoice(trimmed, item.options.choices)
        if (i !== null) {
          await chooseOption(ctx, cart, i, item)
          return true
        }
        if (!matchesKeyword(trimmed, ctx.settings.trigger_keywords)) {
          await say(ctx, `Please pick one: ${item.options.choices.map((c) => c.name).join(', ')}.`)
          await askOption(ctx, item)
          return true
        }
        break
      }
      case 'quantity': {
        const n = parseQuantity(trimmed)
        if (n && cart.chat_item_id) {
          await addToCart(ctx, cart, cart.chat_item_id, n, cart.chat_option)
          return true
        }
        break
      }
      case 'upsell': {
        const read = await readUpsellAnswer(ctx, trimmed)
        if (read.answer !== null) {
          await answerUpsell(ctx, read.answer, read.note)
          return true
        }
        if (read.note) {
          // Not a yes or no, but a kitchen request ("no onions"): keep it and ask again.
          await updateCart(ctx, cart.id, { note: appendNote(cart.note, read.note) })
          await say(ctx, `Noted: "${read.note}".`)
          await offerUpsell(ctx, { ...cart, note: appendNote(cart.note, read.note) })
          return true
        }
        break
      }
      case 'fulfilment':
        if (/\b(delivery|deliver)\b/.test(words)) {
          await chooseFulfilment(ctx, 'delivery')
          return true
        }
        if (/\b(pickup|pick up|collect)\b/.test(words)) {
          await chooseFulfilment(ctx, 'pickup')
          return true
        }
        break
      case 'address':
        if (!matchesKeyword(trimmed, ctx.settings.trigger_keywords) && trimmed.length >= 4) {
          // A typed address replaces any earlier pin.
          const patch = { address: trimmed.slice(0, 300), location_lat: null, location_lng: null, chat_step: 'browsing' as const }
          await updateCart(ctx, cart.id, patch)
          await advanceCheckout(ctx, { ...cart, ...patch })
          return true
        }
        break
      case 'address_detail':
        if (!matchesKeyword(trimmed, ctx.settings.trigger_keywords)) {
          const address = `${trimmed}, ${cart.address ?? 'Pinned location'}`.slice(0, 300)
          await updateCart(ctx, cart.id, { address, chat_step: 'browsing' })
          await advanceCheckout(ctx, { ...cart, address, chat_step: 'browsing' })
          return true
        }
        break
      case 'phone': {
        if (matchesKeyword(trimmed, ctx.settings.trigger_keywords)) break
        const typed = parseContactPhone(trimmed)
        const phone = typed ?? (parseYesNo(trimmed).answer === true ? await suggestedPhone(ctx) : null)
        if (phone) {
          await updateCart(ctx, cart.id, { contact_phone: phone, chat_step: 'browsing' })
          await advanceCheckout(ctx, { ...cart, contact_phone: phone, chat_step: 'browsing' })
        } else {
          await say(ctx, "That doesn't look like a phone number. Please type it with digits only, like 0501234567.")
        }
        return true
      }
      case 'payment':
        if (/\b(cash)\b/.test(words)) {
          await choosePayment(ctx, 'cash')
          return true
        }
        if (/\b(transfer|bank)\b/.test(words)) {
          await choosePayment(ctx, 'transfer')
          return true
        }
        if (/\b(card|online|momo|mobile money|pay now|link)\b/.test(words)) {
          await choosePayment(ctx, 'online')
          return true
        }
        // "yes" / "confirm" when there's only one way to pay.
        if (parseYesNo(trimmed).answer === true) {
          const cart = await findCart(ctx)
          const ways = cart ? await payWays(ctx, cart.currency) : null
          const only = ways ? (['online', 'transfer', 'cash'] as const).filter((w) => ways[w]) : []
          if (only.length === 1) {
            await choosePayment(ctx, only[0])
            return true
          }
        }
        break
    }
  }

  if (words === 'track' || words === 'track my order' || words === 'my order') {
    await sendTracking(ctx)
    return true
  }
  if (matchesKeyword(trimmed, ctx.settings.trigger_keywords)) {
    await sendWelcome(ctx)
    return true
  }
  return false
}

// ------------------------------------------------------------------
// Screens
// ------------------------------------------------------------------

async function sendWelcome(ctx: Ctx): Promise<void> {
  const name = ctx.settings.business_name.trim()
  const body =
    ctx.settings.welcome_text.trim() ||
    (name ? `Welcome to ${name}! ${ctx.vocab.emoji} What would you like to do?` : `Welcome! ${ctx.vocab.emoji} What would you like to do?`)
  await buttons(ctx, body, [
    ['menu', ctx.vocab.viewButton],
    ['track', '📦 Track my order'],
    ['team', '💬 Talk to our team'],
  ])
}

async function sendCategories(ctx: Ctx): Promise<void> {
  const { data } = await ctx.db
    .from('menu_categories')
    .select('id, name, description')
    .eq('account_id', ctx.accountId)
    .eq('is_active', true)
    .order('sort_order')
    .order('created_at')
    .limit(INTERACTIVE_LIMITS.maxListRowsTotal)
  const cats = (data ?? []) as { id: string; name: string; description: string }[]
  if (!cats.length) {
    await say(ctx, ctx.vocab.catalogNotReady)
    return
  }
  const cart = await findCart(ctx)
  const footer = cart ? await cartFooter(ctx, cart) : undefined
  await list(ctx, ctx.vocab.catalogIntro, ctx.vocab.catalogButton, cats.map((c) => ({
    id: `cat:${c.id}`,
    title: c.name,
    description: c.description || undefined,
  })), footer)
}

async function sendCategoryItems(ctx: Ctx, categoryId: string): Promise<void> {
  const { data: cat } = await ctx.db
    .from('menu_categories')
    .select('id, name')
    .eq('id', categoryId)
    .eq('account_id', ctx.accountId)
    .eq('is_active', true)
    .maybeSingle()
  if (!cat) return sendCategories(ctx)

  const { data } = await ctx.db
    .from('menu_items')
    .select('id, name, description, price_minor, options, stock_qty')
    .eq('category_id', categoryId)
    .eq('account_id', ctx.accountId)
    .eq('is_active', true)
    .eq('is_medicine', false)
    .order('sort_order')
    .order('created_at')
    .limit(INTERACTIVE_LIMITS.maxListRowsTotal - 1)
  const items = ((data ?? []) as (Pick<MenuItemRow, 'id' | 'name' | 'description' | 'price_minor'> & { options: unknown; stock_qty?: number | null })[])
    .filter((i) => i.stock_qty !== 0)
  if (!items.length) {
    await say(ctx, `Nothing in ${cat.name} right now.`)
    return sendCategories(ctx)
  }
  const rows = items.map((i) => {
    const price = priceLabel(Number(i.price_minor), readOptions(i.options), ctx.settings.currency)
    const head = [price, stockNote(i.stock_qty)].filter(Boolean).join('. ')
    return {
      id: `item:${i.id}`,
      title: i.name,
      description: clip(i.description ? `${head}. ${i.description}` : head, INTERACTIVE_LIMITS.listRowDescriptionMaxLength),
    }
  })
  rows.push({ id: 'menu', title: ctx.vocab.backRow, description: 'See all categories' })
  const cart = await findCart(ctx)
  await list(ctx, `${cat.name}. Tap one to see it and choose how many.`, cat.name, rows, cart ? await cartFooter(ctx, cart) : undefined)
}

async function sendItem(ctx: Ctx, itemId: string): Promise<void> {
  const item = await loadItem(ctx, itemId)
  if (!item) {
    await say(ctx, "Sorry, that item isn't available any more.")
    return sendCategories(ctx)
  }
  const cart = await getOrCreateCart(ctx)
  await updateCart(ctx, cart.id, {
    chat_step: item.options ? 'option' : 'quantity',
    chat_item_id: item.id,
    chat_option: null,
  })

  const price = priceLabel(item.price_minor, item.options, ctx.settings.currency)
  const low = stockNote(item.stock_qty)
  const caption = `*${item.name}*  ${price}${low ? `\n${low}` : ''}${item.description ? `\n${item.description}` : ''}`
  if (item.image_url) {
    try {
      await engineSendMedia({ ...target(ctx), kind: 'image', link: item.image_url, caption })
    } catch (err) {
      // A broken photo must not stop the order: the buttons below still carry the price.
      console.warn('[ordering] item photo not sent:', err instanceof Error ? err.message : err)
    }
  }
  if (item.options) return askOption(ctx, item, item.image_url ? '' : caption)
  await askQuantity(ctx, item.image_url ? '' : caption)
}

/** "AED 38.00", or "From AED 38.00" when a choice costs extra. */
function priceLabel(base: number, options: ItemOptions | null, currency: string): string {
  const price = formatMinor(base, currency)
  return options?.choices.some((c) => c.extra_minor > 0) ? `From ${price}` : price
}

async function askOption(ctx: Ctx, item: MenuItemRow, lead = ''): Promise<void> {
  const opts = item.options
  if (!opts) return askQuantity(ctx, lead)
  const body = `${lead ? lead + '\n\n' : ''}${opts.label}`
  const rows = opts.choices.map((c, i) => ({ id: `opt:${i}`, title: choiceTitle(c, ctx.settings.currency) }))
  if (rows.length <= INTERACTIVE_LIMITS.maxButtons) {
    return buttons(ctx, body, rows.map((r) => [r.id, r.title]))
  }
  // Long choice titles fit better as list rows (24 chars) than as buttons (20).
  await list(ctx, body, 'Choose', opts.choices.map((c, i) => ({
    id: `opt:${i}`,
    title: c.name,
    description: c.extra_minor > 0 ? `+${formatMinor(c.extra_minor, ctx.settings.currency)}` : undefined,
  })))
}

async function chooseOption(ctx: Ctx, cart: OrderRow, index: number, loaded?: MenuItemRow | null): Promise<void> {
  const item = loaded ?? (cart.chat_item_id ? await loadItem(ctx, cart.chat_item_id) : null)
  if (!item) return sendCategories(ctx)
  const choice: ItemChoice | undefined = item.options?.choices[index]
  if (!choice) return askOption(ctx, item)
  await updateCart(ctx, cart.id, { chat_step: 'quantity', chat_option: choice.name })
  await askQuantity(ctx, `${lineName(item.name, choice.name)} 👍`)
}

async function askQuantity(ctx: Ctx, lead = ''): Promise<void> {
  await buttons(ctx, `${lead ? lead + '\n\n' : ''}How many would you like? Tap a number or type one.`, [
    ['qty:1', '1'],
    ['qty:2', '2'],
    ['qty:3', '3'],
  ])
}

async function addToCart(ctx: Ctx, cart: OrderRow, itemId: string, qty: number, optionName: string | null): Promise<void> {
  const item = await loadItem(ctx, itemId)
  if (!item) {
    await updateCart(ctx, cart.id, { chat_step: 'browsing', chat_item_id: null, chat_option: null })
    await say(ctx, "Sorry, that item isn't available any more.")
    return sendCategories(ctx)
  }
  // The choice is re-read from the menu: a removed or renamed choice
  // sends the customer back to pick again rather than using a stale price.
  let choice: ItemChoice | null = null
  if (item.options) {
    choice = item.options.choices.find((c) => c.name === optionName) ?? null
    if (!choice) {
      await updateCart(ctx, cart.id, { chat_step: 'option', chat_option: null })
      return askOption(ctx, item)
    }
  }
  let lead = ''
  if (item.stock_qty !== null) {
    const inBasket = (await loadLines(ctx, cart.id))
      .filter((l) => l.menu_item_id === item.id)
      .reduce((n, l) => n + l.quantity, 0)
    const room = item.stock_qty - inBasket
    if (room <= 0) {
      const fresh = await recalc(ctx, { ...cart, chat_step: 'browsing', chat_item_id: null, chat_option: null })
      return sendCartSummary(ctx, fresh, `Sorry, your basket already has all ${item.stock_qty} ${item.name} we have.`)
    }
    if (qty > room) {
      lead = `Only ${room} more ${item.name} left, so I added ${room}.\n`
      qty = room
    }
  }
  const added = await putLine(ctx, cart.id, item, choice, qty)
  // Changing the basket after the add-on offer, delivery or payment
  // questions means those answers are re-confirmed at checkout.
  const fresh = await recalc(ctx, { ...cart, chat_step: 'browsing', chat_item_id: null, chat_option: null, payment_method: null })
  await sendCartSummary(ctx, fresh, `${lead}Added ${qty} x ${added} 🛒`)
}

/** Adds qty of one item (with its choice) to the basket, merging with the same line. Returns the line name. */
async function putLine(ctx: Ctx, orderId: string, item: MenuItemRow, choice: ItemChoice | null, qty: number): Promise<string> {
  const name = lineName(item.name, choice?.name ?? null)
  const unit = item.price_minor + (choice?.extra_minor ?? 0)
  let q = ctx.db
    .from('order_items')
    .select('id, quantity')
    .eq('order_id', orderId)
    .eq('menu_item_id', item.id)
  q = choice ? q.eq('option_name', choice.name) : q.is('option_name', null)
  const { data: existing } = await q.maybeSingle()
  if (existing) {
    await ctx.db
      .from('order_items')
      .update({ quantity: Math.min(50, existing.quantity + qty), unit_price_minor: unit, name })
      .eq('id', existing.id)
  } else {
    await ctx.db.from('order_items').insert({
      order_id: orderId,
      account_id: ctx.accountId,
      menu_item_id: item.id,
      option_name: choice?.name ?? null,
      name,
      unit_price_minor: unit,
      quantity: qty,
    })
  }
  return name
}

async function sendCartSummary(ctx: Ctx, cart: OrderRow, lead?: string): Promise<void> {
  const lines = await loadLines(ctx, cart.id)
  if (!lines.length) return sendEmptyCart(ctx)
  const body = `${lead ? lead + '\n\n' : ''}*Your cart*\n${cartSummaryText(lines, cart.currency, { note: cart.note })}`
  await buttons(ctx, body, [
    ['more', '➕ Add more'],
    ['checkout', '✅ Place order'],
    ['clear', '🗑 Empty cart'],
  ])
}

async function sendEmptyCart(ctx: Ctx): Promise<void> {
  await buttons(ctx, 'Your cart is empty.', [['menu', ctx.vocab.viewButton]])
}

async function clearCart(ctx: Ctx): Promise<void> {
  const cart = await findCart(ctx)
  if (cart) await ctx.db.from('orders').delete().eq('id', cart.id).eq('status', 'cart')
  await sendEmptyCart(ctx)
}

// ------------------------------------------------------------------
// Checkout: add-on → delivery or pickup → address → payment → placed
// ------------------------------------------------------------------

async function advanceCheckout(ctx: Ctx, cart: OrderRow): Promise<void> {
  const lines = await loadLines(ctx, cart.id)
  if (!lines.length) return sendEmptyCart(ctx)
  const s = ctx.settings

  if (!cart.upsell_offered && s.upsell_item_id) {
    const item = await loadItem(ctx, s.upsell_item_id)
    const alreadyIn = lines.some((l) => l.menu_item_id === s.upsell_item_id)
    if (item && !alreadyIn) {
      await updateCart(ctx, cart.id, { chat_step: 'upsell', upsell_offered: true })
      return offerUpsell(ctx, cart, item)
    }
  }

  if (!cart.fulfilment) {
    if (s.delivery_enabled && s.pickup_enabled) {
      await updateCart(ctx, cart.id, { chat_step: 'fulfilment' })
      const fee = Number(s.delivery_fee_minor) > 0
        ? `\nDelivery costs ${formatMinor(Number(s.delivery_fee_minor), cart.currency)}.`
        : '\nDelivery is free.'
      return buttons(ctx, `Delivery or pickup?${fee}`, [
        ['ful:delivery', '🛵 Delivery'],
        ['ful:pickup', '🏃 Pickup'],
      ])
    }
    const only: Fulfilment = s.pickup_enabled && !s.delivery_enabled ? 'pickup' : 'delivery'
    cart = await recalc(ctx, { ...cart, fulfilment: only })
  }

  if (cart.fulfilment === 'delivery' && !cart.address) return askAddress(ctx, cart)
  if (cart.fulfilment === 'delivery' && !cart.contact_phone) return askPhone(ctx, cart)

  if (!cart.payment_method) {
    // Always end on a review the customer confirms: what they ordered,
    // where it goes, the total, and how they'll pay (even if there is
    // only one way). Nothing is placed until they tap.
    const ways = await payWays(ctx, cart.currency)
    await updateCart(ctx, cart.id, { chat_step: 'payment' })
    const summary = cartSummaryText(lines, cart.currency, {
      fulfilment: cart.fulfilment,
      deliveryFeeMinor: Number(s.delivery_fee_minor),
      note: cart.note,
    })
    const opts: [string, string][] = []
    if (ways.online) opts.push(['pay:online', '💳 Card'])
    if (ways.transfer) opts.push(['pay:transfer', '🏦 Bank transfer'])
    if (ways.cash) opts.push(['pay:cash', cart.fulfilment === 'delivery' ? '💵 Cash on delivery' : '💵 Pay at pickup'])
    return buttons(
      ctx,
      `*Please check your order*\n${summary}\n\n${whereText(cart)}\n\n${opts.length > 1 ? 'How would you like to pay?' : 'Tap below to place your order.'}`,
      opts,
    )
  }

  const short = await stockShortfall(ctx, lines)
  if (short) {
    const fresh = await recalc(ctx, { ...cart, chat_step: 'browsing', payment_method: null })
    return sendCartSummary(ctx, fresh, short)
  }
  return finalize(ctx, cart, lines)
}

/** A message when the basket wants more than is in stock, else null. */
async function stockShortfall(ctx: Ctx, lines: LineRow[]): Promise<string | null> {
  const want = new Map<string, number>()
  for (const l of lines) if (l.menu_item_id) want.set(l.menu_item_id, (want.get(l.menu_item_id) ?? 0) + l.quantity)
  if (!want.size) return null
  const { data } = await ctx.db
    .from('menu_items')
    .select('id, name, stock_qty')
    .eq('account_id', ctx.accountId)
    .in('id', [...want.keys()])
  const short = ((data ?? []) as { id: string; name: string; stock_qty: number | null }[]).filter(
    (m) => m.stock_qty !== null && m.stock_qty !== undefined && (want.get(m.id) ?? 0) > m.stock_qty,
  )
  if (!short.length) return null
  const parts = short.map((m) => (m.stock_qty ? `only ${m.stock_qty} ${m.name} left` : `${m.name} is sold out`))
  return `Sorry, ${parts.join(' and ')}. Please change your basket and place the order again.`
}

function whereText(cart: Pick<OrderRow, 'fulfilment' | 'address' | 'contact_phone' | 'location_lat'>): string {
  if (cart.fulfilment !== 'delivery') return '🏃 Pickup'
  const pin = cart.location_lat !== null && cart.location_lat !== undefined ? ' (map pin saved)' : ''
  const call = cart.contact_phone ? `\n📞 Rider will call: ${displayPhone(cart.contact_phone)}` : ''
  return `🛵 Delivery to: ${cart.address ?? ''}${pin}${call}`
}

async function offerUpsell(ctx: Ctx, cart: OrderRow, item?: MenuItemRow | null): Promise<void> {
  const it = item ?? (ctx.settings.upsell_item_id ? await loadItem(ctx, ctx.settings.upsell_item_id) : null)
  if (!it) return advanceCheckout(ctx, { ...cart, upsell_offered: true })
  const price = formatMinor(it.price_minor + (it.options?.choices[0]?.extra_minor ?? 0), ctx.settings.currency)
  const lines = await loadLines(ctx, cart.id)
  const got = lines.map((l) => `${l.quantity} x ${l.name}`).join(', ')
  const pitch = ctx.settings.upsell_text.trim() || `Add ${it.name} for ${price}?`
  await buttons(ctx, `Got it: ${got}.\n\n${pitch}\n\n${ctx.vocab.requestHint}`, [
    ['up:yes', 'Yes, add it'],
    ['up:no', 'No thanks'],
  ])
}

async function answerUpsell(ctx: Ctx, yes: boolean, note: string): Promise<void> {
  let cart = await findCart(ctx)
  if (!cart) return sendEmptyCart(ctx)
  if (note) {
    cart = { ...cart, note: appendNote(cart.note, note) }
    await updateCart(ctx, cart.id, { note: cart.note })
  }
  if (yes && ctx.settings.upsell_item_id) {
    const item = await loadItem(ctx, ctx.settings.upsell_item_id)
    if (item) {
      const lines = await loadLines(ctx, cart.id)
      // The add-on comes with its first choice (the one the offer was priced at).
      const name = lines.some((l) => l.menu_item_id === item.id)
        ? item.name
        : await putLine(ctx, cart.id, item, item.options?.choices[0] ?? null, 1)
      cart = await recalc(ctx, cart)
      await say(ctx, `Done ✅ ${name} added.${note ? `\n${ctx.vocab.noteLabel}: ${note}` : ''}`)
    }
  } else if (note) {
    await say(ctx, `No problem. ${ctx.vocab.noteLabel}: ${note}`)
  }
  await updateCart(ctx, cart.id, { chat_step: 'browsing', upsell_offered: true })
  return advanceCheckout(ctx, { ...cart, upsell_offered: true })
}

async function chooseFulfilment(ctx: Ctx, f: Fulfilment): Promise<void> {
  const cart = await findCart(ctx)
  if (!cart) return sendEmptyCart(ctx)
  const s = ctx.settings
  const allowed = f === 'delivery' ? s.delivery_enabled : s.pickup_enabled
  const choice: Fulfilment = allowed ? f : f === 'delivery' ? 'pickup' : 'delivery'
  const fresh = await recalc(ctx, { ...cart, fulfilment: choice, chat_step: 'browsing' })
  return advanceCheckout(ctx, fresh)
}

async function askAddress(ctx: Ctx, cart: OrderRow): Promise<void> {
  await updateCart(ctx, cart.id, { chat_step: 'address' })
  const last = await lastDelivery(ctx)
  try {
    // WhatsApp's own map picker: an exact pin beats a typed address.
    await engineSendLocationRequest({
      ...target(ctx),
      bodyText: 'Where should we deliver? Tap *Send location* and pick the spot on the map, or type the address.',
    })
  } catch (err) {
    // Some WhatsApp versions can't show the map button: typing still works.
    console.warn('[ordering] location request not sent:', err instanceof Error ? err.message : err)
    if (!last) {
      await say(ctx, "Great! What's your delivery address? Include the house or flat number and a landmark.")
      return
    }
  }
  if (last) {
    await buttons(ctx, `Or use your last address:\n${last.address}`, [['addr:last', '📍 Same address']])
  }
}

/** A pin dropped while we're asking where to deliver. */
async function handleLocation(ctx: Ctx, loc: SharedLocation): Promise<boolean> {
  const cart = await findCart(ctx)
  if (!cart || !['address', 'address_detail'].includes(cart.chat_step)) return false
  const lat = Number(loc.latitude)
  const lng = Number(loc.longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return false
  const patch = {
    address: pinLabel(loc),
    location_lat: lat,
    location_lng: lng,
    chat_step: 'address_detail' as const,
  }
  await updateCart(ctx, cart.id, patch)
  await buttons(
    ctx,
    'Got your location 📍\nNow type your flat or house number and a landmark, so the rider finds the door.',
    [['adet:skip', 'No more details']],
  )
  return true
}

/** The number the rider should call: last order's, else their WhatsApp number. */
async function askPhone(ctx: Ctx, cart: OrderRow): Promise<void> {
  await updateCart(ctx, cart.id, { chat_step: 'phone' })
  const phone = await suggestedPhone(ctx)
  if (!phone) {
    await say(ctx, 'What number should the rider call when they arrive?')
    return
  }
  await buttons(ctx, `📞 Should the rider call you on ${displayPhone(phone)}?`, [
    ['phone:yes', '✅ Yes, this number'],
    ['phone:other', '📞 Another number'],
  ])
}

async function suggestedPhone(ctx: Ctx): Promise<string | null> {
  const last = await lastDelivery(ctx)
  if (last?.contact_phone) return last.contact_phone
  const { data } = await ctx.db
    .from('contacts')
    .select('phone')
    .eq('id', ctx.contactId)
    .eq('account_id', ctx.accountId)
    .maybeSingle()
  return phoneDigits(data?.phone)
}

/** Contacts store numbers as "971501234567" or "+971 50 123 4567": compare digits only. */
function phoneDigits(raw: unknown): string | null {
  const digits = typeof raw === 'string' ? raw.replace(/\D/g, '') : ''
  return /^\d{6,15}$/.test(digits) ? digits : null
}

/** The ways this customer can pay right now. Cash stands in when nothing else is possible. */
async function payWays(ctx: Ctx, currency: string): Promise<{ online: boolean; transfer: boolean; cash: boolean; options: PaymentOptions }> {
  const options = await loadPaymentOptions(ctx.db, ctx.accountId)
  const online = ctx.settings.online_enabled && (await onlinePaymentAvailable(ctx.db, ctx.accountId, currency))
  const transfer = transferAvailable(options)
  const cash = ctx.settings.cash_enabled || (!online && !transfer)
  return { online, transfer, cash, options }
}

async function choosePayment(ctx: Ctx, m: PaymentMethod): Promise<void> {
  const cart = await findCart(ctx)
  if (!cart) return sendEmptyCart(ctx)
  // The same rule as the review screen: only ways that are on.
  const ways = await payWays(ctx, cart.currency)
  const ok = (w: PaymentMethod) => (w === 'online' ? ways.online : w === 'transfer' ? ways.transfer : ways.cash)
  const method: PaymentMethod = ok(m) ? m : (['cash', 'online', 'transfer'] as const).find(ok) ?? 'cash'
  return advanceCheckout(ctx, { ...cart, payment_method: method })
}

async function finalize(ctx: Ctx, cart: OrderRow, lines: LineRow[]): Promise<void> {
  const fresh = await recalc(ctx, cart)
  const { data: num } = await ctx.db.rpc('next_order_number', { p_account_id: ctx.accountId })
  const orderNumber = typeof num === 'number' ? num : null
  const summary = cartSummaryText(lines, fresh.currency, {
    fulfilment: fresh.fulfilment,
    deliveryFeeMinor: Number(fresh.delivery_fee_minor),
    note: fresh.note,
  })
  const ref = orderRef(orderNumber)
  const now = new Date().toISOString()

  const waitFor = async (method: 'online' | 'transfer', requestId: string | null) => {
    const { error } = await ctx.db
      .from('orders')
      .update({
        status: 'awaiting_payment', chat_step: 'done', order_number: orderNumber,
        payment_method: method, payment_request_id: requestId, chat_item_id: null, chat_option: null,
      })
      .eq('id', cart.id)
      .eq('status', 'cart')
    if (error) throw error
  }
  const head = `*Order ${ref}*\n${summary}\n\n${whereText(fresh)}`
  const goes = `Your order goes to ${ctx.vocab.team} as soon as the payment is through.`

  if (cart.payment_method === 'transfer') {
    const options = await loadPaymentOptions(ctx.db, ctx.accountId)
    if (transferAvailable(options)) {
      await waitFor('transfer', null)
      await say(
        ctx,
        `${head}\n\n${transferText({
          details: options.transfer_details,
          amount: formatMinor(Number(fresh.total_minor), fresh.currency),
          reference: `Order ${ref}`.trim(),
          what: `Your order goes to ${ctx.vocab.team} as soon as we confirm the payment.`,
        })}`,
      )
      return
    }
  }

  if (cart.payment_method === 'online') {
    const options = await loadPaymentOptions(ctx.db, ctx.accountId)
    if (options.card_link_by_staff) {
      // The team sends the card link from the orders board.
      await waitFor('online', null)
      await say(ctx, `${head}\n\n💳 Thanks! We'll send you a secure card payment link here shortly.\n${goes}`)
      return
    }
    const link = await createOrderPaymentLink(ctx.db, {
      accountId: ctx.accountId,
      contactId: ctx.contactId,
      conversationId: ctx.conversationId,
      createdBy: ctx.userId,
      amountMinor: Number(fresh.total_minor),
      currency: fresh.currency,
      description: `Order ${ref}`.trim(),
    })
    if (link) {
      await waitFor('online', link.id)
      await say(ctx, `${head}\n\n💳 Pay securely here:\n${link.url}\n\n${goes}`)
      return
    }
  }

  if (cart.payment_method === 'online' || cart.payment_method === 'transfer') {
    if (!ctx.settings.cash_enabled) {
      await say(ctx, "Sorry, that way to pay isn't working right now. Someone from our team will help you finish this order.")
      await markHandoff(ctx)
      return
    }
    await say(ctx, "That way to pay isn't working right now, so this order is set to pay in cash.")
  }

  const { error } = await ctx.db
    .from('orders')
    .update({
      status: 'placed', chat_step: 'done', order_number: orderNumber, payment_method: 'cash',
      placed_at: now, chat_item_id: null, chat_option: null,
    })
    .eq('id', cart.id)
    .eq('status', 'cart')
  if (error) throw error
  const how = fresh.fulfilment === 'delivery' ? '💵 Pay cash on delivery.' : '💵 Pay when you pick it up.'
  await say(
    ctx,
    `✅ *Order ${ref} confirmed*\n${summary}\n\n${whereText(fresh)}\n${how}\n\nWe've sent it to ${ctx.vocab.team} and will message you when it's ${fresh.fulfilment === 'delivery' ? 'on the way' : 'ready'}.`,
  )
}

// ------------------------------------------------------------------
// Opening hours
// ------------------------------------------------------------------

function closedNow(ctx: Ctx): boolean {
  const tz = isValidTimeZone(ctx.settings.timezone) ? ctx.settings.timezone : 'UTC'
  return !isOpenAt(readOpeningHours(ctx.settings.opening_hours), tz, new Date())
}

async function sendClosed(ctx: Ctx): Promise<void> {
  const tz = isValidTimeZone(ctx.settings.timezone) ? ctx.settings.timezone : 'UTC'
  await buttons(
    ctx,
    closedText({
      closedMessage: ctx.settings.closed_message ?? '',
      businessName: ctx.settings.business_name,
      hours: readOpeningHours(ctx.settings.opening_hours),
      tz,
      at: new Date(),
    }),
    [
      ['track', '📦 Track my order'],
      ['team', '💬 Talk to our team'],
    ],
  )
}

// ------------------------------------------------------------------
// Track + hand off
// ------------------------------------------------------------------

async function sendTracking(ctx: Ctx): Promise<void> {
  const { data } = await ctx.db
    .from('orders')
    .select('status, order_number, fulfilment, ready_minutes, accepted_at')
    .eq('account_id', ctx.accountId)
    .eq('contact_id', ctx.contactId)
    .neq('status', 'cart')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!data) {
    await buttons(ctx, "You don't have any orders yet.", [['menu', ctx.vocab.viewButton]])
    return
  }
  await say(
    ctx,
    trackingText(data as Parameters<typeof trackingText>[0], Date.now(), ctx.vocab, restartWord(ctx.vocab, ctx.settings.trigger_keywords)),
  )
}

async function handOffToTeam(ctx: Ctx): Promise<void> {
  await say(ctx, 'Sure! Someone from our team will reply here shortly. 🙋')
  await markHandoff(ctx)
}

async function markHandoff(ctx: Ctx): Promise<void> {
  await ctx.db
    .from('conversations')
    .update({ status: 'pending', updated_at: new Date().toISOString() })
    .eq('id', ctx.conversationId)
    .eq('account_id', ctx.accountId)
}

// ------------------------------------------------------------------
// Upsell answers: rules first, the account's AI only when the rules can't tell.
// ------------------------------------------------------------------

async function readUpsellAnswer(ctx: Ctx, text: string): Promise<{ answer: boolean | null; note: string }> {
  const rule = parseYesNo(text)
  if (rule.answer !== null) return rule
  try {
    const config = await loadAiConfig(ctx.db, ctx.accountId)
    if (!config) return { answer: null, note: text.slice(0, 300) }
    const result = await generateReply({
      config,
      systemPrompt:
        `${ctx.vocab.aiContext} ` +
        `Reply with JSON only: {"answer": true|false|null, "note": "<any request for ${ctx.vocab.team}, else empty>"}. ` +
        'answer is true if they accept the add-on, false if they decline, null if unclear.',
      messages: [{ role: 'user', content: text.slice(0, 500) }],
    })
    await logAiUsage(ctx.db, {
      accountId: ctx.accountId,
      conversationId: ctx.conversationId,
      mode: 'auto_reply',
      provider: config.provider,
      model: config.model,
      usage: result.usage,
    })
    const json = JSON.parse(result.text.replace(/^[^{]*/, '').replace(/[^}]*$/, '')) as { answer?: unknown; note?: unknown }
    const answer = typeof json.answer === 'boolean' ? json.answer : null
    const note = typeof json.note === 'string' ? json.note.trim().slice(0, 300) : ''
    return { answer, note: answer === null && !note ? text.slice(0, 300) : note }
  } catch (err) {
    console.warn('[ordering] AI could not read the upsell answer:', err instanceof Error ? err.message : err)
    return { answer: null, note: text.slice(0, 300) }
  }
}

// ------------------------------------------------------------------
// Riders: they get jobs from the kitchen board (kitchen.ts) and answer here.
// ------------------------------------------------------------------

interface RiderMatch {
  id: string
  name: string
  on_duty: boolean
}

/** The rider whose WhatsApp number sent this message, if any. */
async function findRider(ctx: Ctx): Promise<RiderMatch | null> {
  const { data: contact } = await ctx.db
    .from('contacts')
    .select('phone')
    .eq('id', ctx.contactId)
    .eq('account_id', ctx.accountId)
    .maybeSingle()
  const phone = phoneDigits(contact?.phone)
  if (!phone) return null
  const { data } = await ctx.db
    .from('riders')
    .select('id, name, on_duty')
    .eq('account_id', ctx.accountId)
    .eq('phone', phone)
    .eq('is_active', true)
    .maybeSingle()
  return (data as RiderMatch | null) ?? null
}

async function setRiderDuty(ctx: Ctx, rider: RiderMatch, on: boolean): Promise<void> {
  await ctx.db.from('riders').update({ on_duty: on }).eq('id', rider.id).eq('account_id', ctx.accountId)
  await say(
    ctx,
    on
      ? `You're on duty, ${rider.name} ✅ New deliveries will come to this chat. Send "stop" when your shift ends.`
      : `You're off duty, ${rider.name}. Send "start" when you're back.`,
  )
}

async function handleRiderTap(ctx: Ctx, arg: string): Promise<void> {
  const [what, orderId] = splitOnce(arg, ':')
  const rider = await findRider(ctx)
  if (!rider || !/^[0-9a-f-]{36}$/i.test(orderId)) {
    await say(ctx, "This delivery isn't assigned to you. Please call the restaurant.")
    return
  }
  if (what === 'issue') {
    await markHandoff(ctx)
    await say(ctx, 'Got it. Someone from the team will reply here or call you shortly.')
    return
  }
  try {
    const done = await applyKitchenAction(ctx.db, {
      accountId: ctx.accountId,
      orderId,
      action: 'complete',
      actorUserId: ctx.userId,
      onlyRiderId: rider.id,
    })
    const cash = done.paid ? '' : `\n💵 Cash collected: ${formatMinor(done.totalMinor, done.currency)}`
    await say(ctx, `✅ Order ${orderRef(done.orderNumber)} marked as delivered. Thank you!${cash}`)
  } catch (err) {
    if (!(err instanceof KitchenError)) throw err
    await say(
      ctx,
      err.status === 409
        ? 'This order was already closed. Nothing more to do.'
        : "This delivery isn't assigned to you. Please call the restaurant.",
    )
  }
}

// ------------------------------------------------------------------
// Data
// ------------------------------------------------------------------

async function findCart(ctx: Ctx): Promise<OrderRow | null> {
  const { data } = await ctx.db
    .from('orders')
    .select(CART_COLUMNS)
    .eq('conversation_id', ctx.conversationId)
    .eq('account_id', ctx.accountId)
    .eq('status', 'cart')
    .maybeSingle()
  const cart = (data as OrderRow | null) ?? null
  // A basket left untouched for a day is stale: start fresh rather than
  // surprising the customer with last week's burgers.
  if (cart?.updated_at && Date.now() - new Date(cart.updated_at).getTime() > CART_TTL_MS) {
    await ctx.db.from('orders').delete().eq('id', cart.id).eq('status', 'cart')
    return null
  }
  return cart
}

async function getOrCreateCart(ctx: Ctx): Promise<OrderRow> {
  const existing = await findCart(ctx)
  if (existing) return existing
  const { data, error } = await ctx.db
    .from('orders')
    .insert({
      account_id: ctx.accountId,
      contact_id: ctx.contactId,
      conversation_id: ctx.conversationId,
      currency: ctx.settings.currency,
    })
    .select(CART_COLUMNS)
    .single()
  if (error) {
    // Two taps raced and the other one created it (unique cart per conversation).
    const again = await findCart(ctx)
    if (again) return again
    throw error
  }
  return data as OrderRow
}

async function updateCart(ctx: Ctx, id: string, patch: Partial<OrderRow>): Promise<void> {
  const { error } = await ctx.db.from('orders').update(patch).eq('id', id).eq('status', 'cart')
  if (error) throw error
}

async function loadLines(ctx: Ctx, orderId: string): Promise<LineRow[]> {
  const { data } = await ctx.db
    .from('order_items')
    .select('id, menu_item_id, option_name, name, unit_price_minor, quantity')
    .eq('order_id', orderId)
    .order('created_at')
  return ((data ?? []) as LineRow[]).map((l) => ({ ...l, unit_price_minor: Number(l.unit_price_minor) }))
}

/** Recompute totals from the lines and save them with `cart`'s other fields. */
async function recalc(ctx: Ctx, cart: OrderRow): Promise<OrderRow> {
  const lines = await loadLines(ctx, cart.id)
  const t = computeTotals(lines, cart.fulfilment, Number(ctx.settings.delivery_fee_minor))
  const next: OrderRow = {
    ...cart,
    subtotal_minor: t.subtotal,
    delivery_fee_minor: t.deliveryFee,
    total_minor: t.total,
  }
  await updateCart(ctx, cart.id, {
    subtotal_minor: t.subtotal,
    delivery_fee_minor: t.deliveryFee,
    total_minor: t.total,
    fulfilment: next.fulfilment,
    chat_step: next.chat_step,
    chat_item_id: next.chat_item_id,
    chat_option: next.chat_option,
    payment_method: next.payment_method,
  })
  return next
}

async function loadItem(ctx: Ctx, itemId: string): Promise<MenuItemRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(itemId)) return null
  const { data } = await ctx.db
    .from('menu_items')
    .select('id, category_id, name, description, price_minor, image_url, is_active, options, stock_qty')
    .eq('id', itemId)
    .eq('account_id', ctx.accountId)
    .eq('is_active', true)
    .eq('is_medicine', false)
    .maybeSingle()
  if (!data) return null
  const row = data as Omit<MenuItemRow, 'options' | 'stock_qty'> & { options: unknown; stock_qty?: number | null }
  if (row.stock_qty === 0) return null
  return { ...row, price_minor: Number(row.price_minor), options: readOptions(row.options), stock_qty: row.stock_qty ?? null }
}

interface LastDelivery {
  address: string
  location_lat: number | null
  location_lng: number | null
  contact_phone: string | null
}

async function lastDelivery(ctx: Ctx): Promise<LastDelivery | null> {
  const { data } = await ctx.db
    .from('orders')
    .select('address, location_lat, location_lng, contact_phone')
    .eq('account_id', ctx.accountId)
    .eq('contact_id', ctx.contactId)
    .eq('fulfilment', 'delivery')
    .not('address', 'is', null)
    .neq('status', 'cart')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return (data as LastDelivery | null) ?? null
}

async function cartFooter(ctx: Ctx, cart: OrderRow): Promise<string | undefined> {
  const lines = await loadLines(ctx, cart.id)
  if (!lines.length) return undefined
  const n = itemCount(lines)
  return clip(`🛒 ${n} ${n === 1 ? 'item' : 'items'}, ${formatMinor(Number(cart.subtotal_minor), cart.currency)}`, INTERACTIVE_LIMITS.footerMaxLength)
}

function appendNote(existing: string | null, add: string): string {
  return (existing ? `${existing}; ${add}` : add).slice(0, 300)
}

function splitOnce(s: string, sep: string): [string, string] {
  const i = s.indexOf(sep)
  return i === -1 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)]
}

// ------------------------------------------------------------------
// Senders
// ------------------------------------------------------------------

function target(ctx: Ctx) {
  return { accountId: ctx.accountId, userId: ctx.userId, conversationId: ctx.conversationId, contactId: ctx.contactId }
}

async function say(ctx: Ctx, text: string): Promise<void> {
  await engineSendText({ ...target(ctx), text: clip(text, 4096) })
}

async function buttons(ctx: Ctx, body: string, opts: [string, string][]): Promise<void> {
  await engineSendInteractiveButtons({
    ...target(ctx),
    bodyText: clip(body, INTERACTIVE_LIMITS.bodyMaxLength),
    buttons: opts.map(([id, title]) => ({ id: REPLY_PREFIX + id, title: clip(title, INTERACTIVE_LIMITS.buttonTitleMaxLength) })),
  })
}

async function list(
  ctx: Ctx,
  body: string,
  buttonLabel: string,
  rows: { id: string; title: string; description?: string }[],
  footer?: string,
): Promise<void> {
  await engineSendInteractiveList({
    ...target(ctx),
    bodyText: clip(body, INTERACTIVE_LIMITS.bodyMaxLength),
    buttonLabel: clip(buttonLabel, INTERACTIVE_LIMITS.buttonTitleMaxLength),
    footerText: footer,
    sections: [
      {
        rows: rows.slice(0, INTERACTIVE_LIMITS.maxListRowsTotal).map((r) => ({
          id: REPLY_PREFIX + r.id,
          title: clip(r.title, INTERACTIVE_LIMITS.listRowTitleMaxLength),
          description: r.description ? clip(r.description, INTERACTIVE_LIMITS.listRowDescriptionMaxLength) : undefined,
        })),
      },
    ],
  })
}
