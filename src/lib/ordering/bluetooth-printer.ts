/**
 * Direct Bluetooth printing from the browser (Web Bluetooth).
 *
 * Works in Chrome, Edge and Samsung Internet on Android, Windows, Mac and
 * ChromeOS, over Bluetooth Low Energy. Not on iPhone: Safari has no Web
 * Bluetooth (use Star PassPRNT there). Printers that only speak classic
 * Bluetooth (SPP) do not show up here; on Android use RawBT for those.
 *
 * Choosing a printer needs a tap (the browser shows its own picker). The
 * connection then lives for as long as the tab is open, across pages of
 * the app, so later prints and auto-printed tickets need no tap.
 */

// Minimal Web Bluetooth types: the DOM lib does not ship them.
interface BtCharacteristic {
  properties: { write: boolean; writeWithoutResponse: boolean }
  writeValueWithResponse?: (v: BufferSource) => Promise<void>
  writeValueWithoutResponse?: (v: BufferSource) => Promise<void>
  writeValue: (v: BufferSource) => Promise<void>
}
interface BtService {
  getCharacteristics: () => Promise<BtCharacteristic[]>
}
interface BtServer {
  connected: boolean
  connect: () => Promise<BtServer>
  disconnect: () => void
  getPrimaryServices: () => Promise<BtService[]>
}
interface BtDevice extends EventTarget {
  name?: string
  gatt?: BtServer
}
interface BtNavigator {
  bluetooth?: {
    getAvailability?: () => Promise<boolean>
    requestDevice: (o: { acceptAllDevices: boolean; optionalServices: string[] }) => Promise<BtDevice>
  }
}

/** Services the common ESC/POS Bluetooth printers expose for writing. */
const PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb', // most 58/80 mm printers (GOOJPRT, Xprinter, MUNBYN...)
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // many generic dual-mode printers
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Microchip/ISSC transparent UART
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
]

let device: BtDevice | null = null
let writer: BtCharacteristic | null = null
const listeners = new Set<() => void>()

function notify() {
  for (const l of listeners) l()
}

export function onPrinterChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function bluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && !!(navigator as unknown as BtNavigator).bluetooth
}

export function connectedPrinterName(): string | null {
  return device && writer && device.gatt?.connected ? device.name || 'Bluetooth printer' : null
}

async function findWriter(server: BtServer): Promise<BtCharacteristic | null> {
  const services = await server.getPrimaryServices()
  for (const s of services) {
    const chars = await s.getCharacteristics().catch(() => [] as BtCharacteristic[])
    const c = chars.find((ch) => ch.properties.writeWithoutResponse || ch.properties.write)
    if (c) return c
  }
  return null
}

/** Shows the browser's Bluetooth picker. Call from a tap. Throws with a readable message. */
export async function connectPrinter(): Promise<string> {
  const bt = (navigator as unknown as BtNavigator).bluetooth
  if (!bt) throw new Error('This browser cannot use Bluetooth. Use Chrome on Android or a computer.')
  let picked: BtDevice
  try {
    picked = await bt.requestDevice({ acceptAllDevices: true, optionalServices: PRINTER_SERVICES })
  } catch (err) {
    if (err instanceof Error && err.name === 'NotFoundError') throw new Error('No printer chosen.')
    throw new Error('Bluetooth is off or blocked. Turn it on and allow this site to use it.')
  }
  const server = await picked.gatt?.connect()
  if (!server) throw new Error('Could not connect to that printer.')
  const c = await findWriter(server)
  if (!c) {
    server.disconnect()
    throw new Error('That device does not take print jobs over Bluetooth Low Energy. Pick the printer, or use RawBT on Android.')
  }
  device = picked
  writer = c
  picked.addEventListener('gattserverdisconnected', () => {
    writer = null
    notify()
  })
  notify()
  return picked.name || 'Bluetooth printer'
}

export function disconnectPrinter(): void {
  device?.gatt?.disconnect()
  device = null
  writer = null
  notify()
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Sends bytes to the connected printer in small chunks. Reconnects once if the link dropped. */
export async function printBytes(bytes: Uint8Array): Promise<void> {
  if (!device) throw new Error('Connect a printer first.')
  if (!writer || !device.gatt?.connected) {
    const server = await device.gatt?.connect()
    writer = server ? await findWriter(server) : null
    if (!writer) throw new Error('The printer is off or out of range.')
    notify()
  }
  const c = writer
  const fast = c.properties.writeWithoutResponse && c.writeValueWithoutResponse
  const CHUNK = 100
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const part = bytes.slice(i, i + CHUNK)
    if (fast) {
      await c.writeValueWithoutResponse!(part)
      await wait(20) // cheap printers drop data when flooded
    } else if (c.writeValueWithResponse) {
      await c.writeValueWithResponse(part)
    } else {
      await c.writeValue(part)
    }
  }
}
