import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

// Shared metadata for auth pages (login / signup / forgot-password).
// None of these should be indexed — they'd compete with the marketing
// landing in SERPs and offer nothing to a searcher who hasn't already
// signed up. Each page still gets its own <title> via its own
// metadata.title override below the route group layout.
export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

// Split layout: the form on the left, and on large screens a worked
// example of the 24-hour reply window, the one idea the product is
// built around. The panel stays petrol in both modes on purpose.
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("AuthAside");
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]">
      <div className="min-w-0">{children}</div>
      <aside className="hidden flex-col justify-between bg-[#0b3c45] p-12 text-[#e6f3f4] lg:flex">
        <p className="flex items-center gap-2.5 text-base font-semibold">
          <span className="flex size-8 items-center justify-center rounded-lg bg-[#e6f3f4] text-sm font-bold text-[#0b3c45]">
            T
          </span>
          True West CRM
        </p>
        <div className="max-w-sm">
          <h2 className="text-3xl leading-tight font-semibold text-balance">{t("title")}</h2>
          <p className="mt-3 text-[15px] leading-relaxed text-[#a9cdd2]">{t("body")}</p>
          <div className="mt-8 rounded-xl bg-[#e6f3f4]/[0.07] p-4 ring-1 ring-[#e6f3f4]/10">
            <p className="text-xs text-[#a9cdd2]">{t("exampleLabel")}</p>
            <div className="mt-3 flex items-baseline justify-between gap-3">
              <p className="font-semibold">{t("exampleName")}</p>
              <p className="text-xs text-[#a9cdd2]">{t("exampleWhen")}</p>
            </div>
            <p className="mt-0.5 truncate text-sm text-[#cfe5e8]">{t("exampleMessage")}</p>
            <div className="mt-3 flex items-center gap-3">
              <div className="h-1 flex-1 rounded-full bg-[#e6f3f4]/15">
                <div className="h-full w-[6%] rounded-full bg-[#f2b544]" />
              </div>
              <span className="text-xs font-semibold text-[#f2b544] tabular-nums">{t("exampleLeft")}</span>
            </div>
          </div>
        </div>
        <p className="text-xs text-[#a9cdd2]">
          {t("credit")}{" "}
          <a href="https://twstudioz.com" className="underline underline-offset-2 hover:text-[#e6f3f4]">
            True West Studioz
          </a>
        </p>
      </aside>
    </div>
  );
}
