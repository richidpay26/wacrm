"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, Bluetooth, BluetoothOff, Loader2, Printer } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useOrdersT } from "@/hooks/use-orders-t";
import { readPaper, savePaper, useBluetoothPrinter } from "@/hooks/use-bluetooth-printer";
import { connectPrinter, disconnectPrinter, printBytes } from "@/lib/ordering/bluetooth-printer";
import { toBase64, toBrowserHtml, toPrintHtml, type Paper } from "@/lib/ordering/escpos";
import { docFor, escPosFor, fetchPrintPayload, recordPrint, type PrintPayload } from "@/lib/ordering/print-client";
import type { DocKind, PrintLine } from "@/lib/ordering/receipt";

const DOC_KEYS: Record<DocKind, { label: string; hint: string }> = {
  ticket: { label: "docTicket", hint: "docTicketHint" },
  bill: { label: "docBill", hint: "docBillHint" },
  receipt: { label: "docReceipt", hint: "docReceiptHint" },
};

type Device = "ios" | "android" | "other";

function detectDevice(): Device {
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "other";
}

export default function PrintOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { id } = use(params);
  const wanted = use(searchParams).doc;
  const t = useOrdersT("print");
  const printer = useBluetoothPrinter();
  const [data, setData] = useState<PrintPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doc, setDoc] = useState<DocKind | null>(null);
  const [paper, setPaper] = useState<Paper>("58");
  const [device, setDevice] = useState<Device>("other");
  const [busy, setBusy] = useState<"connect" | "bt" | null>(null);

  useEffect(() => {
    // Device-only facts: read after mount so the server render matches.
    setPaper(readPaper());
    setDevice(detectDevice());
  }, []);

  const load = useCallback(async () => {
    try {
      const p = await fetchPrintPayload(id);
      setData(p);
      setDoc((cur) => {
        if (cur && p.docs.includes(cur)) return cur;
        const asked = typeof wanted === "string" ? (wanted as DocKind) : null;
        return asked && p.docs.includes(asked) ? asked : (p.docs[0] ?? null);
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id, wanted]);

  useEffect(() => {
    void load();
  }, [load]);

  const lines = useMemo(() => (data && doc ? docFor(doc, data) : []), [data, doc]);
  const ref = data?.order.order_number ? `#${data.order.order_number}` : "";
  const docLabel = (k: DocKind) => t(DOC_KEYS[k].label);

  function choosePaper(p: Paper) {
    setPaper(p);
    savePaper(p);
  }

  async function afterPrint() {
    if (!data || !doc) return;
    await recordPrint(data.order.id, doc);
    if (doc === "receipt" && !data.order.receipt_printed_at) await load();
  }

  function printInBrowser() {
    if (!data || !doc) return;
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    document.body.appendChild(frame);
    const w = frame.contentWindow;
    if (!w) {
      frame.remove();
      return;
    }
    w.document.open();
    w.document.write(toBrowserHtml(docFor(doc, data), paper, `${docLabel(doc)} ${ref}`));
    w.document.close();
    const cleanup = () => window.setTimeout(() => frame.remove(), 1000);
    w.addEventListener("afterprint", cleanup, { once: true });
    window.setTimeout(() => {
      w.focus();
      w.print();
      void afterPrint();
      cleanup();
    }, 50);
  }

  async function connect() {
    setBusy("connect");
    try {
      const name = await connectPrinter();
      toast.success(t("btConnected", { name }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function printBluetooth() {
    if (!data || !doc) return;
    setBusy("bt");
    try {
      await printBytes(escPosFor(doc, data, paper));
      toast.success(t("printed"));
      await afterPrint();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const passPrntHref =
    data && doc && device === "ios"
      ? `starpassprnt://v1/print/nopreview?back=${encodeURIComponent(window.location.href)}&size=${paper === "80" ? 576 : 384}&html=${encodeURIComponent(toPrintHtml(docFor(doc, data), paper))}`
      : null;
  const rawBtHref =
    data && doc && device === "android"
      ? `intent:base64,${toBase64(escPosFor(doc, data, paper))}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`
      : null;

  if (error) {
    return (
      <div className="space-y-3">
        <BackLink label={t("back")} />
        <p className="text-sm text-status-critical">{error}</p>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {t("loading")}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <BackLink label={t("back")} />
        <h1 className="text-xl font-semibold text-foreground">{t("title", { ref })}</h1>
      </div>

      {!doc ? (
        <p className="max-w-prose text-sm text-muted-foreground">{t("noDocs")}</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
          <div className="space-y-5">
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium text-foreground">{t("document")}</legend>
              <div className="space-y-1.5">
                {data.docs.map((k) => (
                  <label
                    key={k}
                    className={cn(
                      "flex cursor-pointer gap-3 rounded-md border p-3 transition-colors",
                      doc === k ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                    )}
                  >
                    <input
                      type="radio"
                      name="doc"
                      className="mt-1 accent-primary"
                      checked={doc === k}
                      onChange={() => setDoc(k)}
                    />
                    <span>
                      <span className="block text-sm font-medium text-foreground">{docLabel(k)}</span>
                      <span className="block text-xs text-muted-foreground">{t(DOC_KEYS[k].hint)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">{t("paper")}</p>
              <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label={t("paper")}>
                {(["58", "80"] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={paper === p}
                    onClick={() => choosePaper(p)}
                    className={cn(
                      "rounded px-3 py-1 text-sm tabular-nums transition-colors",
                      paper === p ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t(p === "58" ? "paper58" : "paper80")}
                  </button>
                ))}
              </div>
            </div>

            {doc === "receipt" && data.order.receipt_printed_at && (
              <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">{t("copyNote")}</p>
            )}

            <section className="space-y-2">
              <Button size="lg" className="w-full" onClick={printInBrowser}>
                <Printer className="h-4 w-4" />
                {t("browserPrint")}
              </Button>
              <p className="text-xs text-muted-foreground">{t("browserHint")}</p>
            </section>

            <section className="space-y-2 border-t border-border pt-4">
              <h2 className="text-sm font-semibold text-foreground">{t("btTitle")}</h2>
              {!printer.supported ? (
                <p className="text-xs text-muted-foreground">{t("btUnsupported")}</p>
              ) : printer.name ? (
                <>
                  <p className="flex items-center gap-1.5 text-xs text-status-good">
                    <Bluetooth className="h-3.5 w-3.5" />
                    {t("btConnected", { name: printer.name })}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={printBluetooth} disabled={busy !== null}>
                      {busy === "bt" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
                      {t("btPrint")}
                    </Button>
                    <Button variant="ghost" onClick={disconnectPrinter} disabled={busy !== null}>
                      <BluetoothOff className="h-4 w-4" />
                      {t("btDisconnect")}
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <Button variant="outline" onClick={connect} disabled={busy !== null}>
                    {busy === "connect" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bluetooth className="h-4 w-4" />}
                    {t("btConnect")}
                  </Button>
                  <p className="text-xs text-muted-foreground">{t("btHint")}</p>
                </>
              )}
            </section>

            {passPrntHref && (
              <section className="space-y-2 border-t border-border pt-4">
                <h2 className="text-sm font-semibold text-foreground">{t("iosTitle")}</h2>
                <a href={passPrntHref} onClick={() => void afterPrint()} className={buttonVariants({ variant: "outline" })}>
                  <Printer className="h-4 w-4" />
                  {t("passprnt")}
                </a>
                <p className="text-xs text-muted-foreground">{t("passprntHint")}</p>
              </section>
            )}

            {rawBtHref && (
              <section className="space-y-2 border-t border-border pt-4">
                <h2 className="text-sm font-semibold text-foreground">{t("androidTitle")}</h2>
                <a href={rawBtHref} onClick={() => void afterPrint()} className={buttonVariants({ variant: "outline" })}>
                  <Printer className="h-4 w-4" />
                  {t("rawbt")}
                </a>
                <p className="text-xs text-muted-foreground">{t("rawbtHint")}</p>
              </section>
            )}
          </div>

          <div className="flex justify-center rounded-lg bg-muted/60 p-6 lg:items-start">
            <Paper lines={lines} paper={paper} label={t("previewLabel", { doc: docLabel(doc) })} />
          </div>
        </div>
      )}
    </div>
  );
}

function BackLink({ label }: { label: string }) {
  return (
    <Link href="/orders" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" />
      {label}
    </Link>
  );
}

/** On-screen paper: the same lines the printer gets, at the roll's real width. */
function Paper({ lines, paper, label }: { lines: PrintLine[]; paper: Paper; label: string }) {
  return (
    <figure
      aria-label={label}
      className="shrink-0 rounded-sm px-[5mm] pb-[8mm] pt-[5mm] font-sans tabular-nums shadow-md"
      style={{
        width: paper === "80" ? "80mm" : "58mm",
        background: "#fff",
        color: "#111",
        fontSize: paper === "80" ? "13px" : "12px",
        lineHeight: 1.35,
      }}
    >
      {lines.map((l, i) => {
        if (l.kind === "gap") return <div key={i} className="h-3" />;
        if (l.kind === "rule") return <div key={i} className="my-1.5 border-t border-dashed" style={{ borderColor: "#111" }} />;
        const style = { fontSize: l.big ? "1.35em" : undefined, fontWeight: l.bold ? 700 : 400 };
        if (l.kind === "text") {
          return (
            <div key={i} style={{ ...style, textAlign: l.align ?? "left" }} className="break-words">
              {l.text}
            </div>
          );
        }
        return (
          <div key={i} style={style} className="flex justify-between gap-2">
            <span className="min-w-0 break-words">{l.left}</span>
            <span className="shrink-0">{l.right}</span>
          </div>
        );
      })}
    </figure>
  );
}
