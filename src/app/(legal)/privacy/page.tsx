import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL } from "@/lib/legal";
import { LegalHeader, LegalTable, PROSE } from "../legal-ui";

export const metadata: Metadata = {
  alternates: { canonical: "/privacy" },
  title: "Privacy policy",
  description: `What ${LEGAL.product} collects, why, who it is shared with, how long it is kept and how to delete it.`,
};

const mail = <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>;

export default function PrivacyPage() {
  return (
    <>
      <LegalHeader
        title="Privacy policy"
        lede={`What ${LEGAL.product} collects when you use it, what it does with that information, who else sees it, and how to get it deleted.`}
      />
      <article className={PROSE}>
        <h2>Who we are</h2>
        <p>
          {LEGAL.product} is a WhatsApp customer messaging and sales tool operated by{" "}
          <strong>{LEGAL.legalName}</strong>, trading as {LEGAL.operator}, {LEGAL.place} (&quot;we&quot;,
          &quot;us&quot;). {LEGAL.legalName} is responsible for the information described here. For anything in this
          policy, email {mail}.
        </p>
        <p>Two groups of people are covered here:</p>
        <ul>
          <li>
            <strong>Customers</strong>: the businesses that sign up, connect a WhatsApp Business number and invite
            their team. We decide how their account information is used, so for that information we are the controller.
          </li>
          <li>
            <strong>Their contacts</strong>: the people who message a customer&apos;s WhatsApp number or are added to
            their contact list. We handle that information only on the customer&apos;s instructions. The customer is the
            controller and we are their processor.
          </li>
        </ul>

        <h2>What we collect</h2>
        <h3>When you create and use an account</h3>
        <ul>
          <li>Your name, email address and password. Passwords are stored hashed by our authentication provider, never in plain text.</li>
          <li>Your workspace name, default currency, the teammates you invite and their roles.</li>
          <li>Your pipelines, deals, notes, templates, quick replies, broadcasts, automations, flows and AI agent settings.</li>
          <li>Technical information such as your IP address and browser, used to keep you signed in and to protect the service.</li>
        </ul>

        <h3>When you connect WhatsApp and other services</h3>
        <ul>
          <li>Your WhatsApp Business Account ID, phone number ID and the access token Meta issues. The token is encrypted with AES-256-GCM before it is stored.</li>
          <li>If you keep using the WhatsApp Business app on the same number, the contacts it shares with us, up to 6 months of past chats (only if you approve sharing them in the app), and the messages you send from the app.</li>
          <li>If you use payment requests or food ordering, your Paystack secret key or Ziina access token, encrypted the same way, and the amount, reference and status of each payment.</li>
          <li>If you set up the AI agent, the API key for the AI provider you choose, encrypted the same way.</li>
          <li>If you create API keys for your own systems, a hashed copy of each key.</li>
        </ul>

        <h3>When you pay for {LEGAL.product}</h3>
        <ul>
          <li>Card payments are taken by Paystack. We never see or store your full card number or security code.</li>
          <li>Paystack gives us the card brand, last four digits and expiry date, which we show in Settings so you know which card is on file, and a renewal code that lets us charge the same card each month. The renewal code is encrypted with AES-256-GCM.</li>
          <li>The amount, date, reference and status of each subscription payment.</li>
        </ul>

        <h3>About your contacts</h3>
        <ul>
          <li>Name, WhatsApp phone number and any email address, company, tags, custom fields and notes you add.</li>
          <li>The messages exchanged with them, including photos, documents, voice notes and other media, and delivery and read receipts.</li>
          <li>Their place in your pipelines and any payment requests sent to them.</li>
        </ul>

        <h2>How we use it</h2>
        <ul>
          <li>To deliver and receive WhatsApp messages and show your team the conversations.</li>
          <li>To run the broadcasts, automations, flows and AI replies you set up.</li>
          <li>To send account emails such as sign-in links, invitations and password resets.</li>
          <li>To keep the service secure, investigate errors and respond to support requests.</li>
        </ul>
        <p>
          We do not sell personal information, we do not use it for advertising, and we do not use your conversations
          to train AI models.
        </p>

        <h3>AI features</h3>
        <p>
          AI drafting, auto-replies and the playground use an AI provider and API key that you choose (for example
          OpenAI or Anthropic). When you use them, the conversation text and the business instructions you wrote are
          sent to that provider to produce a reply, under your own agreement with them. If you add an embeddings key,
          your knowledge base text is also sent to OpenAI to make it searchable. Nothing is sent to an AI provider if
          you do not set one up.
        </p>

        <h2>Information from WhatsApp</h2>
        <p>
          Information we receive through Meta&apos;s WhatsApp Business Platform is used only to provide the messaging
          features you use, in line with Meta&apos;s terms and the WhatsApp Business Messaging Policy. It is not sold, not
          used for advertising and not shared except with the providers below. You can cut off access at any time by
          disconnecting WhatsApp in Settings, or by removing the app in Meta Business Settings.
        </p>

        <h2>Who we share it with</h2>
        <p>Only the providers we need to run {LEGAL.product}:</p>
        <LegalTable
          head={["Provider", "What for"]}
          rows={[
            ["Supabase", "Database, sign-in, account emails and file storage. Hosted in Canada; Supabase support staff may access it from the United States"],
            ["Nakroteck", "Hosting the application server, in a Hetzner data centre in Helsinki, Finland"],
            ["Meta (WhatsApp Business Platform)", "Sending and receiving WhatsApp messages and templates"],
            ["Paystack", "Payment requests and food-order payments, only if you connect your own Paystack account. Paystack receives the amount and your contact's name, phone number or email address. Paystack stores data in Ireland and may share it within the Paystack and Stripe group"],
            ["Ziina", "Payment requests and order payments, only if you connect your own Ziina account. Ziina receives the amount, the currency and the description of what is being paid for, and takes the card details directly from your customer"],
            ["Paystack (subscription)", "Taking card payments for your True West CRM subscription and renewing them each month. Paystack receives your email address and card details directly"],
            ["Resend", "Sending account emails such as sign-up confirmations, password resets and trial reminders. Resend is based in the United States; we send through its Ireland region"],
            ["Your chosen AI provider", "AI drafts and replies, only if you add an API key (for example OpenAI, Anthropic or Groq, in the United States)"],
          ]}
        />
        <p>
          We may also disclose information to protect the rights and safety of our users or the public. If the service
          is ever sold or merged, this policy continues to apply to the information transferred.
        </p>

        <h3>Requests from public authorities</h3>
        <p>
          If a court, police force, government agency or other public authority asks us for information, we:
        </p>
        <ul>
          <li>check that the request has a valid legal basis before acting on it;</li>
          <li>challenge requests that are unlawful or broader than the law allows;</li>
          <li>disclose only the minimum information the request legally requires;</li>
          <li>keep a record of each request and how we responded;</li>
          <li>tell the affected customer, unless the law forbids it.</li>
        </ul>

        <h2>How long we keep it</h2>
        <LegalTable
          head={["Information", "Kept for"]}
          rows={[
            ["Account, workspace and settings", "While your account is open"],
            ["Contacts, conversations, media and deals", "Until you delete them, or your account is closed"],
            ["WhatsApp, Paystack, Ziina and AI keys", "Until you disconnect or replace them"],
            ["Saved card details and renewal code", "While your account is open"],
            ["Subscription payment records", "As long as tax and accounting law requires, even after the account is closed"],
            ["Removed teammates", "Their access to the workspace ends straight away; messages they sent stay in the conversation history"],
          ]}
        />
        <p>
          When an account is deleted we remove its data within 30 days. Copies in our providers&apos; backups are removed
          as those backups rotate. Payment records may be kept longer where tax law requires it. Media files on
          Meta&apos;s own servers expire on Meta&apos;s schedule.
        </p>

        <h2>Security</h2>
        <p>
          All traffic uses HTTPS. Access tokens and secret keys are encrypted at rest, passwords are hashed, and each
          workspace&apos;s data is separated by database access rules. No system is perfectly secure; if a breach affects
          your information we will tell you without undue delay.
        </p>

        <h2>Your rights</h2>
        <p>
          You can ask us for a copy of your information, to correct it, to delete it, or to stop using it for a
          particular purpose. Customers can delete contacts, conversations and connections themselves inside the app.
          For anything else, email {mail} and we will reply within 30 days.
        </p>
        <p>
          If you messaged a business that uses {LEGAL.product}, that business decides what happens to your information,
          so please contact them first. If you cannot reach them, contact us and we will pass the request on and help
          where we can.
        </p>
        <p>
          These rights apply under Ghana&apos;s Data Protection Act, 2012 (Act 843) and, if you are in the European
          Economic Area or the United Kingdom, under the GDPR. You can also complain to your local data protection authority.
        </p>
        <p>
          See <Link href="/data-deletion">Delete your data</Link> for step-by-step instructions.
        </p>

        <h2>Cookies and local storage</h2>
        <p>
          {LEGAL.product} uses cookies only to keep you signed in, and saves your theme and light or dark mode in your
          browser&apos;s local storage. We do not use analytics, advertising or tracking cookies.
        </p>

        <h2>Children</h2>
        <p>{LEGAL.product} is a business tool and is not meant for anyone under 18.</p>

        <h2>Changes to this policy</h2>
        <p>
          If we change this policy we will update the date at the top. If the change is significant we will also email
          account owners before it takes effect.
        </p>

        <h2>Contact</h2>
        <p>
          {LEGAL.legalName}, trading as {LEGAL.operator}, {LEGAL.place}. Email {mail}.
        </p>
      </article>
    </>
  );
}
