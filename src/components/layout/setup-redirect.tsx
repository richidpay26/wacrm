"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAccountPlan } from "@/hooks/use-account-plan";

/**
 * A new owner who signed themselves up chooses their kind of business
 * first, so their menus, bot words and starter settings match it.
 * Renders nothing.
 */
export function SetupRedirect() {
  const plan = useAccountPlan();
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (plan?.needs_setup && pathname !== "/welcome" && !pathname.startsWith("/platform")) router.replace("/welcome");
  }, [plan?.needs_setup, pathname, router]);
  return null;
}
