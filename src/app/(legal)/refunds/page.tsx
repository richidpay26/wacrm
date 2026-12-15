import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { LEGAL } from "@/lib/legal";
import { formatHomePrice } from "@/lib/platform/home-price";
import { LegalHeader, PROSE } from "../legal-ui";

export const metadata: Metadata = {
  alternates: { canonical: "/refunds" },
  title: "Refund and cancellation policy",
  description: `How to cancel a ${LEGAL.product} subscription, when you can get a refund and how long it takes.`,
};

const mail = <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>;
const P = LEGAL.product;

export default async function RefundsPage() {
  // The price comes from the server's billing settings, like the home page.
  await connection();
  const price = formatHomePrice();
  return (
    <>
      <LegalHeader
        title="Refund and cancellation policy"
        lede={`How paying for ${P} works, how to stop paying, and when we give money back.`}
      />
      <article className={PROSE}>
        <h2>What you pay for</h2>
        <p>
          {P} is software you use online. There is nothing to ship: your workspace is ready as soon as you sign up, and
          paying keeps it running for another month. Every new business gets a 14-day free trial with no card, then pays{" "}
          {price ? <strong>{price.amount} a month</strong> : "the monthly price shown on our home page"} by card through
          Paystack. Each payment covers one month from the day it is taken.
        </p>

        <h2>Cancelling</h2>
        <ul>
          <li>During the free trial, nothing is charged. If you do not want to continue, simply do not pay.</li>
          <li>After you have paid, turn off renewal in Settings, Billing, or email {mail} and we will turn it off for you.</li>
          <li>Your workspace keeps working until the end of the month you paid for. No more payments are taken.</li>
          <li>When the month ends, the WhatsApp bots stop after 3 days&apos; grace. Your data stays, so you can come back later, or you can ask us to <Link href="/data-deletion">delete it</Link>.</li>
        </ul>

        <h2>When we refund</h2>
        <p>Monthly payments are not refunded for the days left in a month after you cancel. We refund in full when:</p>
        <ul>
          <li>you were charged twice for the same month;</li>
          <li>you were charged after turning renewal off;</li>
          <li>we close {P} or end your account before a paid month is over, in which case we refund the unused days.</li>
        </ul>

        <h2>How to ask for a refund</h2>
        <ol>
          <li>Email {mail} within 30 days of the charge.</li>
          <li>Include your workspace name, the date and amount of the charge, and the last four digits of the card.</li>
          <li>We reply to confirm whether the refund is due. Approved refunds go back to the same card through Paystack. Banks usually show the money within 5 to 10 working days.</li>
        </ol>

        <h2>Payments your customers make to you</h2>
        <p>
          When your customers pay for an order or a booking deposit in WhatsApp, that money goes to your own Paystack
          or Ziina account, not to us. Refunds for those payments are between you and your customer, and you issue them
          from your Paystack or Ziina dashboard.
        </p>

        <h2>Questions</h2>
        <p>
          Email {mail} or see our <Link href="/contact">contact page</Link>. These rules are part of our{" "}
          <Link href="/terms">terms of service</Link>.
        </p>
      </article>
    </>
  );
}
