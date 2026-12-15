export interface Service {
  id: string;
  name: string;
  description: string;
  duration_minutes: number;
  price_minor: number | null;
  is_active: boolean;
  sort_order: number;
}

export type BookingStatus = "pending" | "confirmed" | "cancelled" | "completed" | "no_show" | "awaiting_deposit" | "expired";

export interface Booking {
  id: string;
  booking_number: number;
  contact_id: string | null;
  conversation_id: string | null;
  service_id: string | null;
  service_name: string;
  duration_minutes: number;
  starts_at: string;
  ends_at: string;
  status: BookingStatus;
  customer_name: string;
  customer_phone: string;
  note: string;
  source: "whatsapp" | "staff";
  cancelled_by: "customer" | "staff" | null;
  reminder_status: "sent" | "skipped" | "failed" | null;
  deposit_minor: number;
  deposit_paid_at: string | null;
  deposit_method: "card" | "transfer" | null;
  payment_request_id: string | null;
  hold_expires_at: string | null;
  staff_id: string | null;
  staff_name: string;
}

export interface Staff {
  id: string;
  name: string;
  work_days: string[];
  service_ids: string[];
  is_active: boolean;
  sort_order: number;
}

export async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Request failed");
  return json;
}

/** "2026-12-14" plus n days. */
export function shiftDay(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function todayIn(tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function clockIn(iso: string, tz: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  } catch {
    return iso.slice(11, 16);
  }
}

export function longDay(ymd: string, locale: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d, 12)),
  );
}
