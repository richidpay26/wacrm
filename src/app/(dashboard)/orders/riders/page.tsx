"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Bike, Loader2, Trash2 } from "lucide-react";

import { useCan } from "@/hooks/use-can";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { useReport } from "@/components/orders/report";
import { formatMinor } from "@/lib/payments/format";

interface Rider {
  id: string;
  name: string;
  phone: string;
  is_active: boolean;
  on_duty: boolean;
}

export default function RidersPage() {
  const t = useTranslations("Orders.riders");
  const canManage = useCan("edit-settings");
  const canAct = useCan("send-messages");
  const [riders, setRiders] = useState<Rider[] | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const { report: today } = useReport("today");
  const statFor = (id: string) => today?.summary.riders.find((s) => s.rider_id === id);
  const heldFor = (id: string) => today?.cash_held.find((h) => h.rider_id === id);

  const load = useCallback(async () => {
    const res = await fetch("/api/ordering/riders", { cache: "no-store" });
    if (!res.ok) {
      toast.error(t("loadError"));
      setRiders((r) => r ?? []);
      return;
    }
    const json = (await res.json()) as { data: Rider[] };
    setRiders(json.data);
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/ordering/riders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, phone }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? t("saveError"));
        return;
      }
      toast.success(t("added", { name: json.data.name }));
      setName("");
      setPhone("");
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function update(r: Rider, patch: Partial<Pick<Rider, "is_active" | "on_duty">>) {
    setBusy(r.id);
    try {
      const res = await fetch(`/api/ordering/riders/${r.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(json.error ?? t("saveError"));
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function remove(r: Rider) {
    if (!window.confirm(t("removeConfirm", { name: r.name }))) return;
    setBusy(r.id);
    try {
      const res = await fetch(`/api/ordering/riders/${r.id}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(json.error ?? t("saveError"));
      await load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <header>
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("description")}</p>
        </div>
      </header>

      <section aria-labelledby="how-h" className="rounded-lg border border-border bg-card p-4 text-sm">
        <h2 id="how-h" className="font-semibold text-foreground">{t("howTitle")}</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
          <li>{t("how1")}</li>
          <li>{t("how2")}</li>
          <li>{t("how3")}</li>
          <li>{t("how4")}</li>
        </ol>
      </section>

      {canManage && (
        <form onSubmit={add} className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="rider-name">{t("name")}</Label>
            <Input id="rider-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder={t("namePlaceholder")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rider-phone">{t("phone")}</Label>
            <Input
              id="rider-phone"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+971501234567"
            />
          </div>
          <Button type="submit" disabled={saving || !name.trim() || !phone.trim()}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("add")}
          </Button>
        </form>
      )}

      {riders === null ? (
        <div className="flex h-32 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : riders.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          <Bike className="mx-auto mb-2 h-6 w-6" />
          {t("empty")}
        </div>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {riders.map((r) => (
            <li key={r.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3", !r.is_active && "opacity-60")}>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground">{r.name}</p>
                <p className="text-sm tabular-nums text-muted-foreground">+{r.phone}</p>
                {today && (
                  <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                    {t("statsToday", { count: statFor(r.id)?.deliveries ?? 0 })}
                    {statFor(r.id)?.avg_delivery_minutes != null &&
                      `, ${t("statsAvg", { min: statFor(r.id)?.avg_delivery_minutes ?? 0 })}`}
                    {heldFor(r.id) && `, ${t("statsCash", { amount: formatMinor(heldFor(r.id)?.cash_minor ?? 0, today.currency) })}`}
                  </p>
                )}
              </div>
              {r.is_active && (
                <label className="flex items-center gap-2 text-sm">
                  <Switch
                    checked={r.on_duty}
                    disabled={!canAct || busy === r.id}
                    onCheckedChange={(v) => update(r, { on_duty: v })}
                    aria-label={t("onDutyAria", { name: r.name })}
                  />
                  <span className={r.on_duty ? "font-medium text-status-good" : "text-muted-foreground"}>
                    {r.on_duty ? t("onDuty") : t("offDuty")}
                  </span>
                </label>
              )}
              {canManage && (
                <div className="flex items-center gap-1">
                  <Button variant="outline" size="sm" disabled={busy === r.id} onClick={() => update(r, { is_active: !r.is_active })}>
                    {r.is_active ? t("pause") : t("resume")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy === r.id}
                    onClick={() => remove(r)}
                    aria-label={t("removeAria", { name: r.name })}
                    title={t("removeAria", { name: r.name })}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
