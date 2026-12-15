"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Building2, Loader2, Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMinor } from "@/lib/payments/format";
import { SetupLinkBox } from "@/components/platform/setup-link-box";
import { monthName, percent, type Business } from "@/components/platform/types";
import { cn } from "@/lib/utils";
import { PRESETS_LIST, presetFor } from "@/lib/platform/presets";

const SELECT = "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm";

function zones(): string[] {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return ["UTC"];
  }
}

const SUB_LABEL = { trialing: "Free trial", active: "Paid", grace: "Payment due", lapsed: "Paused, not paid", managed: "" } as const;

/** Second line of the Plan cell: commission for managed businesses, subscription state for self sign-ups. */
function planLine(b: Business): string {
  if (b.subscription) {
    const s = b.subscription;
    const until = s.ends_at ? new Date(s.ends_at).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "";
    return s.state === "trialing" || s.state === "active" ? `${SUB_LABEL[s.state]} until ${until}` : SUB_LABEL[s.state];
  }
  return b.managed ? `${percent(b.commission_bps)}% commission` : "No plan";
}

async function fetchBusinesses(): Promise<Business[] | null> {
  try {
    const res = await fetch("/api/platform/businesses", { cache: "no-store" });
    if (!res.ok) return null;
    return ((await res.json()) as { data: Business[] }).data;
  } catch {
    return null;
  }
}

export default function PlatformBusinessesPage() {
  const [businesses, setBusinesses] = useState<Business[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ link: string; owner: string; business: string; id: string } | null>(null);

  const load = useCallback(async () => {
    const data = await fetchBusinesses();
    if (data) setBusinesses(data);
    setFailed(!data);
  }, []);

  useEffect(() => {
    let alive = true;
    fetchBusinesses().then((data) => {
      if (!alive) return;
      if (data) setBusinesses(data);
      setFailed(!data);
    });
    return () => {
      alive = false;
    };
  }, []);

  const managed = businesses?.filter((b) => b.managed) ?? [];
  const others = businesses?.filter((b) => !b.managed) ?? [];

  return (
    <div className="space-y-6 p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Businesses</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Every business on the platform, how far each is with setup, and what it owes this month.
          </p>
        </div>
        {!creating && (
          <Button
            onClick={() => {
              setCreated(null);
              setCreating(true);
            }}
          >
            <Plus className="h-4 w-4" />
            New business
          </Button>
        )}
      </header>

      {creating && (
        <CreateBusiness
          onCancel={() => setCreating(false)}
          onCreated={(c) => {
            setCreating(false);
            setCreated(c);
            void load();
          }}
        />
      )}

      {created && (
        <div className="space-y-2">
          <p className="text-sm text-foreground">
            <span className="font-medium">{created.business}</span> is ready.{" "}
            <Link href={`/platform/businesses/${created.id}`} className="text-primary underline underline-offset-2">
              Open its page
            </Link>
          </p>
          <SetupLinkBox link={created.link} ownerName={created.owner} businessName={created.business} />
        </div>
      )}

      {failed && !businesses ? (
        <p className="text-sm text-muted-foreground">Could not load the businesses. Refresh the page to try again.</p>
      ) : !businesses ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          <BusinessTable title="On a plan" rows={managed} empty="No businesses on a plan yet. Create one with New business." />
          {others.length > 0 && (
            <BusinessTable
              title="Other accounts"
              hint="Signed up by themselves. Open one to put it on a plan."
              rows={others}
              empty=""
            />
          )}
        </>
      )}
    </div>
  );
}

