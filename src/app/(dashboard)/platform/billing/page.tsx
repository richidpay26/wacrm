"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatMinor } from "@/lib/payments/format";
import { shiftMonth } from "@/components/orders/report";
import { monthName, percent, type CommissionLine, type Invoice } from "@/components/platform/types";

interface Row {
  account_id: string;
  name: string;
  commission_bps: number;
  ended: boolean;
  truncated: boolean;
  lines: CommissionLine[];
  invoices: Invoice[];
}

const thisMonth = () => new Date().toISOString().slice(0, 7);

export default function PlatformBillingPage() {
  // Last month by default: that is the one ready to invoice.
  const [month, setMonth] = useState(() => shiftMonth(thisMonth(), -1));
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [issuing, setIssuing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/platform/invoices?month=${month}`, { cache: "no-store" });
      if (!res.ok) {
        toast.error("Could not load the month.");
        return;
      }
      const json = (await res.json()) as { data: { rows: Row[] } };
      setRows(json.data.rows);
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    void load();
  }, [load]);

  const toIssue = (rows ?? []).filter(
    (r) => r.ended && r.lines.some((l) => l.amount_minor > 0 && !r.invoices.some((i) => i.currency === l.currency && i.status !== "void")),
  );

  async function issue() {
    if (!window.confirm(`Issue ${monthName(month)} invoices to ${toIssue.length} ${toIssue.length === 1 ? "business" : "businesses"}?`)) return;
    setIssuing(true);
    try {
      const res = await fetch("/api/platform/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? "Could not issue the invoices.");
        return;
      }
      const results = (json.data.results ?? []) as { outcome: string }[];
      const made = results.filter((r) => r.outcome === "issued" || r.outcome === "reissued").length;
      toast.success(made ? `Issued invoices to ${made} ${made === 1 ? "business" : "businesses"}` : "Nothing new to issue");
      await load();
    } finally {
      setIssuing(false);
    }
  }

  return (
    <div className="space-y-6 p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Billing</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Commission on each business&apos;s completed orders for the month, in its own timezone. Issue once the month has ended; businesses see their invoices under Settings, Billing.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-border">
            <Button variant="ghost" size="sm" onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label="Previous month">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="min-w-32 text-center text-sm font-medium" aria-live="polite">{monthName(month)}</span>
            <Button variant="ghost" size="sm" onClick={() => setMonth((m) => shiftMonth(m, 1))} disabled={month >= thisMonth()} aria-label="Next month">
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
          <Button onClick={issue} disabled={issuing || loading || toIssue.length === 0}>
            {issuing && <Loader2 className="h-4 w-4 animate-spin" />}
            Issue invoices
          </Button>
        </div>
      </header>

      {!rows ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No businesses are on a plan yet.</p>
      ) : (
        <div className={loading ? "opacity-60 transition-opacity" : undefined}>
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full text-sm tabular-nums">
              <thead className="border-b border-border text-right text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-2 text-left font-medium">Business</th>
                  <th scope="col" className="px-4 py-2 font-medium">Orders</th>
                  <th scope="col" className="px-4 py-2 font-medium">Food total</th>
                  <th scope="col" className="px-4 py-2 font-medium">Rate</th>
                  <th scope="col" className="px-4 py-2 font-medium">Commission</th>
                  <th scope="col" className="px-4 py-2 text-left font-medium">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-right">
                {rows.flatMap((r) => {
                  const lines = r.lines.length ? r.lines : [null];
                  return lines.map((l, i) => {
                    const inv = l ? r.invoices.find((x) => x.currency === l.currency) : undefined;
                    return (
                      <tr key={`${r.account_id}-${l?.currency ?? "none"}`}>
                        <th scope="row" className="px-4 py-2.5 text-left font-normal">
                          {i === 0 && (
                            <Link href={`/platform/businesses/${r.account_id}`} className="font-medium text-foreground hover:text-primary hover:underline">
                              {r.name}
                            </Link>
                          )}
                        </th>
                        <td className="px-4 py-2.5">{l ? l.orders : 0}</td>
                        <td className="px-4 py-2.5">{l ? formatMinor(l.base_minor, l.currency) : ""}</td>
                        <td className="px-4 py-2.5">{percent(r.commission_bps)}%</td>
                        <td className="px-4 py-2.5 font-medium text-foreground">{l ? formatMinor(l.amount_minor, l.currency) : ""}</td>
                        <td className="px-4 py-2.5 text-left text-xs">
                          {!l ? (
                            <span className="text-muted-foreground">No completed orders</span>
                          ) : inv && inv.status !== "void" ? (
                            <span className={inv.status === "paid" ? "text-status-good" : "text-foreground"}>
                              {inv.number}, {inv.status === "paid" ? "paid" : "unpaid"}
                            </span>
                          ) : !r.ended ? (
                            <span className="text-muted-foreground">Month not over</span>
                          ) : l.amount_minor === 0 ? (
                            <span className="text-muted-foreground">Nothing to bill</span>
                          ) : (
                            <span className="text-muted-foreground">Not issued</span>
                          )}
                          {r.truncated && i === 0 && <span className="block text-status-critical">Over 20,000 orders: figures cut short</span>}
                        </td>
                      </tr>
                    );
                  });
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
