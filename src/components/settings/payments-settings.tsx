"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, Copy, CreditCard, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { SettingsPanelHead } from "./settings-panel-head";
import { PaymentOptionsCard } from "./payment-options-card";

type Provider = "paystack" | "ziina";

const PROVIDERS: { id: Provider; name: string; blurb: string; currencies: readonly string[] }[] = [
  { id: "paystack", name: "Paystack", blurb: "paystackBlurb", currencies: ["GHS", "NGN", "USD", "ZAR", "KES", "XOF"] },
  { id: "ziina", name: "Ziina", blurb: "ziinaBlurb", currencies: ["AED", "USD", "EUR", "GBP", "SAR", "QAR", "INR"] },
];

interface PaymentConfig {
  configured: boolean;
  provider?: Provider;
  currency?: string;
  is_active?: boolean;
  test_mode?: boolean;
  webhook?: boolean;
}

/**
 * Settings, Payments. The business connects ONE gateway: Paystack (secret
 * key) or Ziina (access token). The key is stored encrypted and never sent
 * back to the browser. Admins edit; everyone else sees whether payments are on.
 */
export function PaymentsSettings() {
  const t = useTranslations("Settings.payments");
  const { canEditSettings } = useAuth();
  const [config, setConfig] = useState<PaymentConfig | null>(null);
  const [provider, setProvider] = useState<Provider>("paystack");
  const [secretKey, setSecretKey] = useState("");
  const [currency, setCurrency] = useState("GHS");
  const [testMode, setTestMode] = useState(false);
  const [ziinaWebhook, setZiinaWebhook] = useState(true);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [copied, setCopied] = useState(false);

  const webhookUrl = typeof window !== "undefined" ? `${window.location.origin}/api/payments/paystack/webhook` : "";

  const load = useCallback(async () => {
    let data: PaymentConfig = { configured: false };
    try {
      const res = await fetch("/api/payments/config", { cache: "no-store" });
      if (res.ok) data = await res.json();
    } catch (err) {
      console.error("[PaymentsSettings] load error:", err);
    } finally {
      setConfig(data);
      if (data.provider) setProvider(data.provider);
      if (data.currency) setCurrency(data.currency);
      setTestMode(!!data.test_mode);
      if (data.provider === "ziina") setZiinaWebhook(!!data.webhook);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const configured = !!config?.configured;
  const current = PROVIDERS.find((p) => p.id === provider)!;
  const sameProvider = configured && config?.provider === provider;
  const savedName = PROVIDERS.find((p) => p.id === config?.provider)?.name ?? "";

  function pickProvider(p: Provider) {
    setProvider(p);
    const list = PROVIDERS.find((x) => x.id === p)!.currencies;
    if (!list.includes(currency)) setCurrency(p === config?.provider && config.currency ? config.currency : list[0]);
  }

  async function save() {
    setSaving(true);
    const res = await fetch("/api/payments/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider,
        secret_key: secretKey,
        currency,
        is_active: true,
        test_mode: provider === "ziina" && testMode,
        ...(provider === "ziina" ? { ziina_webhook: ziinaWebhook } : {}),
      }),
    });
    const body = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      toast.error(body.error || t("saveFailed"));
      return;
    }
    setSecretKey("");
    if (body.warning) toast.warning(body.warning);
    else toast.success(t("saved"));
    void load();
  }

  async function remove() {
    if (!window.confirm(t("removeConfirm", { provider: savedName }))) return;
    setRemoving(true);
    const res = await fetch("/api/payments/config", { method: "DELETE" });
    setRemoving(false);
    if (!res.ok) {
      toast.error(t("saveFailed"));
      return;
    }
    toast.success(t("removed", { provider: savedName }));
    void load();
  }

  async function copyWebhook() {
    await navigator.clipboard.writeText(webhookUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const dirty =
    secretKey.trim() !== "" ||
    (sameProvider &&
      (currency !== config?.currency ||
        (provider === "ziina" && (testMode !== !!config?.test_mode || ziinaWebhook !== !!config?.webhook))));

  return (
    <section className="max-w-2xl animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={t("title")} description={t("description")} />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-foreground">
            <CreditCard className="size-4 text-primary" />
            {t("gateway")}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {config === null ? (
              <Loader2 className="size-4 animate-spin" />
            ) : configured ? (
              <>
                {t("statusOn", { provider: savedName, currency: config.currency ?? currency })}
                {config.test_mode && (
                  <span className="ml-2 rounded-full border border-status-warning/40 bg-status-warning/10 px-2 py-0.5 text-[11px] font-semibold text-status-warning">
                    {t("testBadge")}
                  </span>
                )}
              </>
            ) : (
              t("statusOff")
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {canEditSettings ? (
            <>
              <fieldset className="grid gap-2 sm:grid-cols-2">
                <legend className="sr-only">{t("gateway")}</legend>
                {PROVIDERS.map((p) => (
                  <label
                    key={p.id}
                    className={cn(
                      "flex cursor-pointer gap-3 rounded-lg border p-3 transition-colors",
                      provider === p.id ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                    )}
                  >
                    <input
                      type="radio"
                      name="gateway"
                      className="mt-1 accent-primary"
                      checked={provider === p.id}
                      onChange={() => pickProvider(p.id)}
                    />
                    <span>
                      <span className="block text-sm font-medium text-foreground">{p.name}</span>
                      <span className="block text-xs text-muted-foreground">{t(p.blurb)}</span>
                    </span>
                  </label>
                ))}
              </fieldset>

              {configured && !sameProvider && (
                <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                  {t("switchNote", { provider: savedName })}
                </p>
              )}

              <div className="grid gap-2">
                <Label htmlFor="gateway-secret" className="text-muted-foreground">
                  {provider === "ziina" ? t("ziinaToken") : t("secretKey")}
                </Label>
                <Input
                  id="gateway-secret"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={secretKey}
                  onChange={(e) => setSecretKey(e.target.value)}
                  placeholder={sameProvider ? t("secretKeyKeep") : provider === "ziina" ? "" : "sk_live_…"}
                  className="font-mono"
                />
                <p className="text-xs text-muted-foreground">
                  {provider === "ziina" ? t("ziinaTokenHint") : t("secretKeyHint")}
                </p>
              </div>

              <div className="grid gap-2 sm:max-w-xs">
                <Label htmlFor="gateway-currency" className="text-muted-foreground">
                  {t("currency")}
                </Label>
                <select
                  id="gateway-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                >
                  {current.currencies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                {provider === "ziina" && <p className="text-xs text-muted-foreground">{t("ziinaCurrencyHint")}</p>}
              </div>

              {provider === "ziina" && (
                <div className="space-y-2">
                  <label className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
                    <span>
                      <span className="block text-sm font-medium text-foreground">{t("testMode")}</span>
                      <span className="block text-xs text-muted-foreground">{t("testModeHint")}</span>
                    </span>
                    <Switch checked={testMode} onCheckedChange={setTestMode} />
                  </label>
                  <label className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
                    <span>
                      <span className="block text-sm font-medium text-foreground">{t("ziinaWebhook")}</span>
                      <span className="block text-xs text-muted-foreground">{t("ziinaWebhookHint")}</span>
                    </span>
                    <Switch checked={ziinaWebhook} onCheckedChange={setZiinaWebhook} />
                  </label>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <Button onClick={save} disabled={saving || !dirty}>
                  {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                  {saving ? t("checking", { provider: current.name }) : t("save")}
                </Button>
                {configured && (
                  <Button variant="outline" onClick={remove} disabled={removing}>
                    {t("remove")}
                  </Button>
                )}
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t("adminOnlyHint")}</p>
          )}

          <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
            <p className="font-medium text-foreground">{t("howTitle")}</p>
            <p className="mt-1 text-muted-foreground">{t("howBody")}</p>
            {provider === "paystack" && (
              <>
                <p className="mt-3 font-medium text-foreground">{t("webhookTitle")}</p>
                <p className="mt-1 text-muted-foreground">{t("webhookBody")}</p>
                <div className="mt-2 flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded bg-background px-2 py-1 text-xs">{webhookUrl}</code>
                  <Button size="sm" variant="ghost" onClick={copyWebhook} aria-label={t("copy")}>
                    {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                  </Button>
                </div>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      <PaymentOptionsCard />
    </section>
  );
}
