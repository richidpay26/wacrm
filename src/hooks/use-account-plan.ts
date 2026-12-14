"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import type { BusinessType, OrderingVocabKey } from "@/lib/platform/presets";

export interface AccountPlan {
  business_type: BusinessType;
  /** Words on the order screens; missing in older cached answers (restaurant). */
  ordering_vocab?: OrderingVocabKey;
  is_platform_admin: boolean;
  /** A new owner who has not set up their business yet (see /welcome). */
  needs_setup?: boolean;
}

const KEY = "wacrm:plan:";

function cached(accountId: string | null | undefined): AccountPlan | null {
  if (!accountId || typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(KEY + accountId);
    return raw ? (JSON.parse(raw) as AccountPlan) : null;
  } catch {
    return null;
  }
}

/**
 * The account's plan (its business preset) and whether the user runs
 * the platform. Remembered per tab so the menu does not flicker on each
 * navigation; null until the first answer.
 */
export function useAccountPlan(): AccountPlan | null {
  const { account } = useAuth();
  const accountId = account?.id ?? null;
  const [plan, setPlan] = useState<{ id: string | null; value: AccountPlan | null }>(() => ({
    id: accountId,
    value: cached(accountId),
  }));

  useEffect(() => {
    if (!accountId) return;
    let alive = true;
    fetch("/api/account/plan", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { data?: AccountPlan } | null) => {
        if (!alive || !json?.data) return;
        try {
          window.sessionStorage.setItem(KEY + accountId, JSON.stringify(json.data));
        } catch {
          /* private mode: fine without the cache */
        }
        setPlan({ id: accountId, value: json.data });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [accountId]);

  if (plan.id !== accountId) return cached(accountId);
  return plan.value;
}
