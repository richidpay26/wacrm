import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { LEGAL } from "@/lib/legal";
import { LegalHeader, PROSE } from "../legal-ui";

export const metadata: Metadata = {
  alternates: { canonical: "/contact" },
  title: "Contact",
  description: `Who runs ${LEGAL.product} and how to reach us.`,
};

const mail = <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>;

/** A detail we have not been given yet: shown as a visible blank, never guessed. */
function Blank() {
  return <span className="rounded border border-dashed border-border px-1.5 text-sm italic">to be supplied</span>;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-t border-border px-4 py-3 sm:grid-cols-[11rem_1fr] sm:gap-4">
      <dt className="text-sm font-medium text-foreground">{label}</dt>
      <dd className="text-[15px]">{children}</dd>
    </div>
  );
}

export default function ContactPage() {
  return (
    <>
      <LegalHeader title="Contact" lede={`${LEGAL.product} is built and run by ${LEGAL.operator}. Here is how to reach us.`} />
      <article className={PROSE}>
        <dl className="mt-2 overflow-hidden rounded-xl border border-border bg-card [&>div:first-child]:border-t-0">
          <Row label="Product">{LEGAL.product}</Row>
          <Row label="Business">{LEGAL.operator}</Row>
          <Row label="Owner">{LEGAL.legalName}</Row>
          <Row label="Address">{LEGAL.address ?? <Blank />}</Row>
          <Row label="City">{LEGAL.place}</Row>
          <Row label="Phone">{LEGAL.phone ? <a href={`tel:${LEGAL.phone.replace(/\s+/g, "")}`}>{LEGAL.phone}</a> : <Blank />}</Row>
          <Row label="Email">{mail}</Row>
          <Row label="Website"><a href="https://twstudioz.com">twstudioz.com</a></Row>
        </dl>

        <h2>What to write to us about</h2>
        <ul>
          <li>Help with your account, WhatsApp connection, orders or bookings.</li>
          <li>Billing questions, cancelling or a refund; see our <Link href="/refunds">refund and cancellation policy</Link>.</li>
          <li>Deleting your data; see <Link href="/data-deletion">Delete your data</Link>.</li>
          <li>Reporting a workspace that sends spam or breaks our <Link href="/terms">terms</Link>.</li>
        </ul>
        <p>
          If you are a customer of a business that uses {LEGAL.product}, please contact that business first about an
          order, booking or payment you made to them.
        </p>
      </article>
    </>
  );
}
