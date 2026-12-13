"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { isWindowClosing } from "@/lib/inbox/inbox-filters";
import type { Conversation } from "@/types";

/**
 * How many conversations still owe a reply with under two hours of the
 * 24-hour window left. Shown on the sidebar's Inbox row so a closing
 * window is visible from anywhere in the app.
 *
 * Only conversations whose last inbound message landed 22 to 24 hours
 * ago can qualify, so the query stays small. Re-checked every minute:
 * the answer changes with the clock even when no row changes.
 */
export function useClosingCount(): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    const load = async () => {
      const now = Date.now();
      const from = new Date(now - 24 * 3_600_000).toISOString();
      const to = new Date(now - 22 * 3_600_000).toISOString();
      const { data, error } = await supabase
        .from("conversations")
        .select("id, status, last_inbound_at, last_reply_at")
        .neq("status", "closed")
        .gte("last_inbound_at", from)
        .lte("last_inbound_at", to)
        .limit(500);
      if (cancelled || error || !data) return;
      setCount(
        (data as Conversation[]).filter((c) => isWindowClosing(c, Date.now())).length,
      );
    };

    load();
    const id = window.setInterval(load, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  return count;
}
