"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useFormatter } from "next-intl";
import { ChevronLeft, ChevronRight, Loader2, MessageSquare, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMinor } from "@/lib/payments/format";
import { cn } from "@/lib/utils";
import { useOrdersT } from "@/hooks/use-orders-t";

interface CustomerRow {
  contact_id: string;
  name: string | null;
  phone: string | null;
  orders_count: number;
  spend_minor: number;
  first_order_at: string;
  last_order_at: string;
  conversation_id: string | null;
}

const SORTS = ["spend", "orders", "recent"] as const;

function displayPhone(p: string): string {
  const digits = p.replace(/^\+/, "");
  return /^[1-9]\d{9,14}$/.test(digits) ? `+${digits}` : p;
}

export default function OrderCustomersPage() {
  const t = useOrdersT("customers");
  const format = useFormatter();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<(typeof SORTS)[number]>("spend");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<CustomerRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [currency, setCurrency] = useState("USD");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch("/api/ordering/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setCurrency(j.data.currency))
      .catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), sort });
      if (query) qs.set("q", query);
      const res = await fetch(`/api/ordering/customers?${qs}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as { data: CustomerRow[]; total: number; page_size: number };
      setRows(json.data);
      setTotal(json.total);
      setPageSize(json.page_size);
      setError(false);
    } catch {
      setError(true);
      setRows((r) => r ?? []);
    } finally {
      setLoading(false);
    }
  }, [page, sort, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const day = (iso: string) => format.dateTime(new Date(iso), { day: "numeric", month: "short", year: "numeric" });
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-5 p-6">
      <header>
        <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("description")}</p>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <form
          className="min-w-56 flex-1 space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setQuery(q.trim());
          }}
        >
          <Label htmlFor="c-q">{t("search")}</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="c-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("searchPlaceholder")} className="pl-8" />
          </div>
        </form>
        <div className="space-y-1.5">
          <Label htmlFor="c-sort">{t("sortBy")}</Label>
          <select
            id="c-sort"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as (typeof SORTS)[number]);
              setPage(1);
            }}
            className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          >
            {SORTS.map((s) => (
              <option key={s} value={s}>{t(`sort.${s}`)}</option>
            ))}
          </select>
        </div>
      </div>

      {error && <p className="rounded-lg border border-status-critical/40 bg-status-critical/10 px-4 py-3 text-sm">{t("loadError")}</p>}

      {rows === null ? (
        <div className="flex h-48 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          {query ? t("noMatch") : t("empty")}
        </p>
      ) : (
        <div className={cn("overflow-x-auto rounded-lg border border-border bg-card", loading && "opacity-60")}>
          <table className="w-full text-sm">
            <caption className="sr-only">{t("title")}</caption>
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">{t("colCustomer")}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{t("colOrders")}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{t("colSpend")}</th>
                <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">{t("colFirst")}</th>
                <th scope="col" className="px-4 py-2 font-medium">{t("colLast")}</th>
                <th scope="col" className="px-4 py-2"><span className="sr-only">{t("colChat")}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((c) => (
                <tr key={c.contact_id} className="hover:bg-muted/40">
                  <td className="px-4 py-2.5">
                    <p className="font-medium text-foreground">{c.name || t("noName")}</p>
                    {c.phone && <p className="text-xs tabular-nums text-muted-foreground">{displayPhone(c.phone)}</p>}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {c.orders_count}
                    {c.orders_count > 1 && (
                      <span className="ml-2 rounded-full bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">{t("repeat")}</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums">{formatMinor(c.spend_minor, currency)}</td>
                  <td className="hidden whitespace-nowrap px-4 py-2.5 text-muted-foreground md:table-cell">{day(c.first_order_at)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">{day(c.last_order_at)}</td>
                  <td className="px-4 py-2.5 text-right">
                    {c.conversation_id && (
                      <Link
                        href={`/inbox?c=${c.conversation_id}`}
                        className="inline-flex rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        aria-label={t("openChat", { name: c.name || t("noName") })}
                        title={t("openChat", { name: c.name || t("noName") })}
                      >
                        <MessageSquare className="size-4" />
                      </Link>
                    )}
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
    </div>
  );
}
