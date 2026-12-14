"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { PeriodKey } from "./report";

const KEYS: PeriodKey[] = ["today", "yesterday", "7d", "30d"];

export function PeriodPicker({ value, onChange }: { value: PeriodKey; onChange: (p: PeriodKey) => void }) {
  const t = useTranslations("Orders.period");
  return (
    <div role="radiogroup" aria-label={t("label")} className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
      {KEYS.map((k) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className={cn(
            "rounded-md px-3 py-1 text-sm transition-colors",
            value === k ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {t(k)}
        </button>
      ))}
    </div>
  );
}
