"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Landmark, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface Options {
  transfer_enabled: boolean;
  transfer_details: string;
  card_link_by_staff: boolean;
}

const MAX = 600;

/**
 * Settings, Payments: how customers pay in the WhatsApp chat beside the
 * card gateway. Bank transfer sends the saved details; the team marks it
 * paid. Card links go out from the team (default) or straight from the bot.
 */
export function PaymentOptionsCard() {
  const t = useTranslations("Settings.payments.options");
  const { canEditSettings } = useAuth();
  const [saved, setSaved] = useState<Options | null>(null);
  const [form, setForm] = useState<Options>({ transfer_enabled: false, transfer_details: "", card_link_by_staff: true });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/payments/options", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive || !j?.data) return;
        setSaved(j.data);
        setForm(j.data);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const dirty =
    !!saved &&
    (form.transfer_enabled !== saved.transfer_enabled ||
      form.transfer_details.trim() !== saved.transfer_details ||
      form.card_link_by_staff !== saved.card_link_by_staff);
  const missingDetails = form.transfer_enabled && !form.transfer_details.trim();

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/payments/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || t("saveFailed"));
        return;
      }
      setSaved(body.data);
      setForm(body.data);
      toast.success(t("saved"));
    } finally {
      setSaving(false);
    }
  }

  if (!saved) {
    return (
      <Card className="mt-6">
        <CardContent className="flex h-24 items-center justify-center">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Landmark className="size-4 text-primary" />
          {t("title")}
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
          <span>
            <span className="block text-sm font-medium text-foreground">{t("transfer")}</span>
            <span className="block text-xs text-muted-foreground">{t("transferHint")}</span>
          </span>
          <Switch
            checked={form.transfer_enabled}
            disabled={!canEditSettings}
            onCheckedChange={(v) => setForm((f) => ({ ...f, transfer_enabled: v }))}
          />
        </label>

        <div className="space-y-1.5">
          <Label htmlFor="transfer-details">{t("details")}</Label>
          <Textarea
            id="transfer-details"
            rows={4}
            maxLength={MAX}
            disabled={!canEditSettings}
            value={form.transfer_details}
            placeholder={t("detailsPlaceholder")}
            onChange={(e) => setForm((f) => ({ ...f, transfer_details: e.target.value }))}
            aria-invalid={missingDetails || undefined}
          />
          <p className={missingDetails ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
            {missingDetails ? t("detailsMissing") : t("detailsHint", { count: MAX - form.transfer_details.length })}
          </p>
        </div>

        <label className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
          <span>
            <span className="block text-sm font-medium text-foreground">{t("staffLinks")}</span>
            <span className="block text-xs text-muted-foreground">
              {form.card_link_by_staff ? t("staffLinksOn") : t("staffLinksOff")}
            </span>
          </span>
          <Switch
            checked={form.card_link_by_staff}
            disabled={!canEditSettings}
            onCheckedChange={(v) => setForm((f) => ({ ...f, card_link_by_staff: v }))}
          />
        </label>

        {canEditSettings ? (
          <Button onClick={save} disabled={saving || !dirty || missingDetails}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            {t("save")}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">{t("adminOnly")}</p>
        )}
      </CardContent>
    </Card>
  );
}
