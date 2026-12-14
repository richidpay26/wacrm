import { notFound } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/platform/admin";
import { PlatformNav } from "@/components/platform/platform-nav";

// Checked on the server for every platform page: anyone who does not
// run the platform gets the ordinary 404, never the console's code.
export const dynamic = "force-dynamic";

export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  try {
    await requirePlatformAdmin();
  } catch {
    notFound();
  }
  return (
    <>
      <PlatformNav />
      {children}
    </>
  );
}
