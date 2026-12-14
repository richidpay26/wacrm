"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { useCan } from "@/hooks/use-can";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { send } from "@/components/bookings/shared";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
type Day = (typeof DAYS)[number];
type DayHours = { open: boolean; from: string; to: string };

interface Settings {
  is_enabled: boolean;
  business_name: string;
  welcome_text: string;
  trigger_keywords: string[];
  timezone: string;
  opening_hours: Partial<Record<Day, [string, string][]>>;
  slot_step_minutes: number;
  capacity: number;
  min_notice_minutes: number;
  max_days_ahead: number;
  auto_confirm: boolean;
  currency: string;
  reminder_hours: number;
  reminder_template: string;
  reminder_language: string;
}

const SELECT = "h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm";
const STEPS = [10, 15, 20, 30, 45, 60, 90, 120];
const NOTICE = [0, 30, 60, 120, 240, 720, 1440, 2880];
const AHEAD = [7, 14, 21, 30, 60, 90];
const REMIND = [0, 2, 4, 12, 24, 48];
const CURRENCIES = ["USD", "GHS", "NGN", "KES", "ZAR", "XOF", "EUR", "GBP", "AED", "CAD"];

function zones(current: string): string[] {
  let all: string[] = [];
  try {
    all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    all = [];
  }
  return [...new Set([current, "UTC", ...all])];
}

function toWeek(h: Settings["opening_hours"]): Record<Day, DayHours> {
  return Object.fromEntries(
    DAYS.map((d) => {
      const span = h?.[d]?.[0];
      return [d, span ? { open: true, from: span[0], to: span[1] } : { open: false, from: "09:00", to: "17:00" }];
    }),
  ) as Record<Day, DayHours>;
}

export default function BookingSettingsPage() {
  const t = useTranslations("Bookings.settings");
  const [initial, setInitial] = useState<Settings | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/bookings/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { data: Settings }) => alive && setInitial(j.data))
      .catch(() => alive && toast.error(t("loadError")));
    return () => {
      alive = false;
    };
  }, [t]);

  if (!initial) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  return (
    <div className="space-y-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("description")}</p>
      </header>
      <SettingsForm initial={initial} />
    </div>
  );
}

