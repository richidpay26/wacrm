"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useFormatter } from "next-intl";
import { ChevronLeft, ChevronRight, Loader2, MapPin, MessageSquare, Phone, Printer, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatMinor } from "@/lib/payments/format";
import { cn } from "@/lib/utils";
import { useOrdersT } from "@/hooks/use-orders-t";

interface HistoryOrder {
  id: string;
  order_number: number | null;
  status: string;
  fulfilment: "delivery" | "pickup" | null;
  address: string | null;
  location_lat: number | null;
  location_lng: number | null;
  contact_phone: string | null;
  payment_method: "online" | "cash" | "transfer" | null;
  payment_status: "unpaid" | "paid";
  note: string | null;
  currency: string;
  subtotal_minor: number;
  delivery_fee_minor: number;
  total_minor: number;
  placed_at: string;
  accepted_at: string | null;
  ready_at: string | null;
  dispatched_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cash_settled_at: string | null;
  conversation_id: string | null;
  contact: { id: string; name: string | null; phone: string | null } | null;
  rider: { id: string; name: string } | null;
  order_items: { id: string; name: string; quantity: number; unit_price_minor: number }[];
}

const STATUSES = ["open", "completed", "cancelled", "awaiting_payment"] as const;

const STATUS_TONE: Record<string, string> = {
  completed: "border-status-good/40 bg-status-good/10 text-status-good",
  cancelled: "border-status-critical/40 bg-status-critical/10 text-status-critical",
  awaiting_payment: "border-status-warning/40 bg-status-warning/10 text-status-warning",
};

function displayPhone(p: string): string {
  return /^[1-9]\d{9,14}$/.test(p) ? `+${p}` : p;
}

