"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/platform", label: "Businesses" },
  { href: "/platform/billing", label: "Billing" },
];

/** Tabs for the platform console. English only: the console is for the platform's operator. */
export function PlatformNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Platform sections" className="border-b border-border px-6">
      <ul className="-mb-px flex gap-1 overflow-x-auto">
        {TABS.map((tab) => {
          const active = tab.href === "/platform" ? pathname === "/platform" || pathname.startsWith("/platform/businesses") : pathname.startsWith(tab.href);
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex h-11 items-center border-b-2 px-3 text-sm font-medium whitespace-nowrap transition-colors",
                  active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
