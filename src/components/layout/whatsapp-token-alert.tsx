"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { TriangleAlert } from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { tokenExpiryState } from "@/lib/whatsapp/token-expiry";
import { buttonVariants } from "@/components/ui/button";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";

/**
 * Warns admins, above every page, when the WhatsApp token from
 * one-click connect is about to expire or has expired. Meta fixes those
 * tokens at 60 days; once one lapses, messages still arrive but replies
 * fail. Renders nothing otherwise, and nothing for non-admins (they
 * can't reconnect).
 */
export function WhatsAppTokenAlert() {
  const { accountId, canEditSettings } = useAuth();
  const t = useTranslations("WhatsAppTokenAlert");
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (!accountId || !canEditSettings) return;
    let alive = true;
    createClient()
      .from("whatsapp_config")
      .select("token_expires_at")
      .eq("account_id", accountId)
      .maybeSingle()
      .then(({ data }) => {
        if (!alive) return;
        setExpiresAt((data as { token_expires_at?: string | null } | null)?.token_expires_at ?? null);
        setNow(Date.now());
      });
    return () => {
      alive = false;
    };
  }, [accountId, canEditSettings]);

  if (!canEditSettings || !expiresAt || !now) return null;
  const state = tokenExpiryState(expiresAt, now);
  if (state.kind === "ok") return null;

  return (
    <Alert variant={state.kind === "expired" ? "destructive" : "default"} className="mb-4">
      <TriangleAlert />
      <AlertTitle>
        {state.kind === "expired"
          ? t("expiredTitle")
          : t("soonTitle", { days: state.daysLeft })}
      </AlertTitle>
      <AlertDescription>
        {state.kind === "expired" ? t("expiredBody") : t("soonBody")}
      </AlertDescription>
      <AlertAction>
        <Link
          href="/settings?tab=whatsapp"
          className={buttonVariants({ size: "sm", variant: "outline" })}
        >
          {t("reconnect")}
        </Link>
      </AlertAction>
    </Alert>
  );
}
