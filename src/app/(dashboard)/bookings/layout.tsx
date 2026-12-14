import { BookingsNav } from "@/components/bookings/bookings-nav";

export default function BookingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <BookingsNav />
      {children}
    </>
  );
}
