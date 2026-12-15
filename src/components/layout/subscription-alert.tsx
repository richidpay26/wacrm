"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { TriangleAlert } from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { subscriptionStatus, type PlanBilling } from "@/lib/platform/subscription-status";
import { buttonVariants } from "@/components/ui/button";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** How many days before the trial ends the reminder appears. */
const TRIAL_WARN_DAYS = 3;

/**
 * Above every page for self-signup businesses: the trial is ending, the
 * grace days are running, or the bots are paused. Admins get a button to
 * the Billing tab; everyone else is told to ask one. Renders nothing for
 * managed businesses or while access is fine.
 */
export function SubscriptionAlert() {
  const { accountId, canEditSettings } = useAuth();
  const t = useTranslations("SubscriptionAlert");
  const format = useFormatter();
  const [plan, setPlan] = useState<(PlanBilling & { auto_renew?: boolean }) | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (!accountId) return;
    let alive = true;
    createClient()
      .from("account_plans")
      .select("billing_mode, trial_ends_at, paid_until, auto_renew")
      .eq("account_id", accountId)
      .maybeSingle()
      .then(({ data }) => {
        if (!alive) return;
        setPlan((data as (PlanBilling & { auto_renew?: boolean }) | null) ?? null);
        setNow(Date.now());
      });
    return () => {
      alive = false;
    };
  }, [accountId]);

  if (!plan || !now) return null;
  const status = subscriptionStatus(plan, new Date(now));
  const paid = !!plan.paid_until;
  const show =
    status.state === "grace" ||
    status.state === "lapsed" ||
    (status.state === "trialing" && (status.days_left ?? 99) <= TRIAL_WARN_DAYS) ||
    (status.state === "active" && plan.auto_renew === false && (status.days_left ?? 99) <= TRIAL_WARN_DAYS);
  if (!show) return null;

  const date = (iso: string | null) => (iso ? format.dateTime(new Date(iso), { day: "numeric", month: "long" }) : "");
  const title =
    status.state === "lapsed"
      ? t("pausedTitle")
      : status.state === "grace"
        ? t(paid ? "graceTitlePaid" : "graceTitleTrial")
        : status.state === "trialing"
          ? t("trialTitle", { days: status.days_left ?? 0 })
          : t("endingTitle", { days: status.days_left ?? 0 });
  const body =
    status.state === "lapsed"
      ? t("pausedBody")
      : status.state === "grace"
        ? t("graceBody", { date: date(status.grace_ends_at) })
        : t("trialBody");

  return (
    <Alert variant={status.state === "trialing" || status.state === "active" ? "default" : "destructive"} className="mb-4">
      <TriangleAlert />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{canEditSettings ? body : `${body} ${t("askAdmin")}`}</AlertDescription>
      {canEditSettings && (
        <AlertAction>
          <Link href="/settings?tab=billing" className={buttonVariants({ size: "sm", variant: "outline" })}>
            {t("subscribe")}
          </Link>
        </AlertAction>
      )}
    </Alert>
  );
}
