"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { useCan } from "@/hooks/use-can";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMinor } from "@/lib/payments/format";
import { send, type Service } from "@/components/bookings/shared";

/** WhatsApp shows 10 rows in a list; past that the chat adds a "More services" row. */
const SHOWN_AT_ONCE = 10;

export default function ServicesPage() {
  const t = useTranslations("Bookings.services");
  const canEdit = useCan("edit-settings");
  const [services, setServices] = useState<Service[] | null>(null);
  const [currency, setCurrency] = useState("USD");
  const [editing, setEditing] = useState<Partial<Service> | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/bookings/services", { cache: "no-store" });
    if (!res.ok) {
      toast.error(t("loadError"));
      setServices((s) => s ?? []);
      return;
    }
    setServices(((await res.json()) as { data: Service[] }).data);
  }, [t]);

  useEffect(() => {
    void load();
    let alive = true;
    fetch("/api/bookings/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => alive && j && setCurrency(j.data.currency))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [load]);

  async function toggle(s: Service, active: boolean) {
    setServices((list) => list?.map((x) => (x.id === s.id ? { ...x, is_active: active } : x)) ?? null);
    try {
      await send(`/api/bookings/services/${s.id}`, "PATCH", { is_active: active });
    } catch (e) {
      toast.error((e as Error).message);
      await load();
    }
  }

  async function remove(s: Service) {
    if (!window.confirm(t("deleteConfirm", { name: s.name }))) return;
    setDeleting(s.id);
    try {
      await send(`/api/bookings/services/${s.id}`, "DELETE");
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDeleting(null);
    }
  }

  if (!services) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const price = (s: Service) =>
    s.price_minor === null ? t("noPrice") : s.price_minor === 0 ? t("free") : formatMinor(s.price_minor, currency);

  return (
    <div className="space-y-6 p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("description")}</p>
        </div>
        {canEdit && (
          <Button onClick={() => setEditing({})}>
            <Plus className="h-4 w-4" />
            {t("add")}
          </Button>
        )}
      </header>

      {services.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">{t("empty")}</div>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {services.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-4 p-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground">{s.name}</p>
                <p className="text-sm text-muted-foreground">
                  {t("minutes", { minutes: s.duration_minutes })}, {price(s)}
                </p>
                {s.description && <p className="mt-1 text-sm text-muted-foreground">{s.description}</p>}
              </div>
              <Switch
                checked={s.is_active}
                disabled={!canEdit}
                onCheckedChange={(v) => toggle(s, v)}
                aria-label={t("offerService", { name: s.name })}
              />
              {canEdit && (
                <>
                  <Button variant="ghost" size="icon" aria-label={t("edit", { name: s.name })} onClick={() => setEditing(s)}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("delete", { name: s.name })}
                    disabled={deleting === s.id}
                    onClick={() => remove(s)}
                  >
                    {deleting === s.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {services.filter((s) => s.is_active).length > SHOWN_AT_ONCE && <p className="text-xs text-muted-foreground">{t("manyHint")}</p>}

      {editing && <ServiceDialog value={editing} currency={currency} onClose={() => setEditing(null)} onSaved={load} />}
    </div>
  );
}

function ServiceDialog({
  value,
  currency,
  onClose,
  onSaved,
}: {
  value: Partial<Service>;
  currency: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("Bookings.services");
  const [name, setName] = useState(value.name ?? "");
  const [description, setDescription] = useState(value.description ?? "");
  const [minutes, setMinutes] = useState(String(value.duration_minutes ?? 30));
  const [price, setPrice] = useState(
    value.price_minor === null || value.price_minor === undefined ? "" : (value.price_minor / 100).toFixed(2).replace(/\.00$/, ""),
  );
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const body = { name, description, duration_minutes: minutes, price };
      if (value.id) await send(`/api/bookings/services/${value.id}`, "PATCH", body);
      else await send("/api/bookings/services", "POST", { ...body, is_active: true });
      await onSaved();
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="bg-popover text-popover-foreground sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{value.id ? t("editTitle") : t("newTitle")}</DialogTitle>
          <DialogDescription>{t("dialogHint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="svc-name">{t("name")}</Label>
            <Input id="svc-name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("namePlaceholder")} />
            <p className="text-xs text-muted-foreground">{t("nameHint")}</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="svc-min">{t("length")}</Label>
              <Input id="svc-min" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="svc-price">{t("price", { currency })}</Label>
              <Input id="svc-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={t("pricePlaceholder")} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="svc-desc">{t("descriptionLabel")}</Label>
            <Input id="svc-desc" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t("cancel")}
          </Button>
          <Button onClick={save} disabled={saving || !name.trim()}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
