"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { KeyRound, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMinor } from "@/lib/payments/format";
import { SetupLinkBox } from "@/components/platform/setup-link-box";
import { monthName, percent, shortDate, type Business, type Invoice } from "@/components/platform/types";
import { cn } from "@/lib/utils";
import { PRESETS_LIST } from "@/lib/platform/presets";

export default function PlatformBusinessPage() {
  const { id } = useParams<{ id: string }>();
  const [business, setBusiness] = useState<Business | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [missing, setMissing] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [making, setMaking] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/platform/businesses/${id}`, { cache: "no-store" });
    if (!res.ok) {
      setMissing(true);
      return;
    }
    const json = (await res.json()) as { data: { business: Business; invoices: Invoice[] } };
    setBusiness(json.data.business);
    setInvoices(json.data.invoices);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function newLink() {
    setMaking(true);
    try {
      const res = await fetch(`/api/platform/businesses/${id}/setup-link`, { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(json.error ?? "Could not make a link.");
      else setLink(json.data.setup_link);
    } finally {
      setMaking(false);
    }
  }

  if (missing) return <p className="p-6 text-sm text-muted-foreground">This business was not found.</p>;
  if (!business) {
    return (
      <div className="flex h-60 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold text-foreground">{business.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Owner: {business.owner_name || "No name"}, {business.owner_email || "no email"}. {business.members}{" "}
          {business.members === 1 ? "member" : "members"}. Joined {shortDate(business.created_at)}.
        </p>
      </header>

      <PlanForm key={`${business.business_type}-${business.commission_bps}-${business.name}`} business={business} onSaved={setBusiness} />

      <SubscriptionControls business={business} onSaved={setBusiness} />

      {business.managed && (
      <section className="space-y-3 rounded-lg border border-border bg-card p-5" aria-labelledby="access-h">
        <div>
          <h2 id="access-h" className="font-semibold text-foreground">Owner access</h2>
          <p className="text-sm text-muted-foreground">
            Make a one-time link that signs the owner in and asks for a new password. Use it for the first login, or when they forget their password.
          </p>
        </div>
        <Button variant="outline" onClick={newLink} disabled={making}>
          {making ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
          New setup link
        </Button>
        {link && <SetupLinkBox link={link} ownerName={business.owner_name} businessName={business.name} />}
      </section>
      )}

      <Invoices invoices={invoices} onChanged={load} />
    </div>
  );
}

function PlanForm({ business, onSaved }: { business: Business; onSaved: (b: Business) => void }) {
  const [name, setName] = useState(business.name);
  const [type, setType] = useState(business.business_type);
  const [rate, setRate] = useState(percent(business.commission_bps));
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`/api/platform/businesses/${business.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, business_type: type, commission_percent: rate }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? "Could not save.");
        return;
      }
      onSaved(json.data);
      toast.success(business.managed ? "Plan saved" : "Business put on a plan");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4 rounded-lg border border-border bg-card p-5" aria-labelledby="plan-h">
      <div>
        <h2 id="plan-h" className="font-semibold text-foreground">Plan</h2>
        <p className="text-sm text-muted-foreground">
          {business.managed
            ? "A new rate applies to invoices issued from now on. Invoices already issued keep their rate."
            : "This account signed up by itself and has no plan. Saving puts it on one."}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="p-name">Business name</Label>
          <Input id="p-name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="p-type">Kind of business</Label>
          <select
            id="p-type"
            value={type}
            onChange={(e) => setType(e.target.value as Business["business_type"])}
            className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm"
          >
            {PRESETS_LIST.map((p) => (
              <option key={p.type} value={p.type}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="p-rate">Commission (%)</Label>
          <Input id="p-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} className="w-28" />
        </div>
      </div>
      <Button type="submit" disabled={saving}>
        {saving && <Loader2 className="h-4 w-4 animate-spin" />}
        {business.managed ? "Save plan" : "Put on a plan"}
      </Button>
    </form>
  );
}

const SUB_STATE = {
  trialing: "On a free trial",
  active: "Paid",
  grace: "Payment due, bots still on",
  lapsed: "Not paid, bots paused",
  managed: "",
} as const;

function longDate(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : "";
}

/** Trial and subscription controls for the platform owner. */
function SubscriptionControls({ business, onSaved }: { business: Business; onSaved: (b: Business) => void }) {
  const [days, setDays] = useState("7");
  const [months, setMonths] = useState("1");
  const [busy, setBusy] = useState<string | null>(null);
  const sub = business.subscription ?? null;

  async function change(key: string, subscription: Record<string, unknown>, done: string) {
    setBusy(key);
    try {
      const res = await fetch(`/api/platform/businesses/${business.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? "Could not save.");
        return;
      }
      onSaved(json.data);
      toast.success(done);
    } finally {
      setBusy(null);
    }
  }

  function setMode(mode: "managed" | "subscription") {
    const ask =
      mode === "managed"
        ? `Make ${business.name} a managed business? It stops needing a subscription and its bots keep running.`
        : `Move ${business.name} to a subscription? If it has no time left, it gets a new free trial.`;
    if (window.confirm(ask)) void change("mode", { action: "set_mode", mode }, mode === "managed" ? "Now managed" : "Now on a subscription");
  }

  return (
    <section className="space-y-4 rounded-lg border border-border bg-card p-5" aria-labelledby="sub-h">
      <div>
        <h2 id="sub-h" className="font-semibold text-foreground">Subscription</h2>
        <p className="text-sm text-muted-foreground">
          {sub
            ? `${SUB_STATE[sub.state]}${sub.ends_at ? `. Runs until ${longDate(sub.ends_at)}` : ""}${
                sub.state === "trialing" || sub.state === "active" || sub.state === "grace" ? `, bots pause after ${longDate(sub.grace_ends_at)}.` : "."
              }`
            : "Managed. No subscription is needed and the bots always run."}
        </p>
      </div>

      {sub && (
        <div className="grid gap-4 sm:grid-cols-2">
          <form
            className="space-y-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void change("trial", { action: "extend_trial", days: Number(days) }, "Trial extended");
            }}
          >
            <Label htmlFor="s-days">Extend the free trial (days)</Label>
            <div className="flex gap-2">
              <Input id="s-days" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} className="w-20" />
              <Button type="submit" variant="outline" disabled={busy !== null}>
                {busy === "trial" && <Loader2 className="h-4 w-4 animate-spin" />}
                Extend trial
              </Button>
            </div>
          </form>
          <form
            className="space-y-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Number(months);
              if (window.confirm(`Add ${n} paid ${n === 1 ? "month" : "months"} to ${business.name}? Use this when they paid you outside the app.`)) {
                void change("months", { action: "add_months", months: n }, "Paid months added");
              }
            }}
          >
            <Label htmlFor="s-months">Add paid months (paid outside the app)</Label>
            <div className="flex gap-2">
              <Input id="s-months" inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} className="w-20" />
              <Button type="submit" variant="outline" disabled={busy !== null}>
                {busy === "months" && <Loader2 className="h-4 w-4 animate-spin" />}
                Add months
              </Button>
            </div>
          </form>
        </div>
      )}

      <Button variant="ghost" className="px-0 text-primary hover:bg-transparent hover:underline" disabled={busy !== null} onClick={() => setMode(sub ? "managed" : "subscription")}>
        {busy === "mode" && <Loader2 className="h-4 w-4 animate-spin" />}
        {sub ? "Make it a managed business" : "Move it to a subscription"}
      </Button>
    </section>
  );
}

function Invoices({ invoices, onChanged }: { invoices: Invoice[]; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);

  async function act(inv: Invoice, action: "paid" | "void" | "reopen") {
    let note = "";
    if (action === "paid") {
      const answer = window.prompt(`Mark ${inv.number} as paid. How was it paid? (optional, for example "bank transfer 14 Dec")`, "");
      if (answer === null) return;
      note = answer;
    } else if (action === "void" && !window.confirm(`Cancel ${inv.number}? The business will no longer see it.`)) {
      return;
    }
    setBusy(inv.id);
    try {
      const res = await fetch(`/api/platform/invoices/${inv.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(json.error ?? "Could not update the invoice.");
      await onChanged();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-2" aria-labelledby="inv-h">
      <h2 id="inv-h" className="font-semibold text-foreground">Invoices</h2>
      {invoices.length === 0 ? (
        <p className="text-sm text-muted-foreground">No invoices yet. Issue them from the Billing tab once a month has ended.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card text-sm">
          {invoices.map((inv) => (
            <li key={inv.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3", inv.status === "void" && "opacity-60")}>
              <div className="min-w-44 flex-1">
                <p className="font-medium text-foreground">
                  {inv.number}, {monthName(inv.period)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {inv.orders_count} orders, {formatMinor(inv.base_minor, inv.currency)} food at {percent(inv.rate_bps)}%
                  {inv.paid_note ? `. ${inv.paid_note}` : ""}
                </p>
              </div>
              <span className="font-semibold tabular-nums text-foreground">{formatMinor(inv.amount_minor, inv.currency)}</span>
              <span className="w-40 text-xs text-muted-foreground">
                {inv.status === "paid"
                  ? `Paid ${shortDate(inv.paid_at ?? inv.due_on)}${inv.paid_method === "paystack" ? " by Paystack" : ""}`
                  : inv.status === "void"
                    ? "Cancelled"
                    : `Due ${shortDate(inv.due_on)}${inv.pay_online ? "" : ", paid by hand"}`}
              </span>
              <div className="flex gap-1">
                {inv.status === "open" && (
                  <>
                    <Button size="sm" variant="outline" disabled={busy === inv.id} onClick={() => act(inv, "paid")}>
                      Mark paid
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy === inv.id} onClick={() => act(inv, "void")}>
                      Cancel
                    </Button>
                  </>
                )}
                {(inv.status === "void" || (inv.status === "paid" && inv.paid_method === "manual")) && (
                  <Button size="sm" variant="ghost" disabled={busy === inv.id} onClick={() => act(inv, "reopen")}>
                    Reopen
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
