"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Bell,
  BellOff,
  Bike,
  ChefHat,
  CircleCheck,
  MapPin,
  Phone,
  Clock,
  Loader2,
  MessageSquare,
  Minus,
  Plus,
  Printer,
  Bluetooth,
  ShoppingBag,
  X,
} from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatMinor } from "@/lib/payments/format";
import { cn } from "@/lib/utils";
import type { KitchenAction, OrderStatus } from "@/lib/ordering/logic";
import { useOrdersT } from "@/hooks/use-orders-t";
import { readAutoPrint, readPaper, saveAutoPrint, useBluetoothPrinter } from "@/hooks/use-bluetooth-printer";
import { connectPrinter, connectedPrinterName } from "@/lib/ordering/bluetooth-printer";
import { autoPrintTicket } from "@/lib/ordering/print-client";
import {
  ALERT_TONES,
  ALERT_VOLUMES,
  RING_EVERY_S,
  audioReady,
  keepScreenOn,
  onAudioChange,
  playAlert,
  readAlertSettings,
  saveAlertSettings,
  unlockAudio,
  type AlertSettings,
} from "@/lib/ordering/alert-sound";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";

/** Waiting on the team: a card order with no link yet, or a bank transfer to check. */
function needsPaymentStep(o: Pick<BoardOrder, "status" | "payment_method" | "payment_request_id">): boolean {
  return o.status === "awaiting_payment" && (o.payment_method === "transfer" || (o.payment_method === "online" && !o.payment_request_id));
}

interface BoardOrder {
  id: string;
  order_number: number | null;
  status: OrderStatus;
  fulfilment: "delivery" | "pickup" | null;
  address: string | null;
  location_lat: number | null;
  location_lng: number | null;
  contact_phone: string | null;
  rider: { id: string; name: string; phone: string } | null;
  payment_method: "online" | "cash" | "transfer" | null;
  payment_status: "unpaid" | "paid";
  payment_request_id: string | null;
  note: string | null;
  currency: string;
  total_minor: number;
  ready_minutes: number | null;
  placed_at: string | null;
  accepted_at: string | null;
  created_at: string;
  completed_at: string | null;
  cancelled_at: string | null;
  conversation_id: string | null;
  contact: { id: string; name: string | null; phone: string | null } | null;
  order_items: { id: string; name: string; quantity: number }[];
}

interface RiderOption {
  id: string;
  name: string;
  is_active: boolean;
  on_duty: boolean;
}


function displayPhone(p: string): string {
  return /^[1-9]\d{9,14}$/.test(p) ? `+${p}` : p;
}

function minutesSince(iso: string | null, now: number): number {
  if (!iso) return 0;
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
}


