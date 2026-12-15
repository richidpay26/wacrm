import { beforeEach, describe, expect, it } from 'vitest'
import { readAlertSettings, saveAlertSettings } from './alert-sound'

// A minimal window with localStorage: the module only reads and writes there.
const store = new Map<string, string>()
const localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  clear: () => store.clear(),
}
Object.assign(globalThis, { window: { localStorage } })

describe('order alert settings', () => {
  beforeEach(() => localStorage.clear())

  it('defaults to off, bell, loud, ringing until accepted', () => {
    expect(readAlertSettings()).toEqual({ on: false, tone: 'bell', volume: 'loud', repeat: true })
  })

  it('keeps sound on for devices that had the old on/off switch on', () => {
    localStorage.setItem('orders-board-sound', 'on')
    expect(readAlertSettings()).toMatchObject({ on: true, repeat: true })
  })

  it('saves the choice and ignores unknown values', () => {
    saveAlertSettings({ on: true, tone: 'alarm', volume: 'max', repeat: false })
    expect(readAlertSettings()).toEqual({ on: true, tone: 'alarm', volume: 'max', repeat: false })
    localStorage.setItem('orders-board-alert', JSON.stringify({ on: true, tone: 'siren', volume: 11 }))
    expect(readAlertSettings()).toEqual({ on: true, tone: 'bell', volume: 'loud', repeat: true })
  })
})
