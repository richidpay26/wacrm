import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL } from "@/lib/legal";
import { LegalHeader, PROSE } from "../legal-ui";

export const metadata: Metadata = {
  alternates: { canonical: "/terms" },
  title: "Terms of service",
  description: `The agreement between you and ${LEGAL.operator} for using ${LEGAL.product}.`,
};

const mail = <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>;
const P = LEGAL.product;

export default function TermsPage() {
  return (
    <>
      <LegalHeader
        title="Terms of service"
        lede={`The rules for using ${P}, what we promise, and what you are responsible for. Creating an account means you accept them.`}
      />
      <article className={PROSE}>
        <h2>The agreement</h2>
        <p>
          These terms are an agreement between you and <strong>{LEGAL.legalName}</strong>, trading as {LEGAL.operator}, {LEGAL.place}, which runs {P}.
          If you use {P} for a business, you accept them on that business&apos;s behalf and confirm you are allowed to.
          Our <Link href="/privacy">privacy policy</Link> explains how we handle personal information.
        </p>

        <h2>What {P} does</h2>
        <p>
          {P} lets your team answer WhatsApp conversations together, keep contacts and deals, send template broadcasts
          and run automations. It connects to your own WhatsApp Business number through Meta&apos;s WhatsApp Business
          Platform, so it can only do what that platform allows. Free-form replies, for example, are only possible
          within 24 hours of a customer&apos;s last message; after that only approved templates send.
        </p>
        <p>
          Meta sets its own rules, prices for template messages and quality limits, and can change them or restrict a
          number at any time. Charges Meta makes for messages are between you and Meta. We are not responsible for
          Meta&apos;s decisions, including a number being limited or banned.
        </p>

        <h2>Your account</h2>
        <ul>
          <li>You must be at least 18 and give accurate sign-up details.</li>
          <li>You are responsible for everything done in your workspace, including by teammates you invite.</li>
          <li>Keep your password and API keys private, and tell us straight away at {mail} if you think someone else has access.</li>
        </ul>

        <h2>Your content and contacts</h2>
        <p>
          You keep ownership of your contacts, conversations and other content. You give us permission to store and
          process them only as needed to run {P} for you. You confirm that you are authorised to use the WhatsApp number
          you connect, and that you have the consent the law and WhatsApp require to message your contacts.
        </p>

        <h2>Acceptable use</h2>
        <p>
          You agree to follow Meta&apos;s terms, the WhatsApp Business Messaging Policy and the WhatsApp Commerce Policy.
          In particular, you will not use {P} to:
        </p>
        <ul>
          <li>message people who have not opted in to hear from you, or who have asked you to stop;</li>
          <li>send spam, misleading content, or anything illegal, hateful, harassing or sexually explicit;</li>
          <li>sell goods or services that WhatsApp&apos;s Commerce Policy prohibits;</li>
          <li>collect sensitive information such as full card numbers or passwords over chat;</li>
          <li>get around WhatsApp&apos;s messaging window, template approval or rate limits;</li>
          <li>probe, overload or reverse-engineer the service, or resell it without our written permission.</li>
        </ul>
        <p>
          We may pause broadcasts or automations, or suspend a workspace, that breaks these rules or puts a WhatsApp
          number at risk. Where we can, we will tell you first and give you a chance to fix it.
        </p>

        <h2>AI features</h2>
        <p>
          AI drafts and auto-replies use the AI provider and key you choose, under your own agreement with that provider.
          AI text can be wrong. You are responsible for what is sent to your contacts, so test the AI agent in the
          playground before turning on auto-replies.
        </p>

        <h2>Your subscription</h2>
        <p>
          A business that signs itself up gets a 14-day free trial. No card is needed to start it. After the trial,{" "}
          {P} costs the monthly price shown on our <Link href="/#pricing">pricing section</Link> and in Settings, Billing,
          before you pay. You pay exactly the price shown; there are no setup fees.
        </p>
        <ul>
          <li>You pay by card through Paystack, one month at a time, in advance.</li>
          <li>Your card is charged again when each paid month ends, unless you turn renewal off in Settings, Billing. If a renewal fails we try again once a day, up to three times.</li>
          <li>If a month ends unpaid, your workspace keeps working for 3 more days. After that the WhatsApp ordering and booking bots stop answering until you pay. Your data is kept, and you can still sign in and pay.</li>
          <li>If we change the price, we will email account owners at least 14 days before it applies to a renewal.</li>
        </ul>
        <p>
          Cancelling and refunds are covered in our <Link href="/refunds">refund and cancellation policy</Link>, which is
          part of these terms.
        </p>

        <h2>Payment requests</h2>
        <p>
          If you connect Paystack or Ziina, payment requests are created in your own account with that provider and the
          money goes to you. The provider&apos;s terms apply to those payments. Refunds, disputes and anything you sell are between you and your
          customer.
        </p>

        <h2>Ending the agreement</h2>
        <p>
          You can stop using {P} and ask us to delete your account at any time; see{" "}
          <Link href="/data-deletion">Delete your data</Link>. We may end the agreement if you seriously or repeatedly
          break these terms, or if we stop offering the service, in which case we will give reasonable notice and a
          chance to export your data.
        </p>

        <h2>Availability</h2>
        <p>
          We work to keep {P} running and to fix problems quickly, but we do not guarantee it will be uninterrupted or
          error-free. Messages depend on Meta&apos;s platform, which can delay or fail to deliver them.
        </p>

        <h2>Liability</h2>
        <p>
          {P} is provided &quot;as is&quot;. To the extent the law allows, we are not liable for indirect or consequential
          losses, such as lost sales or lost data, or for losses caused by Meta, Paystack, Ziina or your AI provider. Our total
          liability to you for any claim is limited to the fees you paid us in the 12 months before the claim. Nothing in
          these terms limits liability that cannot be limited by law.
        </p>
        <p>
          You agree to cover our reasonable costs if a claim is brought against us because of messages you sent through{" "}
          {P} or your breach of these terms.
        </p>

        <h2>Changes to these terms</h2>
        <p>
          We may update these terms. We will change the date at the top, and for significant changes we will email
          account owners at least 14 days before they take effect. Using {P} after that means you accept the new terms.
        </p>

        <h2>Law</h2>
        <p>
          These terms are governed by the laws of {LEGAL.law}, and the courts of {LEGAL.law} have jurisdiction, unless the
          law where you live gives you the right to bring a claim there.
        </p>

        <h2>Contact</h2>
        <p>
          {LEGAL.legalName}, trading as {LEGAL.operator}, {LEGAL.place}. Email {mail}.
        </p>
      </article>
    </>
  );
}
