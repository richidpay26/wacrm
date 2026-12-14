"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useFormatter } from "next-intl";
import { Loader2 } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BarChart } from "@/components/tremor/bar-chart";
import { KpiTile } from "@/components/dashboard/kpi-tile";
import { PeriodPicker } from "@/components/orders/period-picker";
import { dayAsDate, useReport, type PeriodKey } from "@/components/orders/report";
import { compare } from "@/lib/dashboard/overview";
import { formatMinor } from "@/lib/payments/format";
import { useOrdersT } from "@/hooks/use-orders-t";

export default function OrdersOverviewPage() {
  const t = useOrdersT("overview");
  const format = useFormatter();
  const [period, setPeriod] = useState<PeriodKey>("today");
  const { report, error, loading } = useReport(period);

  const money = (minor: number) => formatMinor(minor, report?.currency ?? "USD");
  const byHour = period === "today" || period === "yesterday";
  const salesLabel = t("chartSales");

  const chart = useMemo(() => {
    if (!report) return [];
    if (byHour) {
      const hours = report.summary.hours;
      // Trim the quiet hours either side of the first and last order.
      const busy = hours.filter((h) => h.orders > 0).map((h) => h.hour);
      const from = busy.length ? Math.max(0, Math.min(...busy) - 1) : 8;
      const to = busy.length ? Math.min(23, Math.max(...busy) + 1) : 22;
      return hours
        .filter((h) => h.hour >= from && h.hour <= to)
        .map((h) => ({ label: `${String(h.hour).padStart(2, "0")}:00`, [salesLabel]: h.sales_minor / 100 }));
    }
    return report.summary.days.map((d) => ({
      label: format.dateTime(dayAsDate(d.date), { day: "numeric", month: "short", timeZone: "UTC" }),
      [salesLabel]: d.sales_minor / 100,
    }));
  }, [report, byHour, salesLabel, format]);

  const riderName = (id: string) => report?.riders.find((r) => r.id === id)?.name ?? t("removedRider");

  return (
    <div className="space-y-6 p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {report ? t("description", { zone: report.timezone.replace(/_/g, " ") }) : t("descriptionShort")}
          </p>
        </div>
        <PeriodPicker value={period} onChange={setPeriod} />
      </header>

      {error && !report ? (
        <p className="rounded-lg border border-status-critical/40 bg-status-critical/10 px-4 py-3 text-sm">{t("loadError")}</p>
      ) : !report ? (
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <div className={loading ? "space-y-6 opacity-60 transition-opacity" : "space-y-6"}>
          {report.truncated && (
            <p className="rounded-lg border border-status-warning/40 bg-status-warning/10 px-4 py-3 text-sm">{t("truncated")}</p>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiTile
              title={t("sales")}
              info={t("salesInfo")}
              value={money(report.summary.totals.sales_minor)}
              change={compare(report.summary.totals.sales_minor, report.previous.totals.sales_minor)}
              comparisonLabel={t(`vs.${period}`)}
              footer={
                <p className="text-xs text-muted-foreground">
                  {t("salesSplit", { food: money(report.summary.totals.food_minor), fees: money(report.summary.totals.delivery_minor) })}
                </p>
              }
            />
            <KpiTile
              title={t("orders")}
              info={t("ordersInfo")}
              value={format.number(report.summary.totals.orders)}
              change={compare(report.summary.totals.orders, report.previous.totals.orders)}
              comparisonLabel={t(`vs.${period}`)}
              footer={
                <p className="text-xs text-muted-foreground">
                  {t("ordersFooter", { customers: report.summary.totals.customers, open: report.summary.totals.open })}
                </p>
              }
            />
            <KpiTile
              title={t("average")}
              info={t("averageInfo")}
              value={money(report.summary.totals.avg_order_minor)}
              change={compare(report.summary.totals.avg_order_minor, report.previous.totals.avg_order_minor)}
              comparisonLabel={t(`vs.${period}`)}
              footer={null}
            />
            <KpiTile
              title={t("cancelled")}
              info={t("cancelledInfo")}
              value={format.number(report.summary.totals.cancelled)}
              change={compare(report.summary.totals.cancelled, report.previous.totals.cancelled, true)}
              comparisonLabel={t(`vs.${period}`)}
              footer={
                report.summary.totals.cancelled > 0 ? (
                  <p className="text-xs text-muted-foreground">{t("cancelledValue", { amount: money(report.summary.totals.cancelled_minor) })}</p>
                ) : null
              }
            />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle>{byHour ? t("byHour") : t("byDay")}</CardTitle>
              </CardHeader>
              <CardContent>
                {report.summary.totals.orders === 0 ? (
                  <p className="py-16 text-center text-sm text-muted-foreground">{t("noOrders")}</p>
                ) : (
                  <BarChart
                    className="h-64"
                    data={chart}
                    index="label"
                    categories={[salesLabel]}
                    colors={["primary"]}
                    yAxisWidth={64}
                    showLegend={false}
                    valueFormatter={(v) => money(Math.round(v * 100))}
                  />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{t("topDishes")}</CardTitle>
              </CardHeader>
              <CardContent>
                {report.summary.top_items.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">{t("noOrders")}</p>
                ) : (
                  <ol className="space-y-2.5">
                    {report.summary.top_items.slice(0, 8).map((item) => {
                      const max = report.summary.top_items[0].quantity || 1;
                      return (
                        <li key={item.name} className="text-sm">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="min-w-0 truncate text-foreground">{item.name}</span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">
                              {t("dishCount", { count: item.quantity })}
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden>
                            <div className="h-full rounded-full bg-primary" style={{ width: `${(item.quantity / max) * 100}%` }} />
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Card size="sm" className="px-4">
              <h2 className="text-sm font-semibold text-foreground">{t("payments")}</h2>
              <Split
                a={{ label: t("cash"), value: report.summary.totals.cash_minor }}
                b={{ label: t("online"), value: report.summary.totals.online_minor }}
                format={money}
              />
            </Card>
            <Card size="sm" className="px-4">
              <h2 className="text-sm font-semibold text-foreground">{t("fulfilment")}</h2>
              <Split
                a={{ label: t("delivery"), value: report.summary.totals.delivery_orders }}
                b={{ label: t("pickup"), value: report.summary.totals.pickup_orders }}
                format={(n) => format.number(n)}
              />
            </Card>
            <Card size="sm" className="px-4">
              <h2 className="text-sm font-semibold text-foreground">{t("speed")}</h2>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-xs text-muted-foreground">{t("prepTime")}</dt>
                  <dd className="text-lg font-semibold tabular-nums text-foreground">
                    {report.summary.totals.avg_prep_minutes === null ? t("noData") : t("minutes", { min: report.summary.totals.avg_prep_minutes })}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t("deliveryTime")}</dt>
                  <dd className="text-lg font-semibold tabular-nums text-foreground">
                    {report.summary.totals.avg_delivery_minutes === null ? t("noData") : t("minutes", { min: report.summary.totals.avg_delivery_minutes })}
                  </dd>
                </div>
              </dl>
            </Card>
          </div>

          <Card size="sm" className="px-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">{t("cashWithRiders")}</h2>
              <Link href="/orders/accounting" className="text-sm text-primary underline underline-offset-2">
                {t("settleLink")}
              </Link>
            </div>
            {report.cash_held.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noCashHeld")}</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {report.cash_held.map((h) => (
                  <li key={h.rider_id} className="flex items-center justify-between gap-3 py-2">
                    <span className="text-foreground">{riderName(h.rider_id)}</span>
                    <span className="text-muted-foreground">{t("deliveriesCount", { count: h.orders })}</span>
                    <span className="font-semibold tabular-nums text-foreground">{money(h.cash_minor)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

function Split({
  a,
  b,
  format,
}: {
  a: { label: string; value: number };
  b: { label: string; value: number };
  format: (n: number) => string;
}) {
  const total = a.value + b.value;
  const share = total ? (a.value / total) * 100 : 0;
  return (
    <div className="space-y-2">
      <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
        {total > 0 && <div className="h-full bg-primary" style={{ width: `${share}%` }} />}
        {total > 0 && <div className="h-full flex-1 bg-primary/35" />}
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="size-2 rounded-full bg-primary" aria-hidden />
            {a.label}
          </dt>
          <dd className="font-semibold tabular-nums text-foreground">{format(a.value)}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="size-2 rounded-full bg-primary/35" aria-hidden />
            {b.label}
          </dt>
          <dd className="font-semibold tabular-nums text-foreground">{format(b.value)}</dd>
        </div>
      </dl>
    </div>
  );
}
