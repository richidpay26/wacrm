"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/orders", key: "board" },
  { href: "/orders/overview", key: "overview" },
  { href: "/orders/history", key: "history" },
  { href: "/orders/customers", key: "customers" },
  { href: "/orders/accounting", key: "accounting" },
  { href: "/orders/riders", key: "riders" },
  { href: "/orders/menu", key: "menu" },
] as const;

/** The Orders area's own tabs: the live board, the business pages and the setup pages. */
export function OrdersNav() {
  const t = useTranslations("Orders.nav");
  const pathname = usePathname();
  return (
    <nav aria-label={t("label")} className="border-b border-border px-6">
      <ul className="-mb-px flex gap-1 overflow-x-auto">
        {TABS.map((tab) => {
          const active = tab.href === "/orders" ? pathname === "/orders" : pathname.startsWith(tab.href);
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm transition-colors",
                  active
                    ? "border-primary font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {t(tab.key)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
