"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";

import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMinor } from "@/lib/payments/format";

interface PaymentRow {
  id: string;
  reference: string;
  amount_minor: number;
  currency: string;
  description: string;
  authorization_url: string;
  status: "pending" | "paid" | "failed" | "cancelled";
  paid_at: string | null;
  created_at: string;
}

interface DealOption {
  id: string;
  title: string;
  value: number | null;
}

const STATUS_VARIANT: Record<PaymentRow["status"], "default" | "secondary" | "destructive" | "outline"> = {
  paid: "default",
  pending: "secondary",
  failed: "destructive",
  cancelled: "outline",
};

/**
 * Request payment from the contact in this conversation: amount + what
 * it's for (+ optional open deal to mark won when paid). The server
 * creates a Paystack checkout and sends the link in the chat. Below the
 * form, this conversation's earlier requests and their status.
 */
export function PaymentRequestDialog({
  open,
  onOpenChange,
  conversationId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationId: string;
}) {
  const t = useTranslations("Inbox.payments");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [dealId, setDealId] = useState("");
  const [deals, setDeals] = useState<DealOption[]>([]);
  const [rows, setRows] = useState<PaymentRow[] | null>(null);
  const [sending, setSending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const loadRows = useCallback(async () => {
    let next: PaymentRow[] = [];
    try {
      const res = await fetch(
        `/api/payments/requests?conversation_id=${encodeURIComponent(conversationId)}`,
        { cache: "no-store" },
      );
      const body = await res.json().catch(() => ({}));
      if (res.ok) next = body.data ?? [];
    } catch (err) {
      console.error("[PaymentRequestDialog] load error:", err);
    } finally {
      setRows(next);
    }
  }, [conversationId]);

  useEffect(() => {
    if (!open) return;
    void loadRows();
    const supabase = createClient();
    void (async () => {
      const { data: conv } = await supabase
        .from("conversations")
        .select("contact_id")
        .eq("id", conversationId)
        .maybeSingle();
      if (!conv?.contact_id) return;
      const { data } = await supabase
        .from("deals")
        .select("id, title, value")
        .eq("contact_id", conv.contact_id)
        .eq("status", "open")
        .order("created_at", { ascending: false })
        .limit(20);
      setDeals((data as DealOption[]) ?? []);
    })();
  }, [open, conversationId, loadRows]);

  async function submit() {
    setSending(true);
    const res = await fetch("/api/payments/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversation_id: conversationId,
        amount: amount.trim(),
        description: description.trim(),
        deal_id: dealId || undefined,
      }),
    });
    const body = await res.json().catch(() => ({}));
    setSending(false);
    if (!res.ok) {
      toast.error(body.error || t("failed"));
      return;
    }
    if (body.warning) toast.warning(body.warning);
    else toast.success(t("sent"));
    setAmount("");
    setDescription("");
    setDealId("");
    void loadRows();
  }

  async function refresh() {
    setRefreshing(true);
    await loadRows();
    setRefreshing(false);
  }

  function pickDeal(id: string) {
    setDealId(id);
    const deal = deals.find((d) => d.id === id);
    if (deal) {
      if (!description.trim()) setDescription(deal.title);
      if (!amount.trim() && deal.value) setAmount(String(deal.value));
    }
  }

  const canSend = amount.trim() !== "" && description.trim() !== "" && !sending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {deals.length > 0 && (
            <div className="grid gap-2">
              <Label htmlFor="pay-deal">{t("deal")}</Label>
              <select
                id="pay-deal"
                value={dealId}
                onChange={(e) => pickDeal(e.target.value)}
                className="h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              >
                <option value="">{t("noDeal")}</option>
                {deals.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor="pay-amount">{t("amount")}</Label>
            <Input
              id="pay-amount"
              inputMode="decimal"
              placeholder="150.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="tabular-nums"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="pay-desc">{t("for")}</Label>
            <Input
              id="pay-desc"
              maxLength={140}
              placeholder={t("forPlaceholder")}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </div>

        <DialogFooter>
          <Button onClick={submit} disabled={!canSend}>
            {sending && <Loader2 className="size-4 animate-spin" />}
            {t("send")}
          </Button>
        </DialogFooter>

        <div className="border-t border-border pt-4">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-medium text-foreground">{t("history")}</p>
            <Button size="sm" variant="ghost" onClick={refresh} disabled={refreshing} aria-label={t("refresh")}>
              <RefreshCw className={refreshing ? "size-4 animate-spin" : "size-4"} />
            </Button>
          </div>
          {rows === null ? (
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("none")}</p>
          ) : (
            <ul className="max-h-56 space-y-2 overflow-y-auto">
              {rows.map((r) => (
                <li key={r.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-foreground">
                      <span className="tabular-nums font-medium">{formatMinor(Number(r.amount_minor), r.currency)}</span>{" "}
                      <span className="text-muted-foreground">· {r.description}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(r.paid_at ?? r.created_at).toLocaleString()}
                    </p>
                  </div>
                  <Badge variant={STATUS_VARIANT[r.status]}>{t(`status.${r.status}`)}</Badge>
                  {r.status === "pending" && (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t("copyLink")}
                        onClick={async () => {
                          await navigator.clipboard.writeText(r.authorization_url);
                          toast.success(t("copied"));
                        }}
                      >
                        <Copy className="size-4" />
                      </Button>
                      <a
                        href={r.authorization_url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={t("openLink")}
                        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                      >
                        <ExternalLink className="size-4" />
                      </a>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
