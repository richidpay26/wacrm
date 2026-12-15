import type { BusinessType } from "@/lib/platform/presets";
import type { SubscriptionStatus } from "@/lib/platform/subscription-status";
export interface CommissionLine {
  currency: string;
  orders: number;
  base_minor: number;
  amount_minor: number;
}

export interface Business {
  id: string;
  name: string;
  created_at: string;
  owner_email: string;
  owner_name: string;
  members: number;
  business_type: BusinessType;
  commission_bps: number;
  managed: boolean;
  whatsapp: "connected" | "disconnected" | "none";
  ordering_enabled: boolean;
  timezone: string;
  month: string;
  month_lines: CommissionLine[];
  unpaid: { count: number; by_currency: Record<string, number> };
  subscription?: SubscriptionStatus | null;
}

export interface Invoice {
  id: string;
  account_id: string;
  number: string;
  period: string;
  currency: string;
  orders_count: number;
  base_minor: number;
  rate_bps: number;
  amount_minor: number;
  status: "open" | "paid" | "void";
  due_on: string;
  paid_at: string | null;
  paid_method: "paystack" | "manual" | null;
  paid_note: string | null;
  pay_online?: boolean;
}

export const percent = (bps: number) => String(Number((bps / 100).toFixed(2)));

export const monthName = (ym: string) =>
  new Date(`${ym.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

export const shortDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
