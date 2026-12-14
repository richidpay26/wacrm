"use client";

import { useCallback, useEffect, useState } from "react";
import type { Summary, Period } from "@/lib/ordering/reports";

export type PeriodKey = "today" | "yesterday" | "7d" | "30d" | "month";

export interface Report {
  period: Period;
  timezone: string;
  currency: string;
  truncated: boolean;
  summary: Summary;
  previous: { period: Period; totals: Summary["totals"] };
  cash_held: { rider_id: string; orders: number; cash_minor: number }[];
  riders: { id: string; name: string; is_active: boolean; on_duty: boolean }[];
  expenses: {
    items: { id: string; spent_on: string; category: string; description: string; amount_minor: number; currency: string }[];
    total_minor: number;
  };
}

/** Loads /api/ordering/reports for a period; `reload` after a change. */
export function useReport(period: PeriodKey, month?: string) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  // When the shown figures were asked for: a cash handover covers deliveries up to here.
  const [loadedAt, setLoadedAt] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    const askedAt = new Date().toISOString();
    try {
      const qs = new URLSearchParams({ period });
      if (month) qs.set("month", month);
      const res = await fetch(`/api/ordering/reports?${qs}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as { data: Report };
      setReport(json.data);
      setLoadedAt(askedAt);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [period, month]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { report, error, loading, reload, loadedAt };
}

/** "2026-12" plus n months. */
export function shiftMonth(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/** A local day "2026-12-14" as a Date at noon UTC, safe to format in any zone. */
export function dayAsDate(ymd: string): Date {
  return new Date(`${ymd}T12:00:00Z`);
}
