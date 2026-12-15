"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const PAGES = [
  { href: "/privacy", label: "Privacy policy" },
  { href: "/terms", label: "Terms of service" },
  { href: "/refunds", label: "Refunds and cancellation" },
  { href: "/data-deletion", label: "Delete your data" },
  { href: "/contact", label: "Contact" },
];

export function LegalNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Legal pages" className="mt-8 flex flex-wrap gap-2 border-b border-border pb-6">
      {PAGES.map((p) => {
        const here = pathname === p.href;
        return (
          <Link
            key={p.href}
            href={p.href}
            aria-current={here ? "page" : undefined}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors",
              here
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground ring-1 ring-border hover:text-foreground hover:ring-input",
            )}
          >
            {p.label}
          </Link>
        );
      })}
    </nav>
  );
}