export default function OrderHistoryPage() {
  const t = useOrdersT("history");
  const ts = useOrdersT("status");
  const format = useFormatter();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<HistoryOrder[] | null>(null);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [timezone, setTimezone] = useState("UTC");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<HistoryOrder | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page) });
      if (query) qs.set("q", query);
      if (status) qs.set("status", status);
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      const res = await fetch(`/api/ordering/history?${qs}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as { data: HistoryOrder[]; total: number; page_size: number; timezone: string };
      setRows(json.data);
      setTotal(json.total);
      setPageSize(json.page_size);
      setTimezone(json.timezone);
      setError(false);
    } catch {
      setError(true);
      setRows((r) => r ?? []);
    } finally {
      setLoading(false);
    }
  }, [page, query, status, from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const when = (iso: string) =>
    format.dateTime(new Date(iso), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: timezone });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const statusLabel = (s: string) => ts(s as "completed");

  function search(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    setQuery(q.trim());
  }

  return (
    <div className="space-y-5 p-6">
      <header>
        <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("description")}</p>
      </header>

      <form onSubmit={search} className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1 space-y-1.5">
          <Label htmlFor="h-q">{t("search")}</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="h-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("searchPlaceholder")} className="pl-8" />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="h-status">{t("statusFilter")}</Label>
          <select
            id="h-status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          >
            <option value="">{t("allStatuses")}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>{s === "open" ? t("openOrders") : statusLabel(s)}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="h-from">{t("from")}</Label>
          <Input id="h-from" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="w-40" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="h-to">{t("to")}</Label>
          <Input id="h-to" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="w-40" />
        </div>
        <Button type="submit" variant="outline">{t("searchButton")}</Button>
      </form>

      {error && <p className="rounded-lg border border-status-critical/40 bg-status-critical/10 px-4 py-3 text-sm">{t("loadError")}</p>}

      {rows === null ? (
        <div className="flex h-48 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <div className={cn("overflow-x-auto rounded-lg border border-border bg-card", loading && "opacity-60")}>
          <table className="w-full text-sm">
            <caption className="sr-only">{t("title")}</caption>
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">{t("colOrder")}</th>
                <th scope="col" className="px-4 py-2 font-medium">{t("colPlaced")}</th>
                <th scope="col" className="px-4 py-2 font-medium">{t("colCustomer")}</th>
                <th scope="col" className="hidden px-4 py-2 font-medium lg:table-cell">{t("colItems")}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{t("colTotal")}</th>
                <th scope="col" className="px-4 py-2 font-medium">{t("colStatus")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((o) => (
                <tr key={o.id} className="hover:bg-muted/40">
                  <td className="px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => setOpen(o)}
                      className="font-semibold tabular-nums text-primary underline-offset-2 hover:underline"
                      aria-label={t("openOrder", { ref: `#${o.order_number ?? ""}` })}
                    >
                      #{o.order_number}
                    </button>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">{when(o.placed_at)}</td>
                  <td className="max-w-48 truncate px-4 py-2.5 text-foreground">{o.contact?.name || o.contact?.phone || t("customer")}</td>
                  <td className="hidden max-w-80 truncate px-4 py-2.5 text-muted-foreground lg:table-cell">
                    {o.order_items.map((i) => `${i.quantity} x ${i.name}`).join(", ")}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-foreground">{formatMinor(o.total_minor, o.currency)}</td>
                  <td className="px-4 py-2.5">
                    <span className={cn("whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium", STATUS_TONE[o.status] ?? "border-border bg-muted text-muted-foreground")}>
                      {statusLabel(o.status)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {total > pageSize && (
        <nav aria-label={t("pages")} className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{t("showing", { from: (page - 1) * pageSize + 1, to: Math.min(total, page * pageSize), total })}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft className="h-4 w-4" />
              {t("previous")}
            </Button>
            <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
              {t("next")}
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </nav>
      )}

      <Sheet open={!!open} onOpenChange={(v) => !v && setOpen(null)}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
          {open && (
            <>
              <SheetHeader>
                <SheetTitle>{t("orderTitle", { ref: `#${open.order_number ?? ""}` })}</SheetTitle>
                <SheetDescription>
                  {statusLabel(open.status)}, {when(open.placed_at)}
                </SheetDescription>
              </SheetHeader>
              <div className="space-y-5 px-4 pb-6 text-sm">
                <section>
                  <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{t("items")}</h3>
                  <ul className="space-y-1">
                    {open.order_items.map((i) => (
                      <li key={i.id} className="flex justify-between gap-3">
                        <span>{i.quantity} x {i.name}</span>
                        <span className="tabular-nums">{formatMinor(i.unit_price_minor * i.quantity, open.currency)}</span>
                      </li>
                    ))}
                  </ul>
                  {open.note && <p className="mt-2 rounded-md bg-muted px-2 py-1">{t("note", { note: open.note })}</p>}
                  <dl className="mt-3 space-y-1 border-t border-border pt-2">
                    {open.delivery_fee_minor > 0 && (
                      <div className="flex justify-between text-muted-foreground">
                        <dt>{t("deliveryFee")}</dt>
                        <dd className="tabular-nums">{formatMinor(open.delivery_fee_minor, open.currency)}</dd>
                      </div>
                    )}
                    <div className="flex justify-between font-semibold">
                      <dt>{t("total")}</dt>
                      <dd className="tabular-nums">{formatMinor(open.total_minor, open.currency)}</dd>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <dt>{t("payment")}</dt>
                      <dd>
                        {open.payment_method === "online" ? t("paidOnline") : open.payment_method === "transfer" ? t("bankTransfer") : t("cash")}
                        {open.payment_method === "cash" && open.cash_settled_at ? `, ${t("handedIn")}` : ""}
                      </dd>
                    </div>
                  </dl>
                </section>

                <section>
                  <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{t("customerTitle")}</h3>
                  <p className="font-medium">{open.contact?.name || t("customer")}</p>
                  {(open.contact_phone || open.contact?.phone) && (
                    <a href={`tel:${displayPhone(open.contact_phone || open.contact?.phone || "")}`} className="mt-1 flex items-center gap-1.5 text-muted-foreground hover:text-foreground">
                      <Phone className="size-3.5" />
                      {displayPhone(open.contact_phone || open.contact?.phone || "")}
                    </a>
                  )}
                  <p className="mt-2">{open.fulfilment === "pickup" ? t("pickup") : t("deliveryTo", { address: open.address ?? "" })}</p>
                  {open.location_lat !== null && open.location_lng !== null && (
                    <a
                      href={`https://maps.google.com/?q=${open.location_lat},${open.location_lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex items-center gap-1.5 text-primary underline underline-offset-2"
                    >
                      <MapPin className="size-3.5" />
                      {t("openMap")}
                    </a>
                  )}
                  {open.rider && <p className="mt-2 text-muted-foreground">{t("rider", { name: open.rider.name })}</p>}
                  {open.conversation_id && (
                    <Link href={`/inbox?c=${open.conversation_id}`} className="mt-3 inline-flex items-center gap-1.5 text-primary underline underline-offset-2">
                      <MessageSquare className="size-3.5" />
                      {t("openChat")}
                    </Link>
                  )}
                  {!["cart", "awaiting_payment"].includes(open.status) && (
                    <Link href={`/orders/print/${open.id}`} className="mt-2 flex w-fit items-center gap-1.5 text-primary underline underline-offset-2">
                      <Printer className="size-3.5" />
                      {t("print")}
                    </Link>
                  )}
                </section>

                <section>
                  <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{t("timeline")}</h3>
                  <ol className="space-y-1">
                    {(
                      [
                        ["placed", open.placed_at],
                        ["accepted", open.accepted_at],
                        ["ready", open.ready_at],
                        ["out_for_delivery", open.dispatched_at],
                        ["completed", open.completed_at],
                        ["cancelled", open.cancelled_at],
                      ] as const
                    )
                      .filter(([, at]) => at)
                      .map(([key, at]) => (
                        <li key={key} className="flex justify-between gap-3">
                          <span>{statusLabel(key)}</span>
                          <span className="tabular-nums text-muted-foreground">{when(at as string)}</span>
                        </li>
                      ))}
                  </ol>
                </section>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
