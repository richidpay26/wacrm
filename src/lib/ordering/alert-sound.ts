/**
 * The orders board's new-order alert. Sounds are made with Web Audio, so
 * there are no audio files to load or license.
 *
 * Browsers only let a page make sound after someone has tapped it, so the
 * audio is unlocked on the first tap (and on the Sound menu's buttons), and
 * the board shows a "tap to turn sound on" strip until then. The choice is
 * per device: the kitchen tablet can ring loud while a laptop stays quiet.
 */

export type AlertTone = 'chime' | 'bell' | 'ring' | 'alarm'
export type AlertVolume = 'normal' | 'loud' | 'max'

export interface AlertSettings {
  on: boolean
  tone: AlertTone
  volume: AlertVolume
  /** Keep ringing while any order is waiting in New. */
  repeat: boolean
}

export const ALERT_TONES: AlertTone[] = ['bell', 'ring', 'alarm', 'chime']
export const ALERT_VOLUMES: AlertVolume[] = ['normal', 'loud', 'max']
/** Seconds between rings while an order waits. */
export const RING_EVERY_S = 5

const KEY = 'orders-board-alert'
const OLD_KEY = 'orders-board-sound'
const DEFAULTS: AlertSettings = { on: false, tone: 'bell', volume: 'loud', repeat: true }
const GAIN: Record<AlertVolume, number> = { normal: 0.35, loud: 0.75, max: 1 }

export function readAlertSettings(): AlertSettings {
  if (typeof window === 'undefined') return { ...DEFAULTS }
  try {
    const raw = window.localStorage.getItem(KEY)
    if (raw) {
      const v = JSON.parse(raw) as Partial<AlertSettings>
      return {
        on: v.on === true,
        tone: ALERT_TONES.includes(v.tone as AlertTone) ? (v.tone as AlertTone) : DEFAULTS.tone,
        volume: ALERT_VOLUMES.includes(v.volume as AlertVolume) ? (v.volume as AlertVolume) : DEFAULTS.volume,
        repeat: v.repeat !== false,
      }
    }
    // Before the menu there was only on/off.
    return { ...DEFAULTS, on: window.localStorage.getItem(OLD_KEY) === 'on' }
  } catch {
    return { ...DEFAULTS }
  }
}

export function saveAlertSettings(s: AlertSettings): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    // Private mode: the choice lasts for this visit only.
  }
}

// ------------------------------------------------------------------
// Audio
// ------------------------------------------------------------------

let ctx: AudioContext | null = null
let out: GainNode | null = null
const listeners = new Set<() => void>()

function context(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (ctx) return ctx
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  ctx = new Ctx()
  // A compressor lets "max" be loud without crackling.
  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -18
  comp.ratio.value = 8
  out = ctx.createGain()
  out.connect(comp).connect(ctx.destination)
  ctx.addEventListener('statechange', () => listeners.forEach((f) => f()))
  return ctx
}

/** True once the browser lets this page make sound. */
export function audioReady(): boolean {
  return ctx?.state === 'running'
}

export function onAudioChange(f: () => void): () => void {
  listeners.add(f)
  return () => listeners.delete(f)
}

/** Call from a tap. Safe to call often. */
export async function unlockAudio(): Promise<boolean> {
  const c = context()
  if (!c) return false
  if (c.state !== 'running') await c.resume().catch(() => undefined)
  return c.state === 'running'
}

function note(
  c: AudioContext,
  a: { at: number; freq: number; len: number; type?: OscillatorType; peak?: number; decay?: boolean; to?: number },
): void {
  const osc = c.createOscillator()
  const g = c.createGain()
  osc.type = a.type ?? 'sine'
  osc.frequency.setValueAtTime(a.freq, a.at)
  if (a.to) osc.frequency.linearRampToValueAtTime(a.to, a.at + a.len)
  const peak = a.peak ?? 1
  g.gain.setValueAtTime(0.0001, a.at)
  g.gain.exponentialRampToValueAtTime(peak, a.at + 0.01)
  if (a.decay) g.gain.exponentialRampToValueAtTime(0.0001, a.at + a.len)
  else {
    g.gain.setValueAtTime(peak, a.at + a.len - 0.03)
    g.gain.exponentialRampToValueAtTime(0.0001, a.at + a.len)
  }
  osc.connect(g).connect(out!)
  osc.start(a.at)
  osc.stop(a.at + a.len + 0.02)
}

/** One alert, about 1.5 seconds long. Nothing happens while audio is locked. */
export function playAlert(tone: AlertTone, volume: AlertVolume): void {
  const c = context()
  if (!c || !out || c.state !== 'running') return
  out.gain.setValueAtTime(GAIN[volume], c.currentTime)
  const t = c.currentTime + 0.02
  switch (tone) {
    case 'chime':
      note(c, { at: t, freq: 880, len: 0.5, peak: 0.6, decay: true })
      note(c, { at: t + 0.25, freq: 1320, len: 0.8, peak: 0.6, decay: true })
      break
    case 'bell':
      // A struck bell: a few partials, twice.
      for (const start of [t, t + 0.7]) {
        note(c, { at: start, freq: 830, len: 0.9, peak: 0.55, decay: true })
        note(c, { at: start, freq: 1245, len: 0.7, peak: 0.3, decay: true })
        note(c, { at: start, freq: 2240, len: 0.4, peak: 0.18, decay: true })
      }
      break
    case 'ring':
      // An old phone: two quick bursts of a warbling double tone.
      for (const start of [t, t + 0.5]) {
        for (let i = 0; i < 8; i++) {
          note(c, { at: start + i * 0.045, freq: i % 2 ? 1300 : 1100, len: 0.045, type: 'triangle', peak: 0.7 })
        }
      }
      break
    case 'alarm':
      // Hard to miss in a noisy kitchen: four rising square-wave beeps.
      for (let i = 0; i < 4; i++) {
        note(c, { at: t + i * 0.32, freq: 700, to: 1150, len: 0.22, type: 'square', peak: 0.45 })
      }
      break
  }
}

// ------------------------------------------------------------------
// Keep the screen on while the board is listening
// ------------------------------------------------------------------

type WakeLock = { release: () => Promise<void>; released?: boolean }
let lock: WakeLock | null = null

/** Asks the device not to sleep (supported on most phones and tablets). */
export async function keepScreenOn(on: boolean): Promise<void> {
  const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeLock> } }
  if (!on) {
    await lock?.release().catch(() => undefined)
    lock = null
    return
  }
  if (!nav.wakeLock || document.visibilityState !== 'visible' || (lock && !lock.released)) return
  lock = await nav.wakeLock.request('screen').catch(() => null)
}
