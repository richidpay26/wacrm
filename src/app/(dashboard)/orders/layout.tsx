import { OrdersNav } from "@/components/orders/orders-nav";

export default function OrdersLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <OrdersNav />
      {children}
    </>
  );
}
