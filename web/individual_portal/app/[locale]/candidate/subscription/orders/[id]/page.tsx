import { OrderStatusPage } from "@thudakkam/shared/billing";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Payment status" };

export default async function Page({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  return <OrderStatusPage base={`/${locale}/candidate/subscription`} orderId={id} />;
}
