import type { Metadata } from "next";
import { connection } from "next/server";
import { HomePage } from "@/components/home/home-page";
import { formatHomePrice } from "@/lib/platform/home-price";

// Public home page. Signed-in visitors never see it: the middleware sends
// them to /dashboard. The price comes from the server's billing settings,
// so the page renders per request rather than at build time.

export const metadata: Metadata = {
  title: { absolute: "True West CRM: orders and bookings inside WhatsApp" },
  description:
    "Let customers order, book and pay inside WhatsApp, and answer them from one shared inbox. Free for 14 days.",
  robots: { index: true, follow: true },
};

export default async function RootPage() {
  await connection();
  return <HomePage price={formatHomePrice()} />;
}
