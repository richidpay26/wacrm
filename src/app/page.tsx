import type { Metadata } from "next";
import { connection } from "next/server";
import { HomePage } from "@/components/home/home-page";
import { formatHomePrice } from "@/lib/platform/home-price";
import { subscriptionPrice } from "@/lib/platform/subscription";
import { homeJsonLd } from "@/lib/seo/home-jsonld";
import { SITE_NAME, siteUrl } from "@/lib/seo/site";

// Public home page. Signed-in visitors never see it: the middleware sends
// them to /dashboard. The price comes from the server's billing settings,
// so the page renders per request rather than at build time.

const TITLE = "True West CRM: orders and bookings inside WhatsApp";
const DESCRIPTION =
  "Let customers order, book and pay inside WhatsApp, and answer them from one shared inbox. Free for 14 days.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  robots: { index: true, follow: true },
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: "/",
    siteName: SITE_NAME,
    title: TITLE,
    description: DESCRIPTION,
    locale: "en_GH",
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
  },
};

export default async function RootPage() {
  await connection();
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: homeJsonLd(siteUrl(), subscriptionPrice(), DESCRIPTION) }}
      />
      <HomePage price={formatHomePrice()} />
    </>
  );
}
