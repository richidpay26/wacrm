"use client";

import { useSyncExternalStore } from "react";
import { bluetoothSupported, connectedPrinterName, onPrinterChange } from "@/lib/ordering/bluetooth-printer";
import type { Paper } from "@/lib/ordering/escpos";

/** The Bluetooth printer connected in this tab, or null. Re-renders when it connects or drops. */
export function useBluetoothPrinter(): { supported: boolean; name: string | null } {
  const name = useSyncExternalStore(onPrinterChange, connectedPrinterName, () => null);
  const supported = useSyncExternalStore(onPrinterChange, bluetoothSupported, () => false);
  return { supported, name };
}

const PAPER_KEY = "orders-paper";
const AUTO_KEY = "orders-autoprint";

/** Paper width of this device's printer. Each device remembers its own. */
export function readPaper(): Paper {
  if (typeof window === "undefined") return "58";
  return window.localStorage.getItem(PAPER_KEY) === "80" ? "80" : "58";
}
export function savePaper(p: Paper) {
  window.localStorage.setItem(PAPER_KEY, p);
}

export function readAutoPrint(): boolean {
  return typeof window !== "undefined" && window.localStorage.getItem(AUTO_KEY) === "on";
}
export function saveAutoPrint(on: boolean) {
  window.localStorage.setItem(AUTO_KEY, on ? "on" : "off");
}
