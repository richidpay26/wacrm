import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { LEGAL } from "@/lib/legal";

// Public legal pages (privacy, terms, data deletion). They must be reachable
// signed out: Meta and payment providers link to them from app review.
// The documents are English only.
// Indexable: the root layout says noindex for the app, these are public.
export const metadata: Metadata = {
  robots: { index: true, follow: true },
};

export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-5">
          <Link href="/" className="flex items-center gap-2.5 font-semibold">
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">
              T
            </span>
            {LEGAL.product}
          </Link>
          <Link href="/login" className="text-sm font-medium text-primary hover:underline">
            Sign in
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-12 sm:py-16">
        {children}
      </main>
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-3xl flex-wrap gap-x-5 gap-y-2 px-5 py-6 text-sm text-muted-foreground">
          <span>
            &copy; {new Date().getFullYear()} {LEGAL.operator}
          </span>
          <span className="ml-auto">
            Developed by{" "}
            <a href="https://twstudioz.com" className="text-foreground underline underline-offset-2">
              True West Studioz
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}
