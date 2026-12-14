"use client";

import { useState } from "react";
import { Check, Copy, MessageCircle } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";

/** A freshly made owner setup link: shown once, copy or send on WhatsApp. */
export function SetupLinkBox({ link, ownerName, businessName }: { link: string; ownerName: string; businessName: string }) {
  const [copied, setCopied] = useState(false);
  const message = `Hi ${ownerName || "there"}, your ${businessName} dashboard is ready. Open this link to set your password (it works once, within the hour): ${link}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the link is selectable below */
    }
  }
  return (
    <div className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-4 text-sm">
      <p className="font-medium text-foreground">Setup link for the owner</p>
      <p className="text-muted-foreground">
        It signs them in once and asks for a new password. It stops working after one use or about an hour. You can make a new one from the business page.
      </p>
      <p className="break-all rounded-md border border-border bg-background px-3 py-2 font-mono text-xs select-all">{link}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={copy}>
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied ? "Copied" : "Copy link"}
        </Button>
        <a
          className={buttonVariants({ size: "sm", variant: "outline" })}
          href={`https://wa.me/?text=${encodeURIComponent(message)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          <MessageCircle className="h-4 w-4" />
          Send on WhatsApp
        </a>
      </div>
    </div>
  );
}
