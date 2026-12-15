"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useFormatter, useTranslations } from "next-intl";
import { CreditCard, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatMinor } from "@/lib/payments/format";
import { cn } from "@/lib/utils";
import type { SubscriptionState } from "@/lib/platform/subscription-status";

export interface SubscriptionInfo {
  enabled: boolean;
  state: SubscriptionState;
  ends_at: string | null;
  grace_ends_at: string | null;
  days_left: number | null;
  auto_renew: boolean;
  price: { amount_minor: number; currency: string } | null;
  card: { last4: string | null; brand: string | null; exp_month: string | null; exp_year: string | null } | null;
  payments: {
    id: string;
    kind: string;
    amount_minor: number;
    currency: string;
    status: string;
    period_start: string | null;
    period_end: string | null;
    failure: string | null;
    created_at: string;
  }[];
}

/**
 * The plan for self-signup businesses: trial or paid-until date, the
 * saved card (last four digits only), subscribe and renewal controls,
 * and recent payments.
 */
export function SubscriptionPanel({ sub, onChange }: { sub: SubscriptionInfo; onChange: (s: SubscriptionInfo) => void }) {
  const t = useTranslations("Settings.billing.subscription");
  const format = useFormatter();
  const [busy, setBusy] = useState<"pay" | "renew" | null>(null);
  const day = (iso: string | null) =>
    iso ? format.dateTime(new Date(iso), { day: "numeric", month: "long", year: "numeric" }) : "";
  const price = sub.price ? formatMinor(sub.price.amount_minor, sub.price.currency) : "";

  async function subscribe() {
    setBusy("pay");
    try {
      const res = await fetch("/api/billing/subscription", { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.data?.url) {
        toast.error(json.error ?? t("payError"));
        setBusy(null);
        return;
      }
      window.location.assign(json.data.url);
    } catch {
      toast.error(t("payError"));
      setBusy(null);
    }
  }

  async function setRenew(on: boolean) {
    setBusy("renew");
    try {
      const res = await fetch("/api/billing/subscription", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ auto_renew: on }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? t("saveError"));
      onChange(json.data);
      toast.success(on ? t("renewOn") : t("renewOff", { date: day(sub.ends_at) }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const headline =
    sub.state === "trialing"
      ? t("trialing", { days: sub.days_left ?? 0, date: day(sub.ends_at) })
      : sub.state === "active"
        ? sub.auto_renew && sub.card
          ? t("activeRenews", { date: day(sub.ends_at) })
          : t("activeEnds", { date: day(sub.ends_at) })
        : sub.state === "grace"
          ? t("grace", { date: day(sub.grace_ends_at) })
          : t("lapsed");
  const bad = sub.state === "grace" || sub.state === "lapsed";
  const canSubscribe = sub.state !== "active" || !sub.card;

  return (
    <section className="mb-6 space-y-4 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-foreground">{t("planName")}</p>
          <p className="text-sm text-muted-foreground">{t("price", { price })}</p>
        </div>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-medium",
            bad ? "bg-status-critical/15 text-foreground" : sub.state === "active" ? "bg-status-good/15 text-status-good" : "bg-muted text-foreground",
          )}
        >
          {t(`state.${sub.state}`)}
        </span>
      </div>

      <p className="text-sm text-foreground">{headline}</p>

      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <CreditCard className="h-4 w-4" aria-hidden="true" />
        {sub.card?.last4
          ? t("card", {
              brand: sub.card.brand ? sub.card.brand.charAt(0).toUpperCase() + sub.card.brand.slice(1) : t("cardGeneric"),
              last4: sub.card.last4,
              exp: sub.card.exp_month && sub.card.exp_year ? `${sub.card.exp_month.padStart(2, "0")}/${sub.card.exp_year.slice(-2)}` : "",
            })
          : t("noCard")}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {canSubscribe && (
          <Button size="sm" onClick={subscribe} disabled={busy !== null}>
            {busy === "pay" && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("subscribe", { price })}
          </Button>
        )}
        {sub.state === "active" && sub.card && (
          <Button size="sm" variant="outline" onClick={() => setRenew(!sub.auto_renew)} disabled={busy !== null}>
            {busy === "renew" && <Loader2 className="h-4 w-4 animate-spin" />}
            {sub.auto_renew ? t("stopRenew") : t("startRenew")}
          </Button>
        )}
      </div>
      {canSubscribe && <p className="text-xs text-muted-foreground">{sub.state === "trialing" ? t("trialNote", { date: day(sub.ends_at) }) : t("payNote")}</p>}

      {sub.payments.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-medium text-muted-foreground">{t("history")}</p>
          <ul className="divide-y divide-border rounded-md border border-border text-sm">
            {sub.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                <span className="min-w-32 flex-1 text-foreground">
                  {p.period_start && p.period_end
                    ? t("period", { from: day(p.period_start), to: day(p.period_end) })
                    : day(p.created_at)}
                </span>
                <span className="tabular-nums text-foreground">{formatMinor(p.amount_minor, p.currency)}</span>
                <span className={cn("text-xs", p.status === "failed" ? "text-status-critical" : "text-muted-foreground")}>
                  {t(`payment.${p.status === "paid" || p.status === "failed" ? p.status : "pending"}`)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
