"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { useAccountPlan } from "@/hooks/use-account-plan";

type Values = Record<string, string | number | Date>;

/**
 * Translations for the order screens that follow the business preset.
 * Restaurants read `Orders.<ns>` as before; shops and pharmacies read
 * `OrdersRetail.<ns>.<key>` first where it exists (products instead of
 * the menu, the team instead of the kitchen) and fall back to Orders.
 */
export function useOrdersT(ns: string): (key: string, values?: Values) => string {
  const base = useTranslations(`Orders.${ns}`);
  const retail = useTranslations("OrdersRetail");
  const plan = useAccountPlan();
  const isRetail = plan?.ordering_vocab === "retail";
  return useCallback(
    (key: string, values?: Values) => {
      const k = `${ns}.${key}`;
      if (isRetail && retail.has(k)) return retail(k, values);
      return base(key, values);
    },
    [base, retail, isRetail, ns],
  );
}
