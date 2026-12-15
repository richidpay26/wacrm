"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useAccountPlan } from "@/hooks/use-account-plan";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { formatMinor } from "@/lib/payments/format";

const KINDS = ["restaurant", "shop", "pharmacy", "appointments", "crm"] as const;
type Kind = (typeof KINDS)[number];
const CURRENCIES = ["USD", "GHS", "NGN", "KES", "ZAR", "XOF", "EUR", "GBP", "AED", "CAD"];
const SELECT = "h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm";

function zones(current: string): string[] {
  try {
    const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
    return [...new Set([current, "UTC", ...all])];
  } catch {
    return [current, "UTC"];
  }
}

export default function WelcomePage() {
  const t = useTranslations("Welcome");
  const { account } = useAuth();
  const plan = useAccountPlan();
  const browserTz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Kind | null>(null);
  const [currency, setCurrency] = useState("USD");
  const [timezone, setTimezone] = useState(browserTz);
  const [fee, setFee] = useState<string | null>(null);
  const [trial, setTrial] = useState<{ days: number; amount_minor: number; currency: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<Kind | null>(null);
  const tzList = useMemo(() => zones(browserTz), [browserTz]);
  const shownName = name || (account?.name ?? "");

  useEffect(() => {
    let alive = true;
    fetch("/api/onboarding", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive || !j) return;
        setFee(j.data.commission_percent);
        setTrial(j.data.trial ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  async function save() {
    if (!kind) return;
    setSaving(true);
    try {
      const res = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ business_name: shownName, business_type: kind, currency, timezone }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? t("saveError"));
      try {
        // The menus read the plan from this cache; drop it so they switch now.
        for (const k of Object.keys(window.sessionStorage)) if (k.startsWith("wacrm:plan:")) window.sessionStorage.removeItem(k);
      } catch {
        /* private mode */
      }
      setDone(kind);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (done) return <NextSteps kind={done} />;

  if (plan && !plan.needs_setup) {
    return (
      <div className="mx-auto max-w-xl space-y-4 py-10">
        <h1 className="text-2xl font-semibold text-foreground">{t("alreadyTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("alreadyBody")}</p>
        {/* A full load on purpose: the menus re-read the new plan. */}
        {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination */}
        <Button onClick={() => window.location.assign("/dashboard")}>{t("toDashboard")}</Button>
      </div>
    );
  }

  const ordersFee = fee && kind && kind !== "crm" && kind !== "appointments";
  return (
    <div className="mx-auto max-w-2xl space-y-8 py-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("intro")}</p>
      </header>

      <div className="space-y-1.5">
        <Label htmlFor="w-name">{t("businessName")}</Label>
        <Input id="w-name" maxLength={60} value={shownName} onChange={(e) => setName(e.target.value)} />
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-foreground">{t("kindQuestion")}</legend>
        <div role="radiogroup" className="grid gap-3 sm:grid-cols-2">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => setKind(k)}
              className={cn(
                "rounded-lg border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                kind === k ? "border-primary bg-primary/5" : "border-border hover:border-foreground/30",
              )}
            >
              <span className="block font-medium text-foreground">{t(`kinds.${k}.label`)}</span>
              <span className="mt-1 block text-sm text-muted-foreground">{t(`kinds.${k}.description`)}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="w-cur">{t("currency")}</Label>
          <select id="w-cur" className={SELECT} value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">{t("currencyHint")}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="w-tz">{t("timezone")}</Label>
          <select id="w-tz" className={SELECT} value={timezone} onChange={(e) => setTimezone(e.target.value)}>
            {tzList.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </div>
      </div>

      {trial && (
        <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-foreground">
          {t("trial", { days: trial.days, price: formatMinor(trial.amount_minor, trial.currency) })}
        </p>
      )}
      {ordersFee && <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-foreground">{t("fee", { percent: fee })}</p>}

      <Button onClick={save} disabled={saving || !kind || !shownName.trim()}>
        {saving && <Loader2 className="h-4 w-4 animate-spin" />}
        {t("save")}
      </Button>
    </div>
  );
}

function NextSteps({ kind }: { kind: Kind }) {
  const t = useTranslations("Welcome");
  const steps: { href: string; key: string }[] = [{ href: "/settings?tab=whatsapp", key: "connect" }];
  if (kind === "appointments") {
    steps.push({ href: "/bookings/services", key: "services" }, { href: "/bookings/settings", key: "turnOnBookings" });
  } else if (kind === "crm") {
    steps.push({ href: "/contacts", key: "contacts" });
  } else {
    steps.push({ href: "/orders/menu", key: kind === "restaurant" ? "menu" : "products" }, { href: "/orders", key: "turnOnOrdering" });
  }
  steps.push({ href: "/settings?tab=payments", key: "payments" });
  return (
    <div className="mx-auto max-w-xl space-y-6 py-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-foreground">{t("doneTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("doneIntro")}</p>
      </header>
      <ol className="space-y-3">
        {steps.map((s, i) => (
          <li key={s.key} className="flex gap-3 rounded-lg border border-border p-4">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums text-foreground">
              {i + 1}
            </span>
            <div className="min-w-0 space-y-1">
              <a href={s.href} className="font-medium text-primary hover:underline">
                {t(`steps.${s.key}.title`)}
              </a>
              <p className="text-sm text-muted-foreground">{t(`steps.${s.key}.body`)}</p>
            </div>
          </li>
        ))}
      </ol>
      {/* A full load on purpose: the menus re-read the new plan. */}
      {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination */}
      <Button onClick={() => window.location.assign("/dashboard")}>{t("toDashboard")}</Button>
    </div>
  );
}
