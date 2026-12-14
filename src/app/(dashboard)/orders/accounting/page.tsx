"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useFormatter } from "next-intl";
import { ChevronLeft, ChevronRight, Download, Loader2, Trash2 } from "lucide-react";

import { useCan } from "@/hooks/use-can";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dayAsDate, shiftMonth, useReport } from "@/components/orders/report";
import { formatMinor } from "@/lib/payments/format";
import { localDate } from "@/lib/ordering/hours";
import { cn } from "@/lib/utils";
import { useOrdersT } from "@/hooks/use-orders-t";

const CATEGORIES = ["ingredients", "packaging", "rider", "staff", "rent", "utilities", "marketing", "other"] as const;

function thisMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

export default function OrdersAccountingPage() {
  const t = useOrdersT("accounting");
  const format = useFormatter();
  const canEdit = useCan("edit-settings");
  const [month, setMonth] = useState(thisMonth);
  const { report, error, loading, reload, loadedAt } = useReport("month", month);
  const [busy, setBusy] = useState<string | null>(null);
  // "Today" in the business's own timezone, not the browser's.
  const today = report ? localDate(new Date(), report.timezone) : new Date().toISOString().slice(0, 10);

  const money = (minor: number) => formatMinor(minor, report?.currency ?? "USD");
  const monthLabel = format.dateTime(new Date(`${month}-15T12:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });
  const riderName = (id: string) => report?.riders.find((r) => r.id === id)?.name ?? t("removedRider");

  // Days up to today only: future days of the current month stay out of the table.
  const days = useMemo(() => {
    if (!report) return [];
    return report.summary.days.filter((d) => d.date <= today || d.orders > 0).slice().reverse();
  }, [report, today]);

  const totals = report?.summary.totals;
  const net = totals ? totals.sales_minor - (report?.expenses.total_minor ?? 0) : 0;

  async function settle(riderId: string) {
    if (!loadedAt) return;
    setBusy(riderId);
    try {
      const res = await fetch(`/api/ordering/riders/${riderId}/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ before: loadedAt }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(json.error ?? t("actionError"));
      else toast.success(t("settled", { amount: money(json.data.cash_minor), name: riderName(riderId) }));
      await reload();
    } finally {
      setBusy(null);
    }
  }

  async function removeExpense(id: string) {
    if (!window.confirm(t("deleteExpenseConfirm"))) return;
    setBusy(id);
    try {
      const res = await fetch(`/api/ordering/expenses/${id}`, { method: "DELETE" });
      if (!res.ok) toast.error(t("actionError"));
      await reload();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6 p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("description")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-border">
            <Button variant="ghost" size="sm" onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label={t("previousMonth")}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="min-w-32 text-center text-sm font-medium" aria-live="polite">{monthLabel}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setMonth((m) => shiftMonth(m, 1))}
              disabled={month >= thisMonth()}
              aria-label={t("nextMonth")}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
          <a href={`/api/ordering/reports/export?period=month&month=${month}`} className={buttonVariants({ variant: "outline" })} download>
            <Download className="h-4 w-4" />
            {t("download")}
          </a>
        </div>
      </header>

      {error && !report ? (
        <p className="rounded-lg border border-status-critical/40 bg-status-critical/10 px-4 py-3 text-sm">{t("loadError")}</p>
      ) : !report || !totals ? (
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <div className={cn("space-y-6", loading && "opacity-60 transition-opacity")}>
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Figure label={t("sales")} value={money(totals.sales_minor)} strong />
            <Figure label={t("cash")} value={money(totals.cash_minor)} />
            <Figure label={t("online")} value={money(totals.online_minor)} />
            <Figure label={t("deliveryFees")} value={money(totals.delivery_minor)} />
            <Figure label={t("expenses")} value={money(report.expenses.total_minor)} />
            <Figure label={t("net")} value={money(net)} hint={t("netHint")} strong />
          </dl>

          <Card size="sm" className="px-4">
            <div>
              <h2 className="text-sm font-semibold text-foreground">{t("ridersTitle")}</h2>
              <p className="text-xs text-muted-foreground">{t("ridersHint")}</p>
            </div>
            {report.cash_held.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noCashHeld")}</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {report.cash_held.map((h) => (
                  <li key={h.rider_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
                    <span className="min-w-28 flex-1 font-medium text-foreground">{riderName(h.rider_id)}</span>
                    <span className="text-muted-foreground">{t("deliveries", { count: h.orders })}</span>
                    <span className="font-semibold tabular-nums text-foreground">{money(h.cash_minor)}</span>
                    {canEdit && (
                      <Button size="sm" variant="outline" disabled={busy === h.rider_id} onClick={() => settle(h.rider_id)}>
                        {busy === h.rider_id && <Loader2 className="h-4 w-4 animate-spin" />}
                        {t("markHandedIn")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <section aria-labelledby="days-h" className="space-y-2">
            <h2 id="days-h" className="text-sm font-semibold text-foreground">{t("byDay")}</h2>
            <div className="overflow-x-auto rounded-lg border border-border bg-card">
              <table className="w-full text-sm tabular-nums">
                <thead className="border-b border-border text-right text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-2 text-left font-medium">{t("colDay")}</th>
                    <th scope="col" className="px-4 py-2 font-medium">{t("colOrders")}</th>
                    <th scope="col" className="px-4 py-2 font-medium">{t("colFood")}</th>
                    <th scope="col" className="px-4 py-2 font-medium">{t("colFees")}</th>
                    <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">{t("colCash")}</th>
                    <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">{t("colOnline")}</th>
                    <th scope="col" className="px-4 py-2 font-medium">{t("colSales")}</th>
                    <th scope="col" className="hidden px-4 py-2 font-medium lg:table-cell">{t("colCancelled")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-right">
                  {days.map((d) => (
                    <tr key={d.date} className={d.orders === 0 && d.cancelled === 0 ? "text-muted-foreground" : "text-foreground"}>
                      <th scope="row" className="px-4 py-2 text-left font-normal">
                        {format.dateTime(dayAsDate(d.date), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}
                      </th>
                      <td className="px-4 py-2">{d.orders}</td>
                      <td className="px-4 py-2">{money(d.food_minor)}</td>
                      <td className="px-4 py-2">{money(d.delivery_minor)}</td>
                      <td className="hidden px-4 py-2 md:table-cell">{money(d.cash_minor)}</td>
                      <td className="hidden px-4 py-2 md:table-cell">{money(d.online_minor)}</td>
                      <td className="px-4 py-2 font-medium">{money(d.sales_minor)}</td>
                      <td className="hidden px-4 py-2 lg:table-cell">{d.cancelled ? `${d.cancelled} (${money(d.cancelled_minor)})` : "0"}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t-2 border-border text-right font-semibold text-foreground">
                  <tr>
                    <th scope="row" className="px-4 py-2 text-left">{t("total")}</th>
                    <td className="px-4 py-2">{totals.orders}</td>
                    <td className="px-4 py-2">{money(totals.food_minor)}</td>
                    <td className="px-4 py-2">{money(totals.delivery_minor)}</td>
                    <td className="hidden px-4 py-2 md:table-cell">{money(totals.cash_minor)}</td>
                    <td className="hidden px-4 py-2 md:table-cell">{money(totals.online_minor)}</td>
                    <td className="px-4 py-2">{money(totals.sales_minor)}</td>
                    <td className="hidden px-4 py-2 lg:table-cell">{totals.cancelled}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          <section aria-labelledby="exp-h" className="space-y-3">
            <h2 id="exp-h" className="text-sm font-semibold text-foreground">{t("expensesTitle")}</h2>
            {canEdit && <ExpenseForm key={month} month={month} today={today} currency={report.currency} onAdded={reload} />}
            {report.expenses.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noExpenses")}</p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border bg-card text-sm">
                {report.expenses.items.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
                    <span className="w-24 text-muted-foreground">
                      {format.dateTime(dayAsDate(e.spent_on), { day: "numeric", month: "short", timeZone: "UTC" })}
                    </span>
                    <span className="w-28">{t(`category.${e.category as (typeof CATEGORIES)[number]}`)}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{e.description}</span>
                    <span className="font-medium tabular-nums">{formatMinor(e.amount_minor, e.currency)}</span>
                    {canEdit && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy === e.id}
                        onClick={() => removeExpense(e.id)}
                        aria-label={t("deleteExpense")}
                        title={t("deleteExpense")}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Figure({ label, value, hint, strong }: { label: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-1 tabular-nums text-foreground", strong ? "text-xl font-semibold" : "text-lg font-medium")}>{value}</dd>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function ExpenseForm({
  month,
  today,
  currency,
  onAdded,
}: {
  month: string;
  today: string;
  currency: string;
  onAdded: () => void | Promise<void>;
}) {
  const t = useOrdersT("accounting");
  const [spentOn, setSpentOn] = useState(today.startsWith(month) ? today : `${month}-01`);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("ingredients");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/ordering/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spent_on: spentOn, category, description, amount }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? t("actionError"));
        return;
      }
      setDescription("");
      setAmount("");
      await onAdded();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={add} className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-[auto_auto_1fr_auto_auto] lg:items-end">
      <div className="space-y-1.5">
        <Label htmlFor="ex-day">{t("expenseDate")}</Label>
        <Input id="ex-day" type="date" value={spentOn} onChange={(e) => setSpentOn(e.target.value)} className="w-40" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ex-cat">{t("expenseCategory")}</Label>
        <select
          id="ex-cat"
          value={category}
          onChange={(e) => setCategory(e.target.value as (typeof CATEGORIES)[number])}
          className="h-8 w-40 rounded-lg border border-input bg-transparent px-2.5 text-sm"
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{t(`category.${c}`)}</option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ex-desc">{t("expenseDescription")}</Label>
        <Input id="ex-desc" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} placeholder={t("expenseDescriptionPlaceholder")} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ex-amt">{t("expenseAmount", { currency })}</Label>
        <Input id="ex-amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-32" />
      </div>
      <Button type="submit" disabled={saving || !amount.trim()}>
        {saving && <Loader2 className="h-4 w-4 animate-spin" />}
        {t("addExpense")}
      </Button>
    </form>
  );
}
