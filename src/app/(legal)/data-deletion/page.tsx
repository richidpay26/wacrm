import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL } from "@/lib/legal";
import { LegalHeader, PROSE } from "../legal-ui";

export const metadata: Metadata = {
  alternates: { canonical: "/data-deletion" },
  title: "Delete your data",
  description: `How to remove ${LEGAL.product}'s access to WhatsApp and have your information deleted.`,
};

const mail = (
  <a href={`mailto:${LEGAL.email}?subject=${encodeURIComponent("Data deletion request")}`}>{LEGAL.email}</a>
);
const P = LEGAL.product;

export default function DataDeletionPage() {
  return (
    <>
      <LegalHeader
        title="Delete your data"
        lede={`How to stop ${P} using your WhatsApp number, and how to have everything we hold about you deleted.`}
      />
      <article className={PROSE}>
        <h2>If you use {P}</h2>
        <h3>Disconnect WhatsApp</h3>
        <ol>
          <li>Sign in and open <strong>Settings</strong>, then <strong>WhatsApp</strong>.</li>
          <li>Choose <strong>Reset Configuration</strong> and confirm.</li>
        </ol>
        <p>
          This deletes the stored WhatsApp configuration, including the access token, and messages stop flowing. You can also delete contacts, conversations,
          deals, broadcasts and automations from their own pages at any time.
        </p>

        <h3>Delete your whole account</h3>
        <p>
          Email {mail} from the address you signed up with, with the subject &quot;Data deletion request&quot;, and
          tell us the workspace name. We will confirm by email, then delete your workspace, contacts, conversations,
          media, deals, settings and connected keys within 30 days, and send you a confirmation when it is done.
          Copies in our providers&apos; backups are removed as those backups rotate.
        </p>
        <p>We keep payment records only where tax law requires it.</p>

        <h2>Remove the app from Meta</h2>
        <p>
          In Meta Business Settings, open <strong>Integrations</strong>, then <strong>Connected apps</strong>, select {P}{" "}
          and remove it. This stops all access straight away. To also have the information we already hold deleted,
          send the email above.
        </p>

        <h2>If you messaged a business that uses {P}</h2>
        <p>
          The business decides what happens to your messages and contact details, so ask them first. If you cannot reach
          them, email {mail} with your phone number and the business you messaged. We will pass the request on and remove
          your details from their workspace if they do not respond within 30 days.
        </p>
        <p>
          Questions? Email {mail}. The <Link href="/privacy">privacy policy</Link> lists what we collect and how long it
          is kept.
        </p>
      </article>
    </>
  );
}
