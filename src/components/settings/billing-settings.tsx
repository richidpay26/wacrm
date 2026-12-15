"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useFormatter, useTranslations } from "next-intl";
import { Loader2, Receipt } from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { formatMinor } from "@/lib/payments/format";
import { cn } from "@/lib/utils";
import { SettingsPanelHead } from "./settings-panel-head";
import { SubscriptionPanel, type SubscriptionInfo } from "./subscription-panel";

interface Invoice {
  id: string;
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
  pay_online: boolean;
}

interface Billing {
  commission_bps: number | null;
  instructions: string;
  invoices: Invoice[];
}

const percent = (bps: number) => String(Number((bps / 100).toFixed(2)));

/**
 * Settings, Billing: the platform's monthly commission invoices for this
 * business, with a Pay button where online payment is available.
 * Admins only; the API refuses everyone else.
 */
export function BillingSettings() {
  const t = useTranslations("Settings.billing");
  const format = useFormatter();
  const { canEditSettings } = useAuth();
  const [billing, setBilling] = useState<Billing | null>(null);
  const [failed, setFailed] = useState(false);
  const [paying, setPaying] = useState<string | null>(null);
  const [sub, setSub] = useState<SubscriptionInfo | null>(null);

  useEffect(() => {
    if (!canEditSettings) return;
    let alive = true;
    fetch("/api/billing/subscription", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ data: SubscriptionInfo }>) : null))
      .then((json) => alive && json && setSub(json.data))
      .catch(() => undefined);
    fetch("/api/billing/invoices", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ data: Billing }>) : null))
      .then((json) => {
        if (!alive) return;
        if (json) setBilling(json.data);
        setFailed(!json);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [canEditSettings]);

  async function pay(inv: Invoice) {
    setPaying(inv.id);
    try {
      const res = await fetch(`/api/billing/invoices/${inv.id}/pay`, { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.data?.url) {
        toast.error(json.error ?? t("payError"));
        setPaying(null);
        return;
      }
      window.location.assign(json.data.url);
    } catch {
      toast.error(t("payError"));
      setPaying(null);
    }
  }

  const monthLabel = (period: string) =>
    format.dateTime(new Date(`${period}T12:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });
  const dayLabel = (d: string) =>
    format.dateTime(new Date(`${d.slice(0, 10)}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  const open = billing?.invoices.filter((i) => i.status === "open") ?? [];
  const needsInstructions = open.some((i) => !i.pay_online);

  return (
    <div>
      <SettingsPanelHead
        title={t("title")}
        description={
          billing?.commission_bps != null && billing.commission_bps > 0
            ? t("descriptionRate", { rate: percent(billing.commission_bps) })
            : sub?.enabled
              ? t("descriptionSubscription")
              : t("description")
        }
      />

      {!canEditSettings ? (
        <p className="text-sm text-muted-foreground">{t("adminsOnly")}</p>
      ) : failed ? (
        <p className="text-sm text-muted-foreground">{t("loadError")}</p>
      ) : !billing ? (
        <div className="flex h-32 items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : billing.invoices.length === 0 ? (
        sub?.enabled ? (
          <SubscriptionPanel sub={sub} onChange={setSub} />
        ) : (
        <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          <Receipt className="mx-auto mb-2 h-6 w-6" />
          {t("empty")}
        </div>
        )
      ) : (
        <div className="space-y-4">
          {sub?.enabled && <SubscriptionPanel sub={sub} onChange={setSub} />}
          {needsInstructions && billing.instructions && (
            <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm">
              <p className="font-medium text-foreground">{t("howToPay")}</p>
              <p className="mt-1 whitespace-pre-line text-muted-foreground">{billing.instructions}</p>
            </div>
          )}
          <ul className="divide-y divide-border rounded-lg border border-border bg-card text-sm">
            {billing.invoices.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-40 flex-1">
                  <p className="font-medium text-foreground">{monthLabel(inv.period)}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("line", {
                      number: inv.number,
                      orders: inv.orders_count,
                      base: formatMinor(inv.base_minor, inv.currency),
                      rate: percent(inv.rate_bps),
                    })}
                  </p>
                </div>
                <span className="font-semibold tabular-nums text-foreground">{formatMinor(inv.amount_minor, inv.currency)}</span>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-xs font-medium",
                    inv.status === "paid" ? "bg-status-good/15 text-status-good" : "bg-status-warning/15 text-foreground",
                  )}
                >
                  {inv.status === "paid"
                    ? t("paidOn", { date: dayLabel(inv.paid_at ?? inv.due_on) })
                    : t("dueOn", { date: dayLabel(inv.due_on) })}
                </span>
                {inv.status === "open" && inv.pay_online && (
                  <Button size="sm" disabled={paying !== null} onClick={() => pay(inv)}>
                    {paying === inv.id && <Loader2 className="h-4 w-4 animate-spin" />}
                    {t("pay", { amount: formatMinor(inv.amount_minor, inv.currency) })}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