function BusinessTable({ title, hint, rows, empty }: { title: string; hint?: string; rows: Business[]; empty: string }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <div>
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          <Building2 className="mx-auto mb-2 h-6 w-6" />
          {empty}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">Business</th>
                <th scope="col" className="px-4 py-2 font-medium">Plan</th>
                <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">Setup</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">This month</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Unpaid</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((b) => (
                <tr key={b.id} className="align-top">
                  <td className="px-4 py-3">
                    <Link href={`/platform/businesses/${b.id}`} className="font-medium text-foreground hover:text-primary hover:underline">
                      {b.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">{b.owner_email || "No owner email"}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-foreground">{presetFor(b.business_type).label}</p>
                    <p className="text-xs text-muted-foreground">{planLine(b)}</p>
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    <Flag ok={b.whatsapp === "connected"} label={b.whatsapp === "connected" ? "WhatsApp connected" : b.whatsapp === "disconnected" ? "WhatsApp disconnected" : "No WhatsApp yet"} />
                    {presetFor(b.business_type).ordering && (
                      <Flag ok={b.ordering_enabled} label={b.ordering_enabled ? "Taking orders" : "Ordering off"} />
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {b.month_lines.length === 0 ? (
                      <span className="text-muted-foreground">No completed orders</span>
                    ) : (
                      b.month_lines.map((l) => (
                        <p key={l.currency}>
                          <span className="text-foreground">{formatMinor(l.amount_minor, l.currency)}</span>
                          <span className="block text-xs text-muted-foreground">
                            {l.orders} orders, {formatMinor(l.base_minor, l.currency)} food
                          </span>
                        </p>
                      ))
                    )}
                    <p className="text-[11px] text-muted-foreground">{monthName(b.month)} so far</p>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {b.unpaid.count === 0 ? (
                      <span className="text-muted-foreground">Nothing</span>
                    ) : (
                      Object.entries(b.unpaid.by_currency).map(([cur, amt]) => (
                        <p key={cur} className="font-medium text-foreground">
                          {formatMinor(amt, cur)}
                        </p>
                      ))
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Flag({ ok, label }: { ok: boolean; label: string }) {
  return (
    <p className="flex items-center gap-1.5 text-xs">
      <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", ok ? "bg-status-good" : "bg-muted-foreground/50")} />
      <span className={ok ? "text-foreground" : "text-muted-foreground"}>{label}</span>
    </p>
  );
}

function CreateBusiness({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (c: { link: string; owner: string; business: string; id: string }) => void;
}) {
  const allZones = useMemo(zones, []);
  const [form, setForm] = useState({
    business_name: "",
    owner_name: "",
    owner_email: "",
    business_type: "restaurant",
    commission_percent: "5",
    currency: "GHS",
    timezone: "Africa/Accra",
  });
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/platform/businesses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? "Could not create the business.");
        return;
      }
      onCreated({ link: json.data.setup_link, owner: form.owner_name, business: form.business_name, id: json.data.id });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-lg border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-foreground">New business</h2>
          <p className="text-sm text-muted-foreground">
            Creates the owner&apos;s login and their own dashboard. They connect their WhatsApp number from Settings once they are in.
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} aria-label="Cancel">
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="nb-name" label="Business name">
          <Input id="nb-name" required maxLength={60} value={form.business_name} onChange={set("business_name")} placeholder="Mama's Kitchen" />
        </Field>
        <Field id="nb-type" label="Kind of business" hint={presetFor(form.business_type).description}>
          <select id="nb-type" className={SELECT} value={form.business_type} onChange={set("business_type")}>
            {PRESETS_LIST.map((p) => (
              <option key={p.type} value={p.type}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <Field id="nb-owner" label="Owner's name">
          <Input id="nb-owner" required maxLength={80} value={form.owner_name} onChange={set("owner_name")} />
        </Field>
        <Field id="nb-email" label="Owner's email" hint="They sign in with this. It must not already have a login here.">
          <Input id="nb-email" type="email" required value={form.owner_email} onChange={set("owner_email")} />
        </Field>
        <Field id="nb-rate" label="Commission (%)" hint="Of each completed order's food total. Delivery fees are not counted.">
          <Input id="nb-rate" inputMode="decimal" required value={form.commission_percent} onChange={set("commission_percent")} className="w-28" />
        </Field>
        <Field id="nb-cur" label="Currency" hint="3-letter code, for example GHS, NGN, USD or AED.">
          <Input
            id="nb-cur"
            required
            maxLength={3}
            value={form.currency}
            onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))}
            className="w-28 uppercase"
          />
        </Field>
        {presetFor(form.business_type).ordering && (
          <Field id="nb-tz" label="Timezone" hint="Opening hours, reports and invoices follow it.">
            <select id="nb-tz" className={SELECT} value={form.timezone} onChange={set("timezone")}>
              {allZones.map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Create business
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
