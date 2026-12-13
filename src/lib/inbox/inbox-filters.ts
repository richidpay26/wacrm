import type { Conversation, ConversationStatus } from "@/types";

export const INBOX_FILTERS = [
  "all",
  "unread",
  "waiting",
  "unassigned",
  "expiring",
  "open",
  "pending",
  "closed",
] as const;

export type InboxFilter = (typeof INBOX_FILTERS)[number];

const WINDOW_MS = 24 * 60 * 60 * 1000;
const EXPIRING_WITHIN_MS = 2 * 60 * 60 * 1000;

export function parseInboxFilter(raw: string | null | undefined): InboxFilter {
  return (INBOX_FILTERS as readonly string[]).includes(raw ?? "")
    ? (raw as InboxFilter)
    : "all";
}

export function isAwaitingReply(c: Conversation): boolean {
  if (c.status === "closed" || !c.last_inbound_at) return false;
  if (!c.last_reply_at) return true;
  return new Date(c.last_reply_at).getTime() < new Date(c.last_inbound_at).getTime();
}

export function isWindowClosing(c: Conversation, now: number): boolean {
  if (!isAwaitingReply(c) || !c.last_inbound_at) return false;
  const closesAt = new Date(c.last_inbound_at).getTime() + WINDOW_MS;
  return closesAt > now && closesAt - now <= EXPIRING_WITHIN_MS;
}

function byOldestInbound(a: Conversation, b: Conversation): number {
  return (a.last_inbound_at ?? "").localeCompare(b.last_inbound_at ?? "");
}

export function applyInboxFilter(
  conversations: Conversation[],
  filter: InboxFilter,
  now: number,
): Conversation[] {
  switch (filter) {
    case "all":
      return conversations;
    case "unread":
      return conversations.filter((c) => c.unread_count > 0);
    case "waiting":
      return conversations.filter(isAwaitingReply).sort(byOldestInbound);
    case "expiring":
      return conversations.filter((c) => isWindowClosing(c, now)).sort(byOldestInbound);
    case "unassigned":
      return conversations.filter((c) => c.status === "open" && !c.assigned_agent_id);
    default:
      return conversations.filter((c) => c.status === (filter as ConversationStatus));
  }
}

export type ReplyWindowState = "open" | "closing" | "closed" | "none";

export interface ReplyWindow {
  state: ReplyWindowState;
  /** Milliseconds until free-form replies stop being accepted; 0 once closed. */
  msLeft: number;
  /** Share of the 24 hours still left, 0 to 1. Drives the draining strip. */
  fraction: number;
}

/**
 * Where a conversation sits in Meta's 24-hour customer-service window.
 * "closing" is reserved for the case that needs a human: we still owe a
 * reply and fewer than two hours remain (the same rule as the Closing
 * filter), so amber in the UI always means "act now".
 */
export function replyWindow(c: Conversation, now: number): ReplyWindow {
  if (!c.last_inbound_at) return { state: "none", msLeft: 0, fraction: 0 };
  const closesAt = new Date(c.last_inbound_at).getTime() + WINDOW_MS;
  const msLeft = closesAt - now;
  if (msLeft <= 0) return { state: "closed", msLeft: 0, fraction: 0 };
  const fraction = Math.min(1, msLeft / WINDOW_MS);
  const state = isWindowClosing(c, now) ? "closing" : "open";
  return { state, msLeft, fraction };
}

/** "3h 20m", "45m", "23h": compact, for the strip label and the thread banner. */
export function formatWindowLeft(ms: number): string {
  const totalMin = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h >= 6) return `${h}h`;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${Math.max(1, m)}m`;
}
