"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { CalendarClock, ChevronLeft, ChevronRight, Loader2, MessageSquare, Plus } from "lucide-react";
import { useCan } from "@/hooks/use-can";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatMinor } from "@/lib/payments/format";
import {
  clockIn,
  longDay,
  send,
  shiftDay,
  todayIn,
  type Booking,
  type BookingStatus,
  type Service,
  type Staff,
} from "@/components/bookings/shared";

const SELECT = "h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm";

const STATUS_STYLE: Record<BookingStatus, string> = {
  pending: "border-status-warning/40 bg-status-warning/10 text-status-warning",
  confirmed: "border-status-good/40 bg-status-good/10 text-status-good",
  completed: "border-border bg-muted text-foreground",
  no_show: "border-destructive/40 bg-destructive/10 text-destructive",
  cancelled: "border-border bg-card text-muted-foreground",
  awaiting_deposit: "border-primary/40 bg-primary/10 text-primary",
  expired: "border-border bg-card text-muted-foreground",
};

type Action = "confirm" | "cancel" | "complete" | "no_show" | "send_link" | "mark_paid";
const ACTIONS_FOR: Record<BookingStatus, Action[]> = {
  pending: ["confirm", "cancel"],
  confirmed: ["complete", "no_show", "cancel"],
  completed: [],
  no_show: [],
  cancelled: [],
  awaiting_deposit: ["confirm", "cancel"],
  expired: [],
};

/** Deposit steps waiting on the team: send the card link, or mark a transfer paid. */
function depositActions(b: Booking): Action[] {
  if (b.deposit_minor <= 0 || b.deposit_paid_at) return [];
  if (b.deposit_method === "transfer") return b.status === "awaiting_deposit" || b.status === "expired" ? ["mark_paid"] : [];
  return b.status === "awaiting_deposit" ? ["send_link"] : [];
}