export default function OrdersBoardPage() {
  const t = useOrdersT("board");
  const { accountId } = useAuth();
  const canAct = useCan("send-messages");
  const [orders, setOrders] = useState<BoardOrder[] | null>(null);
  const [defaultMinutes, setDefaultMinutes] = useState(25);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [riders, setRiders] = useState<RiderOption[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [alert, setAlert] = useState<AlertSettings>({ on: false, tone: "bell", volume: "loud", repeat: true });
  const alertRef = useRef(alert);
  const [audioOk, setAudioOk] = useState(true);
  /** New orders someone chose to stop ringing for. A newer order rings again. */
  const [silenced, setSilenced] = useState<Set<string>>(() => new Set());
  const seen = useRef<Set<string> | null>(null);
  const seenWaiting = useRef<Set<string> | null>(null);

  useEffect(() => {
    const saved = readAlertSettings();
    setAlert(saved);
    alertRef.current = saved;
    const sync = () => setAudioOk(audioReady());
    const off = onAudioChange(sync);
    // Browsers keep a page silent until it is tapped: any tap on the board unlocks it.
    const tap = () => void unlockAudio().then(sync);
    document.addEventListener("pointerdown", tap);
    document.addEventListener("keydown", tap);
    void unlockAudio().then(sync);
    return () => {
      off();
      document.removeEventListener("pointerdown", tap);
      document.removeEventListener("keydown", tap);
    };
  }, []);

  function changeAlert(next: AlertSettings) {
    setAlert(next);
    alertRef.current = next;
    saveAlertSettings(next);
    void unlockAudio().then(() => setAudioOk(audioReady()));
  }

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/ordering/orders", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as { data: BoardOrder[] };
      const placedIds = json.data.filter((o) => o.status === "placed").map((o) => o.id);
      if (seen.current) {
        const fresh = placedIds.filter((id) => !seen.current!.has(id));
        if (fresh.length) {
          toast.success(t("newOrderToast", { count: fresh.length }));
          // With "keep ringing" on, the ringing effect below takes over.
          const a = alertRef.current;
          if (a.on && !a.repeat) playAlert(a.tone, a.volume);
          if (readAutoPrint() && connectedPrinterName()) {
            const paper = readPaper();
            for (const id of fresh) {
              const n = json.data.find((o) => o.id === id)?.order_number;
              await autoPrintTicket(id, paper).catch(() => toast.error(t("autoPrintFailed", { ref: n ? `#${n}` : "" })));
            }
          }
        }
      }
      seen.current = new Set([...(seen.current ?? []), ...placedIds]);
      // Card and transfer orders that wait on the team: tell them once.
      const needIds = json.data.filter(needsPaymentStep).map((o) => o.id);
      if (seenWaiting.current) {
        const fresh = needIds.filter((id) => !seenWaiting.current!.has(id));
        if (fresh.length) {
          toast.info(t("payStepToast", { count: fresh.length }));
          const a = alertRef.current;
          if (a.on) playAlert(a.tone, a.volume);
        }
      }
      seenWaiting.current = new Set([...(seenWaiting.current ?? []), ...needIds]);
      setOrders(json.data);
    } catch {
      toast.error(t("loadError"));
      setOrders((prev) => prev ?? []);
    }
  }, [t]);

  const loadRiders = useCallback(async () => {
    const res = await fetch("/api/ordering/riders", { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return;
    const json = (await res.json()) as { data: RiderOption[] };
    setRiders(json.data.filter((r) => r.is_active));
  }, []);

  useEffect(() => {
     
    void load();
    void loadRiders();
    fetch("/api/ordering/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j) return;
        setDefaultMinutes(j.data.default_ready_minutes ?? 25);
        setEnabled(!!j.data.is_enabled);
      })
      .catch(() => undefined);
    const poll = window.setInterval(() => void load(), 30_000);
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [load, loadRiders]);

  // Live: any change to this account's orders reloads the board.
  useEffect(() => {
    if (!accountId) return;
    const supabase = createClient();
    let timer: number | undefined;
    const channel = supabase
      .channel(`orders-board:${accountId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "orders", filter: `account_id=eq.${accountId}` },
        () => {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => void load(), 400);
        },
      )
      .subscribe();
    return () => {
      window.clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [accountId, load]);

  async function act(order: BoardOrder, action: KitchenAction, readyMinutes?: number, riderId?: string | null) {
    if (action === "cancel" && !window.confirm(t("cancelConfirm", { ref: `#${order.order_number}` }))) return;
    setBusy(order.id);
    try {
      const res = await fetch(`/api/ordering/orders/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ready_minutes: readyMinutes, rider_id: riderId ?? null }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? t("actionError"));
      } else if (json.data?.warning) {
        toast.warning(json.data.warning);
      }
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function payStep(order: BoardOrder, action: "send_link" | "mark_paid") {
    const ref = `#${order.order_number}`;
    if (action === "mark_paid" && !window.confirm(t("markPaidConfirm", { ref, amount: formatMinor(order.total_minor, order.currency) }))) return;
    setBusy(order.id);
    try {
      const res = await fetch(`/api/ordering/orders/${order.id}/payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(json.error ?? t("actionError"));
      else if (json.data?.warning) toast.warning(json.data.warning);
      else toast.success(t(action === "send_link" ? "linkSentToast" : "markedPaidToast", { ref }));
      await load();
    } finally {
      setBusy(null);
    }
  }


  const groups = useMemo(() => {
    const list = orders ?? [];
    return {
      waiting: list.filter((o) => o.status === "awaiting_payment"),
      placed: list.filter((o) => o.status === "placed"),
      cooking: list.filter((o) => o.status === "accepted"),
      ready: list.filter((o) => o.status === "ready" || o.status === "out_for_delivery"),
      done: list
        .filter((o) => o.status === "completed" || o.status === "cancelled")
        .sort((a, b) => (b.completed_at ?? b.cancelled_at ?? "").localeCompare(a.completed_at ?? a.cancelled_at ?? "")),
    };
  }, [orders]);

  const ringFor = alert.on && alert.repeat ? groups.placed.filter((o) => !silenced.has(o.id)) : [];
  const ringKey = ringFor.map((o) => o.id).join(",");
  useEffect(() => {
    if (!ringKey || !audioOk) return;
    const { tone, volume } = alertRef.current;
    playAlert(tone, volume);
    const timer = window.setInterval(() => playAlert(alertRef.current.tone, alertRef.current.volume), RING_EVERY_S * 1000);
    return () => window.clearInterval(timer);
  }, [ringKey, audioOk, alert.tone, alert.volume]);

  // Keep a kitchen tablet awake while it is listening for orders.
  useEffect(() => {
    if (!alert.on) return;
    void keepScreenOn(true);
    const again = () => {
      if (document.visibilityState === "visible") void keepScreenOn(true);
    };
    document.addEventListener("visibilitychange", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      void keepScreenOn(false);
    };
  }, [alert.on]);

  return (
    <div className="space-y-6 p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("description")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PrinterControl t={t} />
          <SoundControl t={t} alert={alert} onChange={changeAlert} />
        </div>
      </header>

      {alert.on && !audioOk && (
        <button
          type="button"
          onClick={() => void unlockAudio().then(() => setAudioOk(audioReady()))}
          className="flex w-full items-center gap-2 rounded-lg border border-status-warning/40 bg-status-warning/10 px-4 py-3 text-left text-sm text-foreground"
        >
          <BellOff className="h-4 w-4 shrink-0 text-status-warning" />
          <span>
            <span className="font-medium">{t("sound.blockedTitle")}</span> {t("sound.blockedBody")}
          </span>
        </button>
      )}

      {ringFor.length > 0 && audioOk && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/40 bg-primary/10 px-4 py-3 text-sm text-foreground"
        >
          <Bell className="h-4 w-4 shrink-0 animate-pulse text-primary motion-reduce:animate-none" />
          <span className="flex-1">
            {t("sound.ringing", { refs: ringFor.map((o) => `#${o.order_number}`).join(", ") })}
          </span>
          <Button size="sm" variant="outline" onClick={() => setSilenced(new Set(groups.placed.map((o) => o.id)))}>
            {t("sound.stop")}
          </Button>
        </div>
      )}

      {enabled === false && (
        <div className="rounded-lg border border-status-warning/40 bg-status-warning/10 px-4 py-3 text-sm text-foreground">
          {t("offNotice")}{" "}
          <Link href="/orders/menu" className="font-medium text-primary underline underline-offset-2">
            {t("offNoticeLink")}
          </Link>
        </div>
      )}

      {orders === null ? (
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          {groups.waiting.length > 0 && (
            <section aria-labelledby="waiting-h" className="rounded-lg border border-border bg-card px-4 py-3">
              <h2 id="waiting-h" className="text-sm font-semibold text-foreground">
                {t("waitingTitle", { count: groups.waiting.length })}
              </h2>
              <p className="text-xs text-muted-foreground">{t("waitingHint")}</p>
              <ul className="mt-2 divide-y divide-border">
                {groups.waiting.map((o) => {
                  const step = needsPaymentStep(o);
                  return (
                    <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm">
                      <span className="font-semibold tabular-nums">#{o.order_number}</span>
                      <span className="min-w-0 truncate text-muted-foreground">{o.contact?.name || o.contact?.phone}</span>
                      <span className="tabular-nums">{formatMinor(o.total_minor, o.currency)}</span>
                      <span
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-xs font-medium",
                          step ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground",
                        )}
                      >
                        {o.payment_method === "transfer"
                          ? t("payTransfer")
                          : o.payment_request_id
                            ? t("payCardSent")
                            : t("payCardNeedsLink")}
                      </span>
                      <span className="ml-auto flex items-center gap-1.5">
                        {o.conversation_id && (
                          <Link
                            href={`/inbox?c=${o.conversation_id}`}
                            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                            aria-label={t("openChat")}
                          >
                            <MessageSquare className="h-4 w-4" />
                          </Link>
                        )}
                        {canAct && o.payment_method === "online" && (
                          <Button
                            size="sm"
                            variant={o.payment_request_id ? "outline" : "default"}
                            disabled={busy === o.id}
                            onClick={() => payStep(o, "send_link")}
                          >
                            {busy === o.id && <Loader2 className="h-4 w-4 animate-spin" />}
                            {o.payment_request_id ? t("resendLink") : t("sendLink")}
                          </Button>
                        )}
                        {canAct && o.payment_method === "transfer" && (
                          <Button size="sm" disabled={busy === o.id} onClick={() => payStep(o, "mark_paid")}>
                            {busy === o.id && <Loader2 className="h-4 w-4 animate-spin" />}
                            {t("markPaid")}
                          </Button>
                        )}
                        {canAct && (
                          <button
                            type="button"
                            onClick={() => act(o, "cancel")}
                            disabled={busy === o.id}
                            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                            aria-label={t("cancelOrder", { ref: `#${o.order_number}` })}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Column title={t("colNew")} icon={ShoppingBag} count={groups.placed.length} empty={t("emptyNew")} accent>
              {groups.placed.map((o) => (
                <Ticket key={o.id} order={o} now={now} t={t}>
                  {canAct && (
                    <AcceptControl
                      defaultMinutes={defaultMinutes}
                      disabled={busy === o.id}
                      onAccept={(m) => act(o, "accept", m)}
                      onCancel={() => act(o, "cancel")}
                      t={t}
                    />
                  )}
                </Ticket>
              ))}
            </Column>
            <Column title={t("colCooking")} icon={ChefHat} count={groups.cooking.length} empty={t("emptyCooking")}>
              {groups.cooking.map((o) => (
                <Ticket key={o.id} order={o} now={now} t={t}>
                  {canAct && (
                    <ActionRow
                      primary={{ label: t("markReady"), onClick: () => act(o, "ready") }}
                      onCancel={() => act(o, "cancel")}
                      disabled={busy === o.id}
                      t={t}
                    />
                  )}
                </Ticket>
              ))}
            </Column>
            <Column title={t("colReady")} icon={CircleCheck} count={groups.ready.length} empty={t("emptyReady")}>
              {groups.ready.map((o) => (
                <Ticket key={o.id} order={o} now={now} t={t}>
                  {canAct &&
                    (o.status === "ready" && o.fulfilment === "delivery" ? (
                      <DispatchControl
                        riders={riders}
                        disabled={busy === o.id}
                        onDispatch={(riderId) => act(o, "dispatch", undefined, riderId)}
                        onCancel={() => act(o, "cancel")}
                        t={t}
                      />
                    ) : (
                      <ActionRow
                        primary={{
                          label: o.fulfilment === "delivery" ? t("markDelivered") : t("markPickedUp"),
                          onClick: () => act(o, "complete"),
                        }}
                        onCancel={() => act(o, "cancel")}
                        disabled={busy === o.id}
                        t={t}
                      />
                    ))}
                </Ticket>
              ))}
            </Column>
          </div>

          {groups.done.length > 0 && (
            <section aria-labelledby="done-h">
              <h2 id="done-h" className="mb-2 text-sm font-semibold text-foreground">
                {t("doneTitle")}
              </h2>
              <ul className="divide-y divide-border rounded-lg border border-border bg-card text-sm">
                {groups.done.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
                    <span className="w-14 font-semibold tabular-nums">#{o.order_number}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {o.order_items.map((i) => `${i.quantity} x ${i.name}`).join(", ")}
                    </span>
                    <span className="tabular-nums">{formatMinor(o.total_minor, o.currency)}</span>
                    <span
                      className={cn(
                        "text-xs font-medium",
                        o.status === "cancelled" ? "text-status-critical" : "text-status-good",
                      )}
                    >
                      {o.status === "cancelled" ? t("statusCancelled") : t("statusDone")}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

type T = ReturnType<typeof useOrdersT>;

function Column({
  title,
  icon: Icon,
  count,
  empty,
  accent,
  children,
}: {
  title: string;
  icon: typeof ShoppingBag;
  count: number;
  empty: string;
  accent?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="flex min-h-48 flex-col rounded-xl border border-border bg-muted/40 p-3">
      <h2 className="mb-3 flex items-center gap-2 px-1 text-sm font-semibold text-foreground">
        <Icon className={cn("h-4 w-4", accent ? "text-primary" : "text-muted-foreground")} />
        {title}
        <span
          className={cn(
            "ml-auto rounded-full px-2 py-0.5 text-xs tabular-nums",
            accent && count > 0 ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground",
          )}
        >
          {count}
        </span>
      </h2>
      <div className="flex flex-1 flex-col gap-3">
        {count === 0 ? <p className="px-1 py-6 text-center text-sm text-muted-foreground">{empty}</p> : children}
      </div>
    </section>
  );
}

/** Sound for new orders on this device: on or off, which sound, how loud, and whether it keeps ringing. */
function SoundControl({ t, alert, onChange }: { t: T; alert: AlertSettings; onChange: (a: AlertSettings) => void }) {
  const set = (patch: Partial<AlertSettings>) => onChange({ ...alert, ...patch });
  const test = async (tone = alert.tone, volume = alert.volume) => {
    await unlockAudio();
    playAlert(tone, volume);
  };
  return (
    <Popover>
      <PopoverTrigger className={cn(buttonVariants({ variant: "outline" }))} aria-label={t("sound.menu")}>
        {alert.on ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
        {alert.on ? t("soundOn") : t("soundOff")}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-4 p-4">
        <label className="flex items-start justify-between gap-3">
          <span>
            <span className="block text-sm font-medium text-foreground">{t("sound.on")}</span>
            <span className="block text-xs text-muted-foreground">{t("sound.onHint")}</span>
          </span>
          <Switch checked={alert.on} onCheckedChange={(on) => set({ on })} />
        </label>

        <fieldset className="space-y-1.5" disabled={!alert.on}>
          <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{t("sound.tone")}</legend>
          {ALERT_TONES.map((tone) => (
            <div
              key={tone}
              className={cn(
                "flex items-center gap-2 rounded-md border px-2.5 py-1.5",
                alert.tone === tone ? "border-primary bg-primary/5" : "border-border",
                !alert.on && "opacity-50",
              )}
            >
              <label className="flex flex-1 cursor-pointer items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="alert-tone"
                  className="accent-primary"
                  checked={alert.tone === tone}
                  onChange={() => {
                    set({ tone });
                    void test(tone);
                  }}
                />
                {t(`sound.tones.${tone}`)}
              </label>
              <button
                type="button"
                onClick={() => void test(tone)}
                className="rounded px-1.5 py-0.5 text-xs text-primary hover:bg-muted"
                aria-label={t("sound.preview", { name: t(`sound.tones.${tone}`) })}
              >
                {t("sound.play")}
              </button>
            </div>
          ))}
        </fieldset>

        <fieldset disabled={!alert.on} className={cn(!alert.on && "opacity-50")}>
          <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{t("sound.volume")}</legend>
          <div className="grid grid-cols-3 gap-1 rounded-lg border border-border p-1">
            {ALERT_VOLUMES.map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={alert.volume === v}
                onClick={() => {
                  set({ volume: v });
                  void test(alert.tone, v);
                }}
                className={cn(
                  "rounded-md px-2 py-1 text-sm",
                  alert.volume === v ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted",
                )}
              >
                {t(`sound.volumes.${v}`)}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">{t("sound.volumeHint")}</p>
        </fieldset>

        <label className={cn("flex items-start justify-between gap-3", !alert.on && "opacity-50")}>
          <span>
            <span className="block text-sm font-medium text-foreground">{t("sound.repeat")}</span>
            <span className="block text-xs text-muted-foreground">{t("sound.repeatHint", { seconds: RING_EVERY_S })}</span>
          </span>
          <Switch checked={alert.repeat} disabled={!alert.on} onCheckedChange={(repeat) => set({ repeat })} />
        </label>
      </PopoverContent>
    </Popover>
  );
}

/** Connect a Bluetooth printer for this tab, then choose whether new orders print themselves. */
function PrinterControl({ t }: { t: T }) {
  const printer = useBluetoothPrinter();
  const [auto, setAuto] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setAuto(readAutoPrint());
  }, []);
  if (!printer.supported) return null;
  if (!printer.name) {
    return (
      <Button
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await connectPrinter();
          } catch (e) {
            toast.error((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bluetooth className="h-4 w-4" />}
        {t("connectPrinter")}
      </Button>
    );
  }
  return (
    <Button
      variant="outline"
      aria-pressed={auto}
      title={t("autoPrintHint", { name: printer.name })}
      onClick={() => {
        const next = !auto;
        setAuto(next);
        saveAutoPrint(next);
      }}
    >
      <Printer className={cn("h-4 w-4", auto && "text-status-good")} />
      {auto ? t("autoPrintOn") : t("autoPrintOff")}
    </Button>
  );
}

function Ticket({ order: o, now, t, children }: { order: BoardOrder; now: number; t: T; children?: React.ReactNode }) {
  const since = minutesSince(o.placed_at ?? o.created_at, now);
  const due =
    o.status === "accepted" && o.accepted_at && o.ready_minutes
      ? Math.round((new Date(o.accepted_at).getTime() + o.ready_minutes * 60_000 - now) / 60_000)
      : null;
  const paid = o.payment_status === "paid";
  return (
    <article className="rounded-lg border border-border bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xl font-bold tabular-nums text-foreground">#{o.order_number}</p>
          <p className="text-xs text-muted-foreground">{o.contact?.name || o.contact?.phone || t("customer")}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 text-[11px] font-semibold",
              paid
                ? "border-status-good/40 bg-status-good/10 text-status-good"
                : "border-status-warning/40 bg-status-warning/10 text-status-warning",
            )}
          >
            {paid ? t("paid") : t("cashDue", { amount: formatMinor(o.total_minor, o.currency) })}
          </span>
          <span className="flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
            <Clock className="h-3 w-3" />
            {due !== null
              ? due >= 0
                ? t("dueIn", { min: due })
                : t("overdue", { min: -due })
              : t("minutesAgo", { min: since })}
          </span>
        </div>
      </div>

      <ul className="mt-3 space-y-1">
        {o.order_items.map((i) => (
          <li key={i.id} className="text-base font-semibold text-foreground">
            <span className="tabular-nums">{i.quantity}</span> x {i.name}
          </li>
        ))}
      </ul>

      {o.note && (
        <p className="mt-2 rounded-md bg-status-critical/10 px-2 py-1 text-sm font-semibold text-status-critical">
          {o.note}
        </p>
      )}

      <div className="mt-3 flex items-start gap-1.5 border-t border-border pt-2 text-sm text-muted-foreground">
        {o.fulfilment === "delivery" ? <Bike className="mt-0.5 h-4 w-4 shrink-0" /> : <ShoppingBag className="mt-0.5 h-4 w-4 shrink-0" />}
        <span className="min-w-0 space-y-0.5">
          <span className="block">
            {o.status === "out_for_delivery"
              ? o.rider
                ? t("onTheWayWith", { name: o.rider.name })
                : t("onTheWay")
              : o.fulfilment === "delivery"
                ? t("deliveryTo", { address: o.address ?? "" })
                : t("pickup")}
          </span>
          {o.fulfilment === "delivery" && (o.contact_phone || o.location_lat !== null) && (
            <span className="flex flex-wrap gap-x-3 text-xs">
              {o.contact_phone && (
                <a href={`tel:${displayPhone(o.contact_phone)}`} className="inline-flex items-center gap-1 hover:text-foreground">
                  <Phone className="h-3 w-3" />
                  {displayPhone(o.contact_phone)}
                </a>
              )}
              {o.location_lat !== null && o.location_lng !== null && (
                <a
                  href={`https://maps.google.com/?q=${o.location_lat},${o.location_lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 hover:text-foreground"
                >
                  <MapPin className="h-3 w-3" />
                  {t("openMap")}
                </a>
              )}
            </span>
          )}
        </span>
        <Link
          href={`/orders/print/${o.id}`}
          className="ml-auto shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label={t("print")}
          title={t("print")}
        >
          <Printer className="h-4 w-4" />
        </Link>
        {o.conversation_id && (
          <Link
            href={`/inbox?c=${o.conversation_id}`}
            className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={t("openChat")}
            title={t("openChat")}
          >
            <MessageSquare className="h-4 w-4" />
          </Link>
        )}
      </div>

      {children && <div className="mt-3">{children}</div>}
    </article>
  );
}

function AcceptControl({
  defaultMinutes,
  disabled,
  onAccept,
  onCancel,
  t,
}: {
  defaultMinutes: number;
  disabled: boolean;
  onAccept: (minutes: number) => void;
  onCancel: () => void;
  t: T;
}) {
  const [minutes, setMinutes] = useState(defaultMinutes);
  useEffect(() => {
     
    setMinutes(defaultMinutes);
  }, [defaultMinutes]);
  const step = (d: number) => setMinutes((m) => Math.min(240, Math.max(5, m + d)));
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between rounded-md border border-border px-2 py-1">
        <span className="text-xs text-muted-foreground">{t("readyIn")}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => step(-5)}
            className="rounded p-1 hover:bg-muted"
            aria-label={t("lessTime")}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="w-14 text-center text-sm font-semibold tabular-nums">{t("minutes", { min: minutes })}</span>
          <button
            type="button"
            onClick={() => step(5)}
            className="rounded p-1 hover:bg-muted"
            aria-label={t("moreTime")}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <ActionRow
        primary={{ label: t("accept", { min: minutes }), onClick: () => onAccept(minutes) }}
        onCancel={onCancel}
        disabled={disabled}
        t={t}
      />
    </div>
  );
}

function DispatchControl({
  riders,
  disabled,
  onDispatch,
  onCancel,
  t,
}: {
  riders: RiderOption[];
  disabled: boolean;
  onDispatch: (riderId: string | null) => void;
  onCancel: () => void;
  t: T;
}) {
  const sorted = useMemo(() => [...riders].sort((a, b) => Number(b.on_duty) - Number(a.on_duty)), [riders]);
  // The first rider on duty is pre-picked until someone chooses.
  const [picked, setPicked] = useState<string | null>(null);
  const riderId =
    picked !== null && (picked === "" || sorted.some((r) => r.id === picked))
      ? picked
      : (sorted.find((r) => r.on_duty)?.id ?? "");

  if (!sorted.length) {
    return (
      <div className="space-y-1.5">
        <ActionRow primary={{ label: t("sendRider"), onClick: () => onDispatch(null) }} onCancel={onCancel} disabled={disabled} t={t} />
        <Link href="/orders/riders" className="block text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
          {t("addRidersHint")}
        </Link>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground">
        <Bike className="h-3.5 w-3.5 shrink-0" />
        <span className="sr-only">{t("chooseRider")}</span>
        <select
          value={riderId}
          onChange={(e) => setPicked(e.target.value)}
          className="h-7 min-w-0 flex-1 bg-transparent text-sm text-foreground"
          aria-label={t("chooseRider")}
        >
          <option value="">{t("noRider")}</option>
          {sorted.map((r) => (
            <option key={r.id} value={r.id}>
              {r.on_duty ? r.name : t("riderOffDuty", { name: r.name })}
            </option>
          ))}
        </select>
      </label>
      <ActionRow
        primary={{
          label: riderId ? t("sendToRider", { name: sorted.find((r) => r.id === riderId)?.name ?? "" }) : t("sendRider"),
          onClick: () => onDispatch(riderId || null),
        }}
        onCancel={onCancel}
        disabled={disabled}
        t={t}
      />
    </div>
  );
}

function ActionRow({
  primary,
  onCancel,
  disabled,
  t,
}: {
  primary: { label: string; onClick: () => void };
  onCancel: () => void;
  disabled: boolean;
  t: T;
}) {
  return (
    <div className="flex gap-2">
      <Button className="flex-1" onClick={primary.onClick} disabled={disabled}>
        {disabled && <Loader2 className="h-4 w-4 animate-spin" />}
        {primary.label}
      </Button>
      <Button variant="ghost" onClick={onCancel} disabled={disabled} aria-label={t("cancel")} title={t("cancel")}>
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}
