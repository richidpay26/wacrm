"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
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
import { send, type Service, type Staff } from "@/components/bookings/shared";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

export default function StaffPage() {
  const t = useTranslations("Bookings.staff");
  const locale = useLocale();
  const canEdit = useCan("edit-settings");
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [editing, setEditing] = useState<Partial<Staff> | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const dayName = useCallback(
    (i: number) => new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 11, 14 + i))),
    [locale],
  );

  const load = useCallback(async () => {
    const res = await fetch("/api/bookings/staff", { cache: "no-store" });
    if (!res.ok) {
      toast.error(t("loadError"));
      setStaff((s) => s ?? []);
      return;
    }
    setStaff(((await res.json()) as { data: Staff[] }).data);
  }, [t]);

  useEffect(() => {
    void load();
    let alive = true;
    fetch("/api/bookings/services", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => alive && j && setServices(j.data as Service[]))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [load]);

  async function toggle(s: Staff, active: boolean) {
    setStaff((list) => list?.map((x) => (x.id === s.id ? { ...x, is_active: active } : x)) ?? null);
    try {
      await send(`/api/bookings/staff/${s.id}`, "PATCH", { is_active: active });
    } catch (e) {
      toast.error((e as Error).message);
      await load();
    }
  }

  async function remove(s: Staff) {
    if (!window.confirm(t("deleteConfirm", { name: s.name }))) return;
    setDeleting(s.id);
    try {
      await send(`/api/bookings/staff/${s.id}`, "DELETE");
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDeleting(null);
    }
  }

  if (!staff) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const daysText = (s: Staff) =>
    s.work_days.length === 7 ? t("everyDay") : DAYS.map((d, i) => (s.work_days.includes(d) ? dayName(i) : null)).filter(Boolean).join(", ");
  const servicesText = (s: Staff) => {
    if (!s.service_ids.length) return t("allServices");
    const names = services.filter((x) => s.service_ids.includes(x.id)).map((x) => x.name);
    return names.length ? names.join(", ") : t("allServices");
  };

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

      {staff.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">{t("empty")}</div>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {staff.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-4 p-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground">{s.name}</p>
                <p className="text-sm text-muted-foreground">{daysText(s)}</p>
                <p className="text-sm text-muted-foreground">{servicesText(s)}</p>
              </div>
              <Switch
                checked={s.is_active}
                disabled={!canEdit}
                onCheckedChange={(v) => toggle(s, v)}
                aria-label={t("takesBookings", { name: s.name })}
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

      {editing && (
        <StaffDialog value={editing} services={services} dayName={dayName} onClose={() => setEditing(null)} onSaved={load} />
      )}
    </div>
  );
}

function StaffDialog({
  value,
  services,
  dayName,
  onClose,
  onSaved,
}: {
  value: Partial<Staff>;
  services: Service[];
  dayName: (i: number) => string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("Bookings.staff");
  const [name, setName] = useState(value.name ?? "");
  const [days, setDays] = useState<string[]>(value.work_days ?? [...DAYS]);
  const [only, setOnly] = useState<string[]>(value.service_ids ?? []);
  const [saving, setSaving] = useState(false);
  const flip = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  async function save() {
    setSaving(true);
    try {
      const body = { name, work_days: days, service_ids: only };
      if (value.id) await send(`/api/bookings/staff/${value.id}`, "PATCH", body);
      else await send("/api/bookings/staff", "POST", { ...body, is_active: true });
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
        <div className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="staff-name">{t("name")}</Label>
            <Input id="staff-name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("namePlaceholder")} />
            <p className="text-xs text-muted-foreground">{t("nameHint")}</p>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground">{t("days")}</legend>
            <div className="flex flex-wrap gap-2">
              {DAYS.map((d, i) => (
                <label key={d} className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-sm">
                  <input type="checkbox" checked={days.includes(d)} onChange={() => setDays((x) => flip(x, d))} />
                  {dayName(i)}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t("daysHint")}</p>
          </fieldset>
          {services.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-foreground">{t("services")}</legend>
              <ul className="max-h-48 space-y-1.5 overflow-y-auto">
                {services.map((s) => (
                  <li key={s.id}>
                    <label className="inline-flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={only.includes(s.id)} onChange={() => setOnly((x) => flip(x, s.id))} />
                      {s.name}
                    </label>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">{t("servicesHint")}</p>
            </fieldset>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t("cancel")}
          </Button>
          <Button onClick={save} disabled={saving || !name.trim() || !days.length}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