export default function BookingsPage() {
  const t = useTranslations("Bookings.schedule");
  const locale = useLocale();
  const canAct = useCan("send-messages");
  const [tz, setTz] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [rows, setRows] = useState<Booking[] | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [currency, setCurrency] = useState("USD");
  const [services, setServices] = useState<Service[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(
    async (d: string | null) => {
      const res = await fetch(`/api/bookings${d ? `?day=${d}` : ""}`, { cache: "no-store" });
      if (!res.ok) {
        toast.error(t("loadError"));
        setRows((r) => r ?? []);
        return;
      }
      const json = (await res.json()) as { data: Booking[]; day: string; timezone: string };
      setTz(json.timezone);
      setDay(json.day);
      setRows(json.data);
    },
    [t],
  );

  useEffect(() => {
    let alive = true;
    fetch("/api/bookings/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive || !j) return;
        setEnabled(!!j.data.is_enabled);
        if (typeof j.data.currency === "string") setCurrency(j.data.currency);
      })
      .catch(() => undefined);
    fetch("/api/bookings/services", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => alive && j && setServices((j.data as Service[]).filter((s) => s.is_active)))
      .catch(() => undefined);
    fetch("/api/bookings/staff", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => alive && j && setStaff((j.data as Staff[]).filter((s) => s.is_active)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    void load(day);
    const poll = window.setInterval(() => void load(day), 30_000);
    return () => window.clearInterval(poll);
    // The day is the only input; load itself is stable.
  }, [day, load]);

  async function act(b: Booking, action: Action) {
    if (
      action === "mark_paid" &&
      !window.confirm(t("markPaidConfirm", { ref: `B${b.booking_number}`, amount: formatMinor(b.deposit_minor, currency) }))
    ) {
      return;
    }
    setBusy(b.id + action);
    try {
      const json = await send(`/api/bookings/${b.id}`, "PATCH", { action });
      if (json.data?.warning) toast.warning(json.data.warning);
      else if (json.data?.late) toast.warning(t("done.mark_paid_late"));
      else toast.success(t(`done.${action}`));
      await load(day);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (!rows || !tz || !day) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const today = todayIn(tz);
  const live = rows.filter((b) => b.status !== "cancelled" && b.status !== "expired");
  const cancelled = rows.filter((b) => b.status === "cancelled" || b.status === "expired");

  return (
    <div className="space-y-6 p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("description", { tz })}</p>
        </div>
        {canAct && services.length > 0 && (
          <Button onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />
            {t("add")}
          </Button>
        )}
      </header>

      {enabled === false && (
        <div role="note" className="max-w-2xl rounded-lg border border-status-warning/40 bg-status-warning/10 p-3 text-sm">
          <p className="font-semibold text-foreground">{t("offTitle")}</p>
          <p className="mt-0.5 text-muted-foreground">
            {t("offBody")}{" "}
            <Link href={services.length ? "/bookings/settings" : "/bookings/services"} className="text-primary underline underline-offset-2">
              {services.length ? t("offLinkSettings") : t("offLinkServices")}
            </Link>
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" aria-label={t("prevDay")} onClick={() => setDay(shiftDay(day, -1))}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="icon" aria-label={t("nextDay")} onClick={() => setDay(shiftDay(day, 1))}>
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Input
          type="date"
          aria-label={t("pickDay")}
          value={day}
          onChange={(e) => e.target.value && setDay(e.target.value)}
          className="w-auto"
        />
        {day !== today && (
          <Button variant="ghost" onClick={() => setDay(today)}>
            {t("today")}
          </Button>
        )}
        <p className="ml-auto text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{longDay(day, locale)}</span>
          {", "}
          {t("count", { count: live.length })}
        </p>
      </div>

      {live.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border p-10 text-center">
          <CalendarClock className="h-6 w-6 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {live.map((b) => (
            <BookingRow key={b.id} b={b} tz={tz} locale={locale} currency={currency} canAct={canAct} busy={busy} onAct={act} />
          ))}
        </ul>
      )}

      {cancelled.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">{t("cancelledTitle", { count: cancelled.length })}</h2>
          <ul className="divide-y divide-border rounded-lg border border-border opacity-70">
            {cancelled.map((b) => (
              <BookingRow
                key={b.id}
                b={b}
                tz={tz}
                locale={locale}
                currency={currency}
                canAct={canAct && depositActions(b).length > 0}
                busy={busy}
                onAct={act}
              />
            ))}
          </ul>
        </section>
      )}

      {adding && (
        <AddDialog
          services={services}
          staff={staff}
          day={day}
          onClose={() => setAdding(false)}
          onSaved={async (d) => {
            setAdding(false);
            if (d === day) await load(day);
            else setDay(d);
          }}
        />
      )}
    </div>
  );
}

function BookingRow({
  b,
  tz,
  locale,
  currency,
  canAct,
  busy,
  onAct,
}: {
  b: Booking;
  tz: string;
  locale: string;
  currency: string;
  canAct: boolean;
  busy: string | null;
  onAct: (b: Booking, a: Action) => void;
}) {
  const t = useTranslations("Bookings.schedule");
  const details = [b.service_name, b.staff_name ? t("withStaff", { name: b.staff_name }) : null, `B${b.booking_number}`].filter(
    Boolean,
  );
  return (
    <li className="flex flex-wrap items-start gap-x-6 gap-y-3 p-4">
      <div className="w-28 shrink-0 tabular-nums">
        <p className="font-semibold text-foreground">{clockIn(b.starts_at, tz, locale)}</p>
        <p className="text-xs text-muted-foreground">{t("until", { time: clockIn(b.ends_at, tz, locale) })}</p>
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium text-foreground">{b.customer_name || b.customer_phone || t("noName")}</p>
          <span className={cn("rounded-full border px-2 py-0.5 text-xs font-semibold", STATUS_STYLE[b.status])}>
            {t(`status.${b.status}`)}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">{details.join(", ")}</p>
        {b.customer_phone && b.customer_name && <p className="text-xs text-muted-foreground">{b.customer_phone}</p>}
        {b.note && <p className="text-sm text-foreground">{b.note}</p>}
        {b.deposit_minor > 0 && (
          <p className="text-sm text-foreground">
            {b.deposit_paid_at
              ? t("depositPaid", { amount: formatMinor(b.deposit_minor, currency) })
              : b.status === "awaiting_deposit" && b.hold_expires_at
                ? t("depositWaiting", {
                    amount: formatMinor(b.deposit_minor, currency),
                    time: clockIn(b.hold_expires_at, tz, locale),
                  })
                : t("depositUnpaid", { amount: formatMinor(b.deposit_minor, currency) })}
            {!b.deposit_paid_at && b.deposit_method && (
              <span className="text-muted-foreground">
                {". "}
                {b.deposit_method === "transfer"
                  ? t("depositByTransfer")
                  : b.payment_request_id
                    ? t("depositCardSent")
                    : t("depositCardNeedsLink")}
              </span>
            )}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {b.source === "staff" ? t("addedByTeam") : t("bookedInWhatsApp")}
          {b.status === "cancelled" && b.cancelled_by ? `. ${t(`cancelledBy.${b.cancelled_by}`)}` : ""}
          {b.reminder_status ? `. ${t(`reminder.${b.reminder_status}`)}` : ""}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {b.conversation_id && (
          <Link
            href={`/inbox?c=${b.conversation_id}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-sm text-primary hover:underline"
          >
            <MessageSquare className="h-4 w-4" aria-hidden />
            {t("openChat")}
          </Link>
        )}
        {canAct &&
          [...depositActions(b), ...ACTIONS_FOR[b.status]].map((a) => (
            <Button
              key={a}
              size="sm"
              variant={
                a === "mark_paid" || (a === "send_link" && !b.payment_request_id)
                  ? "default"
                  : a === "confirm" || a === "complete"
                    ? depositActions(b).length
                      ? "outline"
                      : "default"
                    : "outline"
              }
              disabled={busy !== null}
              onClick={() => onAct(b, a)}
            >
              {busy === b.id + a && <Loader2 className="h-4 w-4 animate-spin" />}
              {a === "send_link"
                ? t(b.payment_request_id ? "action.resendLink" : "action.sendLink")
                : t(`action.${b.status === "awaiting_deposit" && a === "confirm" ? "confirmNoDeposit" : a}`)}
            </Button>
          ))}
      </div>
    </li>
  );
}

function AddDialog({
  services,
  staff,
  day: initialDay,
  onClose,
  onSaved,
}: {
  services: Service[];
  staff: Staff[];
  day: string;
  onClose: () => void;
  onSaved: (day: string) => Promise<void>;
}) {
  const t = useTranslations("Bookings.add");
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [day, setDay] = useState(initialDay);
  const [free, setFree] = useState<string[] | null>(null);
  const [time, setTime] = useState("");
  const [other, setOther] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [staffId, setStaffId] = useState("");
  const eligible = staff.filter((s) => !s.service_ids.length || s.service_ids.includes(serviceId));
  const who = eligible.some((s) => s.id === staffId) ? staffId : "";

  useEffect(() => {
    let alive = true;
    if (!serviceId || !day) return;
    fetch(`/api/bookings/slots?service=${serviceId}&day=${day}${who ? `&staff=${who}` : ""}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j: { data: string[] }) => {
        if (!alive) return;
        setFree(j.data);
        setTime((cur) => (j.data.includes(cur) ? cur : (j.data[0] ?? "")));
      })
      .catch(() => alive && setFree([]));
    return () => {
      alive = false;
    };
  }, [serviceId, day, who]);

  async function save() {
    setSaving(true);
    try {
      await send("/api/bookings", "POST", {
        service_id: serviceId,
        staff_id: who || null,
        day,
        time,
        customer_name: name,
        customer_phone: phone,
        note,
      });
      toast.success(t("saved"));
      await onSaved(day);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const showOther = other || (free !== null && free.length === 0);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="bg-popover text-popover-foreground sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="bk-service">{t("service")}</Label>
            <select id="bk-service" className={SELECT} value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {t("serviceOption", { name: s.name, minutes: s.duration_minutes })}
                </option>
              ))}
            </select>
          </div>
          {eligible.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="bk-staff">{t("staff")}</Label>
              <select id="bk-staff" className={SELECT} value={who} onChange={(e) => setStaffId(e.target.value)}>
                <option value="">{t("anyone")}</option>
                {eligible.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bk-day">{t("day")}</Label>
              <Input id="bk-day" type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bk-time">{t("time")}</Label>
              {showOther ? (
                <Input id="bk-time" type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} />
              ) : (
                <select id="bk-time" className={SELECT} value={time} onChange={(e) => setTime(e.target.value)}>
                  {(free ?? []).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {free !== null && free.length === 0 ? t("noFreeTimes") : null}
            {free !== null && free.length > 0 && (
              <button type="button" className="text-primary underline underline-offset-2" onClick={() => setOther((o) => !o)}>
                {other ? t("useFreeTimes") : t("useOtherTime")}
              </button>
            )}
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="bk-name">{t("name")}</Label>
            <Input id="bk-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bk-phone">{t("phone")}</Label>
            <Input id="bk-phone" type="tel" maxLength={32} value={phone} onChange={(e) => setPhone(e.target.value)} />
            <p className="text-xs text-muted-foreground">{t("phoneHint")}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bk-note">{t("note")}</Label>
            <Textarea id="bk-note" maxLength={500} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t("cancel")}
          </Button>
          <Button onClick={save} disabled={saving || !serviceId || !time || !name.trim()}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