function SettingsForm({ initial }: { initial: Settings }) {
  const t = useTranslations("Bookings.settings");
  const locale = useLocale();
  const canEdit = useCan("edit-settings");
  const [s, setS] = useState(initial);
  const [keywords, setKeywords] = useState(initial.trigger_keywords.join(", "));
  const [week, setWeek] = useState(() => toWeek(initial.opening_hours));
  const [saving, setSaving] = useState(false);
  const tzList = useMemo(() => zones(initial.timezone), [initial.timezone]);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => ({ ...p, [k]: v }));
  const setDay = (d: Day, patch: Partial<DayHours>) => setWeek((w) => ({ ...w, [d]: { ...w[d], ...patch } }));
  const dayName = (i: number) =>
    new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 11, 14 + i)));
  const minutesLabel = (m: number) =>
    m === 0 ? t("noNotice") : m < 60 ? t("minutesN", { n: m }) : m % 1440 === 0 ? t("daysN", { n: m / 1440 }) : t("hoursN", { n: m / 60 });

  async function save() {
    setSaving(true);
    try {
      const json = await send("/api/bookings/settings", "PUT", {
        ...s,
        trigger_keywords: keywords.split(","),
        opening_hours: Object.fromEntries(DAYS.map((d) => [d, week[d].open ? [[week[d].from, week[d].to]] : []])),
      });
      setS(json.data);
      setWeek(toWeek(json.data.opening_hours));
      setKeywords(json.data.trigger_keywords.join(", "));
      toast.success(t("saved"));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const row = "flex items-center justify-between gap-4 rounded-md border border-border p-3";
  const pick = (id: string, label: string, value: number, options: number[], onChange: (n: number) => void, fmt: (n: number) => string, hint?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select id={id} className={SELECT} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {[...new Set([value, ...options])].sort((a, b) => a - b).map((n) => (
          <option key={n} value={n}>
            {fmt(n)}
          </option>
        ))}
      </select>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );

  return (
    <fieldset disabled={!canEdit} className="max-w-2xl space-y-8">
      {!canEdit && <p className="text-sm text-muted-foreground">{t("readOnly")}</p>}

      <label className={row}>
        <span>
          <span className="block text-sm font-medium text-foreground">{t("enabled")}</span>
          <span className="block text-xs text-muted-foreground">{t("enabledHint")}</span>
        </span>
        <Switch checked={s.is_enabled} onCheckedChange={(v) => set("is_enabled", v)} />
      </label>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-foreground">{t("chatTitle")}</h2>
        <div className="space-y-1.5">
          <Label htmlFor="bs-name">{t("businessName")}</Label>
          <Input id="bs-name" maxLength={60} value={s.business_name} onChange={(e) => set("business_name", e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bs-welcome">{t("welcome")}</Label>
          <Textarea id="bs-welcome" maxLength={600} rows={3} value={s.welcome_text} onChange={(e) => set("welcome_text", e.target.value)} />
          <p className="text-xs text-muted-foreground">{t("welcomeHint")}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bs-words">{t("keywords")}</Label>
          <Input id="bs-words" value={keywords} onChange={(e) => setKeywords(e.target.value)} />
          <p className="text-xs text-muted-foreground">{t("keywordsHint")}</p>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-foreground">{t("hoursTitle")}</h2>
        <div className="space-y-1.5">
          <Label htmlFor="bs-tz">{t("timezone")}</Label>
          <select id="bs-tz" className={SELECT} value={s.timezone} onChange={(e) => set("timezone", e.target.value)}>
            {tzList.map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        </div>
        <ul className="divide-y divide-border rounded-md border border-border">
          {DAYS.map((d, i) => (
            <li key={d} className="flex flex-wrap items-center gap-3 p-3">
              <Switch checked={week[d].open} onCheckedChange={(v) => setDay(d, { open: v })} aria-label={t("openOn", { day: dayName(i) })} />
              <span className="w-28 text-sm text-foreground">{dayName(i)}</span>
              {week[d].open ? (
                <span className="flex items-center gap-2 text-sm">
                  <Input type="time" aria-label={t("opensAt", { day: dayName(i) })} value={week[d].from} onChange={(e) => setDay(d, { from: e.target.value })} className="w-32" />
                  <span className="text-muted-foreground">{t("to")}</span>
                  <Input type="time" aria-label={t("closesAt", { day: dayName(i) })} value={week[d].to} onChange={(e) => setDay(d, { to: e.target.value })} className="w-32" />
                </span>
              ) : (
                <span className="text-sm text-muted-foreground">{t("closed")}</span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <h2 className="text-sm font-semibold text-foreground sm:col-span-2">{t("slotsTitle")}</h2>
        {pick("bs-step", t("step"), s.slot_step_minutes, STEPS, (n) => set("slot_step_minutes", n), (n) => t("everyN", { n }), t("stepHint"))}
        <div className="space-y-1.5">
          <Label htmlFor="bs-cap">{t("capacity")}</Label>
          <Input id="bs-cap" type="number" min={1} max={50} value={s.capacity} onChange={(e) => set("capacity", Number(e.target.value))} className="w-28" />
          <p className="text-xs text-muted-foreground">{t("capacityHint")}</p>
        </div>
        {pick("bs-notice", t("notice"), s.min_notice_minutes, NOTICE, (n) => set("min_notice_minutes", n), minutesLabel, t("noticeHint"))}
        {pick("bs-ahead", t("ahead"), s.max_days_ahead, AHEAD, (n) => set("max_days_ahead", n), (n) => t("daysN", { n }))}
        <label className={`${row} sm:col-span-2`}>
          <span>
            <span className="block text-sm font-medium text-foreground">{t("autoConfirm")}</span>
            <span className="block text-xs text-muted-foreground">{s.auto_confirm ? t("autoConfirmOn") : t("autoConfirmOff")}</span>
          </span>
          <Switch checked={s.auto_confirm} onCheckedChange={(v) => set("auto_confirm", v)} />
        </label>
        <div className="space-y-1.5">
          <Label htmlFor="bs-cur">{t("currency")}</Label>
          <select id="bs-cur" className={SELECT} value={s.currency} onChange={(e) => set("currency", e.target.value)}>
            {[...new Set([s.currency, ...CURRENCIES])].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-foreground">{t("remindersTitle")}</h2>
        {pick("bs-remind", t("remindBefore"), s.reminder_hours, REMIND, (n) => set("reminder_hours", n), (n) => (n === 0 ? t("noReminders") : t("hoursBefore", { n })))}
        <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
          <div className="space-y-1.5">
            <Label htmlFor="bs-tpl">{t("template")}</Label>
            <Input id="bs-tpl" value={s.reminder_template} onChange={(e) => set("reminder_template", e.target.value.trim())} placeholder="appointment_reminder" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bs-lang">{t("templateLanguage")}</Label>
            <Input id="bs-lang" value={s.reminder_language} onChange={(e) => set("reminder_language", e.target.value.trim())} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t("remindersHint")}</p>
      </section>

      {canEdit && (
        <Button onClick={save} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("save")}
        </Button>
      )}
    </fieldset>
  );
}
