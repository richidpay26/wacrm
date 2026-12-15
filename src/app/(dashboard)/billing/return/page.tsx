"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";

type Result = "paid" | "already_paid" | "pending" | "mismatch" | "not_found" | "unavailable" | "error";

export default function BillingReturnPage() {
  return (
    <Suspense fallback={null}>
      <BillingReturn />
    </Suspense>
  );
}

/** Where Paystack sends a business after paying an invoice. The server asks Paystack; the URL proves nothing. */
function BillingReturn() {
  const t = useTranslations("Settings.billing.return");
  const format = useFormatter();
  const params = useSearchParams();
  const reference = params.get("reference") ?? params.get("trxref") ?? "";
  const [result, setResult] = useState<Result | null>(null);
  const [number, setNumber] = useState<string | null>(null);
  const [paidUntil, setPaidUntil] = useState<string | null>(null);
  const [isSub, setIsSub] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/billing/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { data?: { result: Result; number: string | null; subscription?: boolean; paid_until?: string | null } } | null) => {
        if (!alive) return;
        setResult(json?.data?.result ?? "error");
        setNumber(json?.data?.number ?? null);
        setIsSub(!!json?.data?.subscription);
        setPaidUntil(json?.data?.paid_until ?? null);
      })
      .catch(() => alive && setResult("error"));
    return () => {
      alive = false;
    };
  }, [reference]);

  const good = result === "paid" || result === "already_paid";
  const waiting = result === "pending";
  const Icon = result === null ? Loader2 : good ? CheckCircle2 : waiting ? Clock : XCircle;

  return (
    <div className="mx-auto max-w-md p-6 pt-16 text-center">
      <Icon
        className={
          result === null
            ? "mx-auto h-10 w-10 animate-spin text-muted-foreground"
            : good
              ? "mx-auto h-10 w-10 text-status-good"
              : waiting
                ? "mx-auto h-10 w-10 text-muted-foreground"
                : "mx-auto h-10 w-10 text-status-critical"
        }
        aria-hidden="true"
      />
      <h1 className="mt-4 text-xl font-semibold text-foreground" aria-live="polite">
        {result === null ? t("checking") : good ? t("paidTitle") : waiting ? t("pendingTitle") : t("failedTitle")}
      </h1>
      {result !== null && (
        <p className="mt-2 text-sm text-muted-foreground">
          {good
            ? isSub
              ? paidUntil
                ? t("subPaidBody", { date: format.dateTime(new Date(paidUntil), { day: "numeric", month: "long", year: "numeric" }) })
                : t("subPaidBodyShort")
              : t("paidBody", { number: number ?? "" })
            : waiting ? t("pendingBody") : t("failedBody")}
        </p>
      )}
      <Link href="/settings?tab=billing" className={buttonVariants({ variant: "outline", className: "mt-6" })}>
        {t("back")}
      </Link>
    </div>
  );
}
